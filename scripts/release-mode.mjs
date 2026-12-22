// Режим выпуска после switch-over (ADR 0025, этап 6): production
// обновляет только релизный поезд, merge обычного PR даёт beta и
// накопление. Точка cutover зафиксирована в release-mode.json: база
// накопления — последний тег старой системы, всё смерженное после его
// исходного коммита учитывает ledger от этого тега, PR не теряются.
//
// Откат switch-over — один переключатель: переменная репозитория
// ANHUB_RELEASE_MODE=legacy возвращает старую систему выпуска на merge
// (pages.yml), значение train или отсутствие переменной — поезд.
// Неизвестное значение — ошибка, а не молчаливый выбор системы:
// двойной выпуск старой и новой системой хуже остановленного workflow.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

export const RELEASE_MODES = ['train', 'legacy'];

export function validateReleaseModeConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new Error('release-mode.json: ожидается объект конфигурации');
  }
  if (!RELEASE_MODES.includes(config.mode)) {
    throw new Error(`release-mode.json: неизвестный режим ${config.mode}`);
  }
  const cutover = config.cutover ?? {};
  if (!/^v\d+\.\d+\.\d+$/.test(cutover.baseTag ?? '')) {
    throw new Error('release-mode.json: cutover.baseTag должен быть vX.Y.Z');
  }
  if (!/^[0-9a-f]{40}$/.test(cutover.baseSha ?? '')) {
    throw new Error('release-mode.json: cutover.baseSha должен быть полным SHA');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutover.switchedAt ?? '')) {
    throw new Error('release-mode.json: cutover.switchedAt должен быть датой');
  }
  if (config.rollbackVariable !== 'ANHUB_RELEASE_MODE') {
    throw new Error('release-mode.json: rollbackVariable должен быть ANHUB_RELEASE_MODE');
  }
  return config;
}

/**
 * Действующий режим: явный переключатель отката важнее файла, пустой
 * переключатель — режим файла. Всё остальное останавливает workflow.
 */
export function resolveReleaseMode({ config, override = '' }) {
  validateReleaseModeConfig(config);
  const value = String(override ?? '').trim();
  if (value === '') return { mode: config.mode, source: 'release-mode.json' };
  if (!RELEASE_MODES.includes(value)) {
    throw new Error(
      `ANHUB_RELEASE_MODE=${value}: допустимы только train и legacy, выпуск остановлен`,
    );
  }
  return { mode: value, source: 'ANHUB_RELEASE_MODE' };
}

export function readReleaseModeConfig(path = 'release-mode.json') {
  return validateReleaseModeConfig(JSON.parse(readFileSync(path, 'utf8')));
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

/**
 * Учёт cutover по живой истории: тег существует, его исходный коммит
 * совпадает с зафиксированным и является предком HEAD. Значит ledger
 * от этого тега видит каждое смерженное после cutover изменение.
 */
export function verifyCutover(config, head = 'HEAD', runGit = git) {
  validateReleaseModeConfig(config);
  const { baseTag, baseSha } = config.cutover;
  const subject = runGit('show', '-s', '--format=%s', `refs/tags/${baseTag}`);
  const source = subject === `Release snapshot: ${baseTag}`
    ? runGit('rev-parse', `refs/tags/${baseTag}^`)
    : runGit('rev-parse', `refs/tags/${baseTag}`);
  if (source !== baseSha) {
    throw new Error(
      `cutover: исходный коммит ${baseTag} ${source} не совпадает с ${baseSha}`,
    );
  }
  runGit('merge-base', '--is-ancestor', baseSha, head);
  return { baseTag, baseSha, headSha: runGit('rev-parse', head) };
}

if (import.meta.main) {
  const config = readReleaseModeConfig();
  const resolved = resolveReleaseMode({
    config,
    override: process.env.ANHUB_RELEASE_MODE ?? '',
  });
  const cutover = verifyCutover(config);
  console.log(
    `Режим выпуска: ${resolved.mode} (источник: ${resolved.source}); ` +
    `cutover от ${cutover.baseTag} (${cutover.baseSha.slice(0, 7)}), ` +
    `накопление считается ledger-ом от этого тега.`,
  );
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, [
      `mode=${resolved.mode}`,
      `mode_source=${resolved.source}`,
      `cutover_tag=${cutover.baseTag}`,
      `cutover_sha=${cutover.baseSha}`,
      '',
    ].join('\n'));
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
      '## Режим выпуска',
      '',
      `- Режим: **${resolved.mode}** (источник: ${resolved.source})`,
      `- Cutover: база ${cutover.baseTag}, исходный коммит \`${cutover.baseSha.slice(0, 7)}\``,
      resolved.mode === 'train'
        ? '- Merge обычного PR production не меняет: только beta и накопление.'
        : '- Включён откат switch-over: действует старая система выпуска на merge.',
      '',
    ].join('\n'));
  }
}
