// Beta candidate (ADR 0025, этап 2): подпись preview-сборки кандидатом
// следующего релиза X.Y.Z-beta.N. Считается в preview-build от базы PR:
// накопление с последнего production-тега плюс сам PR как следующее
// изменение. Production-сборка этих данных не получает и подписывается
// версией релиза, как раньше; старая система выпуска действует до
// switch-over и здесь не меняется.

import { execFileSync } from 'node:child_process';
import { decideAccumulation } from './release-accumulation.mjs';
import { collectChanges, latestBase } from './release-shadow.mjs';
import { publicChangelogText } from './release.mjs';

// Пути, меняющие сайт: тот же набор, что классифицирует job changes в
// ci.yml. Beta-сборка существует только для таких PR, поэтому счётчик
// beta.N растёт на них, а не на служебных изменениях.
const SITE_PATH = /^(src\/|public\/|index\.html$|package\.json$|package-lock\.json$|vite\.config\.ts$|tsconfig.*\.json$|\.nvmrc$|changelog\.md$)/;

export function isSitePath(path) {
  return SITE_PATH.test(path);
}

/**
 * Публичные пункты накопления для раздела «Готовится»: только секция
 * «Изменения» пользовательских PR, очищенная тем же фильтром, что и
 * production changelog. Служебные данные ledger (impact, причины
 * override, номера задач) участнику не показываются; none-изменения
 * в список не входят. Лимиты держат размер beta-бандла предсказуемым.
 */
export function publicItems(changes) {
  const items = [];
  for (const change of changes) {
    if (change.impact === 'none') continue;
    const body = (change.body ?? '').replaceAll('\r\n', '\n');
    const section = /^##[ \t]+Изменения[ \t]*$/m.exec(body);
    let texts = [];
    if (section) {
      const description = body.slice(section.index + section[0].length)
        .split(/^##[ \t]+/m, 1)[0];
      texts = publicChangelogText(description)
        .split(/\n\n+/)
        .map((block) => block.replace(/^[-*]\s+/, '').replace(/\s+/g, ' ').trim())
        .filter((block) => block && !/^нет пользовательских изменений\.?$/i.test(block));
    }
    if (!texts.length) {
      const subject = publicChangelogText(
        (change.title ?? '').replace(/^[a-z]+(?:\([^)]*\))?!?:\s*/, ''),
      ).replace(/\s+/g, ' ').trim();
      if (subject) texts = [subject];
    }
    for (const text of texts) {
      items.push(text.length > 300 ? `${text.slice(0, 297).trimEnd()}…` : text);
      if (items.length >= 20) return items;
    }
  }
  return items;
}

/**
 * Подпись beta по накоплению. changes — изменения с последнего тега,
 * включая текущий PR; у каждого siteBuild отмечает, что изменение
 * собирало beta. Кандидата нет, пока нет пользовательских изменений:
 * подпись тогда честно остаётся production-версией, а не выдуманным
 * следующим номером.
 */
export function betaInfo({ baseVersion, changes, current = null, now, buildId = null }) {
  const all = current ? [...changes, current] : changes;
  const decision = decideAccumulation({ baseVersion, changes: all, now });
  const betaNumber = all.filter((change) => change.siteBuild).length;
  const label = decision.candidate
    ? `${decision.candidate}-beta.${Math.max(1, betaNumber)}`
    : null;
  // Явный пересчёт: кандидат до текущего PR, если рост impact сменил
  // номер (patch -> minor -> major). Тот же номер пересчётом не считается.
  let previousLabel = null;
  if (current && decision.candidate) {
    const before = decideAccumulation({ baseVersion, changes, now });
    if (before.candidate && before.candidate !== decision.candidate) {
      const beforeNumber = changes.filter((change) => change.siteBuild).length;
      previousLabel = `${before.candidate}-beta.${Math.max(1, beforeNumber)}`;
    }
  }
  return {
    baseVersion,
    candidate: decision.candidate,
    label,
    previousLabel,
    betaNumber,
    userCount: decision.userCount,
    noneCount: decision.noneCount,
    maxImpact: decision.maxImpact,
    items: publicItems(all),
    buildId,
  };
}

