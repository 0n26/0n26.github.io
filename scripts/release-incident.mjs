// Инцидентные пути релизов (ADR 0025, этап 4): hotfix от production-
// тега и rollback на предыдущий тег. Механизм ручной и dry-run по
// умолчанию, как релизный поезд этапа 3: switch-over — этап 6, старая
// система выпуска действует до него. Hotfix-ledger имеет ту же форму,
// что ledger поезда, поэтому gate, тег, зеркала, changelog и дайджест
// переиспользуются, а не дублируются второй машиной состояний.

import { execFileSync } from 'node:child_process';
import { candidateVersion } from './release-accumulation.mjs';
import { collectChanges } from './release-shadow.mjs';
import { assertSha, compareVersions, tagSourceSha } from './release-train.mjs';

const tagPattern = /^v\d+\.\d+\.\d+$/;
const versionPattern = /^\d+\.\d+\.\d+$/;

export function assertVersion(version, name = 'версия') {
  if (!versionPattern.test(version ?? '')) throw new Error(`Некорректная ${name}: ${version}`);
  return version;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trimEnd();
}

function isAncestor(ancestor, descendant) {
  try {
    git('merge-base', '--is-ancestor', ancestor, descendant);
    return true;
  } catch {
    return false;
  }
}

/**
 * План hotfix (0N2-289): ветка и набор — только от production-тега,
 * без beta-накопления. changes — коммиты тега..fix; пользовательское
 * исправление обязано быть patch: minor/major срочным hotfix не
 * выпускаются, им место в обычном релизе с выдержкой на beta. Набор,
 * содержащий коммит накопления main, отклоняется вызывающим по git
 * (hotfixFromGit), здесь чистая проверка формы набора.
 */
export function planHotfix({ productionTag, fixSha, changes, now, reason }) {
  if (!tagPattern.test(productionTag ?? '')) {
    throw new Error(`Некорректный production-тег: ${productionTag}`);
  }
  assertSha(fixSha, 'fix SHA');
  if (!reason?.trim()) throw new Error('Hotfix требует причину инцидента.');
  if (!changes?.length) throw new Error('Hotfix без изменений не выпускается.');
  for (const change of changes) assertSha(change.sha, 'SHA изменения hotfix');
  const user = changes.filter((change) => change.impact !== 'none');
  if (!user.length) throw new Error('В hotfix нет пользовательского исправления.');
  if (user.some((change) => change.impact !== 'patch')) {
    throw new Error('Hotfix выпускает только patch: minor/major идут обычным релизом.');
  }
  const baseVersion = productionTag.slice(1);
  const candidate = candidateVersion(baseVersion, 'patch');
  return {
    kind: 'hotfix',
    state: 'frozen',
    branch: `hotfix/v${candidate}`,
    baseTag: productionTag,
    baseVersion,
    candidate,
    maxImpact: 'patch',
    trigger: 'hotfix',
    triggers: ['hotfix'],
    frozenSha: fixSha,
    frozenAt: now,
    reason: reason.trim(),
    userCount: user.length,
    noneCount: changes.length - user.length,
    firstUserAt: user[0].mergedAt ?? now,
    changes: changes.map((change) => ({
      sha: change.sha,
      number: change.number ?? null,
      title: change.title,
      impact: change.impact,
      mergedAt: change.mergedAt ?? now,
    })),
    // Накопление main в hotfix не входит и после него не сгорает:
    // следующее накопление по-прежнему считается от production-тега
    // с резервом номера hotfix (0N2-290).
    nextAccumulationFrom: productionTag,
    backport: { state: 'pending', trailer: `Hotfix-Backport: v${candidate}` },
    idempotencyKey: `hotfix:${productionTag}..${fixSha}->v${candidate}`,
  };
}

/**
 * Hotfix по git-истории: production-тег обязан быть предком fix, а
 * коммиты набора не должны быть достижимы из main — иначе в срочный
 * patch молча уехало накопление beta. Исключение одно: сам fix уже
 * смержен в main backport'ом с другим SHA, набор при этом не меняется.
 */
export function hotfixFromGit({ productionTag, fixSha, now, reason, mainRef = 'origin/main' }) {
  assertSha(fixSha, 'fix SHA');
  const source = tagSourceSha(productionTag);
  if (!isAncestor(source, fixSha)) {
    throw new Error(`Fix ${fixSha.slice(0, 7)} не от production-тега ${productionTag}.`);
  }
  const changes = collectChanges(source, fixSha);
  const leaked = changes.filter((change) => isAncestor(change.sha, mainRef));
  if (leaked.length) {
    throw new Error(
      `В hotfix попало накопление main: ${leaked.map((c) => c.sha.slice(0, 7)).join(', ')}. ` +
      'Ветка hotfix создаётся от production-тега, а не от main.',
    );
  }
  return planHotfix({ productionTag, fixSha, changes, now, reason });
}

export { compareVersions };

/**
 * Резерв номеров из тегов: любой тег новее базы накопления занимает
 * свой номер, даже если его коммит не предок main (hotfix-ветка) или
 * релиз откачен. Тег базы и старше резервом не являются.
 */
export function reservedVersionsFromTags(tags, baseVersion) {
  assertVersion(baseVersion, 'базовая версия');
  return tags.filter((tag) => tagPattern.test(tag ?? ''))
    .map((tag) => tag.slice(1))
    .filter((version) => compareVersions(version, baseVersion) > 0)
    .sort(compareVersions);
}

export function reservedVersionsFromGit(baseVersion) {
  const tags = git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*').split('\n').filter(Boolean);
  return reservedVersionsFromTags(tags, baseVersion);
}
