// Beta candidate (ADR 0025, этап 2): подпись preview-сборки кандидатом
// следующего релиза X.Y.Z-beta.N. Считается в preview-build от базы PR:
// накопление с последнего production-тега плюс сам PR как следующее
// изменение. Production-сборка этих данных не получает и подписывается
// версией релиза, как раньше; старая система выпуска действует до
// switch-over и здесь не меняется.

import { execFileSync } from 'node:child_process';
import { decideAccumulation, recalculateCandidate } from './release-accumulation.mjs';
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
export function betaInfo({ baseVersion, changes, current = null, now, buildId = null, reservedVersions = [] }) {
  const all = current ? [...changes, current] : changes;
  const decision = decideAccumulation({ baseVersion, changes: all, now });
  // Резерв hotfix/отката пересчитывает кандидата явно: beta не
  // обещает номер, уже занятый срочным patch (0N2-290).
  const recalculated = recalculateCandidate({
    baseVersion, maxImpact: decision.maxImpact, reservedVersions,
  });
  const candidate = recalculated.candidate;
  const betaNumber = all.filter((change) => change.siteBuild).length;
  const label = candidate
    ? `${candidate}-beta.${Math.max(1, betaNumber)}`
    : null;
  // Явный пересчёт: кандидат до текущего PR, если рост impact сменил
  // номер (patch -> minor -> major). Тот же номер пересчётом не считается.
  let previousLabel = null;
  if (recalculated.previousCandidate) {
    previousLabel = `${recalculated.previousCandidate}-beta.${Math.max(1, betaNumber)}`;
  } else if (current && candidate) {
    const before = decideAccumulation({ baseVersion, changes, now });
    const beforeCandidate = recalculateCandidate({
      baseVersion, maxImpact: before.maxImpact, reservedVersions,
    }).candidate;
    if (beforeCandidate && beforeCandidate !== candidate) {
      const beforeNumber = changes.filter((change) => change.siteBuild).length;
      previousLabel = `${beforeCandidate}-beta.${Math.max(1, beforeNumber)}`;
    }
  }
  return {
    baseVersion,
    candidate,
    reservedVersions: recalculated.reserved,
    candidateExplanation: recalculated.explanation,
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

/**
 * Публичная часть beta-данных для бандла: только то, что показывает
 * интерфейс. Служебные поля накопления (noneCount, maxImpact,
 * betaNumber) участнику не отдаются даже в исходнике сборки.
 */
export function publicBetaInfo(info) {
  if (!info) return null;
  const { baseVersion, candidate, label, previousLabel, userCount, buildId } = info;
  return { baseVersion, candidate, label, previousLabel, userCount, buildId };
}

// Бюджет сборок Pages бесплатного плана — 500 в месяц; предупреждение
// при 400 считает preview-deploy в ci.yml инлайн, потому что в job с
// секретами checkout нет. Здесь только расчёт кандидата.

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
  // BETA_CURRENT=0 — обновление beta с main после релиза: текущего PR
  // нет, накопление считается как есть.
  const current = process.env.BETA_CURRENT === '0' ? null : {
    sha: head,
    number: Number(process.env.BETA_PR_NUMBER) || null,
    title: process.env.BETA_PR_TITLE ?? '',
    body: process.env.BETA_PR_BODY ?? '',
    impact,
    mergedAt: now,
    siteBuild: true,
  };
  const baseVersion = tag.replace(/^v/, '');
  const reservedVersions = git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*')
    .split('\n').filter(Boolean).map((name) => name.slice(1));
  const info = betaInfo({
    baseVersion,
    reservedVersions,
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