// Бюджет сборок Pages бесплатного плана: 500 сборок в месяц на аккаунт.
// Preview каждого PR и деплои зеркал тратят его, поэтому none без сайта
// сборку не запускает вовсе, а приближение к лимиту обязано быть видно
// предупреждением, а не падением деплоя в конце месяца.
export const BUILD_BUDGET_MONTHLY = 500;
export const BUILD_BUDGET_WARN_AT = 400;

export function quotaStatus(deploymentsLast30d) {
  if (!Number.isInteger(deploymentsLast30d) || deploymentsLast30d < 0) {
    throw new Error(`Некорректное число сборок: ${deploymentsLast30d}`);
  }
  const level = deploymentsLast30d >= BUILD_BUDGET_MONTHLY
    ? 'over'
    : deploymentsLast30d >= BUILD_BUDGET_WARN_AT ? 'warn' : 'ok';
  return {
    deploymentsLast30d,
    budget: BUILD_BUDGET_MONTHLY,
    warnAt: BUILD_BUDGET_WARN_AT,
    level,
    message: level === 'ok'
      ? `Сборок Pages за 30 дней: ${deploymentsLast30d} из ${BUILD_BUDGET_MONTHLY}.`
      : `Сборок Pages за 30 дней: ${deploymentsLast30d} из ${BUILD_BUDGET_MONTHLY} — бюджет на исходе, служебные PR без сайта сборку не тратят.`,
  };
}

/** Сборки preview за 30 дней из ответа Cloudflare Pages API. */
export function countRecentPreviewDeployments(deployments, now) {
  const since = Date.parse(now) - 30 * 24 * 60 * 60 * 1000;
  return deployments.filter((deployment) =>
    deployment.environment === 'preview'
    && Date.parse(deployment.created_on) >= since).length;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trimEnd();
}

function siteBuildOf(sha) {
  const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', sha);
  return files.split('\n').some((file) => file && isSitePath(file));
}

if (import.meta.main) {
  // Окружение preview-build: база и head PR, impact посчитал verify
  // классификатором из базы, заголовок и номер — для аудита в summary.
  const base = process.env.BETA_BASE_SHA;
  const head = process.env.BETA_HEAD_SHA;
  const impact = process.env.BETA_IMPACT;
  if (!base || !head || !impact) {
    throw new Error('Нужны BETA_BASE_SHA, BETA_HEAD_SHA и BETA_IMPACT.');
  }
  const now = new Date().toISOString();
  const { tag, source } = latestBase(base);
  const merged = collectChanges(source, base).map((change) => ({
    ...change,
    siteBuild: siteBuildOf(change.sha),
    body: git('show', '-s', '--format=%b', change.sha),
  }));
  const current = {
    sha: head,
    number: Number(process.env.BETA_PR_NUMBER) || null,
    title: process.env.BETA_PR_TITLE ?? '',
    body: process.env.BETA_PR_BODY ?? '',
    impact,
    mergedAt: now,
    siteBuild: true,
  };
  const info = betaInfo({
    baseVersion: tag.replace(/^v/, ''),
    changes: merged,
    current,
    now,
    buildId: head,
  });
  console.log(JSON.stringify(info));
  if (process.env.GITHUB_ENV) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(process.env.GITHUB_ENV, `ANHUB_BETA_INFO=${JSON.stringify(info)}\n`);
  }
  if (process.env.GITHUB_OUTPUT) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(process.env.GITHUB_OUTPUT,
      `beta_label=${info.label ?? ''}\nbeta_candidate=${info.candidate ?? ''}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `Beta candidate: ${info.label ?? 'нет пользовательских изменений'} ` +
      `(база ${info.baseVersion}, пользовательских PR: ${info.userCount}, ` +
      `сборка ${head.slice(0, 7)})\n`);
  }
}
