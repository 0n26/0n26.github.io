// Watchdog релизов после switch-over (ADR 0025, этап 6): удержанный или
// зависший релиз не молчит. По ledger накопления, манифестам зеркал и
// beta и квоте сборок Pages решает уровень: ok, warning (видимо в
// summary и аннотациях) или escalation (красный workflow). Сам ничего
// не выпускает и не деплоит: эскалация называет точное следующее
// действие — локальный e2e Мии по замороженному SHA и запуск поезда.

import { appendFileSync } from 'node:fs';
import { buildLedger, collectChanges, latestBase } from './release-shadow.mjs';
import { readReleaseModeConfig, resolveReleaseMode } from './release-mode.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
export const QUOTA_BUDGET = 500;
export const QUOTA_WARN = 400;
export const QUOTA_ESCALATE = 475;
export const TRIGGER_ESCALATE_MS = DAY_MS;

/** Момент срабатывания триггера по набору, для возраста удержания. */
export function triggerAt(ledger) {
  if (!ledger.wouldRelease) return null;
  const user = ledger.changes.filter((change) => change.impact !== 'none');
  if (ledger.trigger === 'count') return user[4]?.mergedAt ?? null;
  if (ledger.trigger === 'age' && user[0]) {
    return new Date(Date.parse(user[0].mergedAt) + 7 * DAY_MS).toISOString();
  }
  return ledger.evaluatedAt;
}

/**
 * Оценка watchdog. production/beta — манифесты {version, buildId} или
 * null, если поверхность не ответила; quota — число сборок Pages за
 * 30 дней или null, если квота в этом прогоне не проверялась.
 */
export function assessWatchdog({ ledger, mode, production, beta, mirrorsEqual, quota, quotaExpected = false, now }) {
  const reasons = [];
  let level = 'ok';
  const warn = (text) => { reasons.push(text); if (level === 'ok') level = 'warning'; };
  const escalate = (text) => { reasons.push(text); level = 'escalation'; };

  if (mode === 'legacy') {
    warn('Включён откат switch-over (ANHUB_RELEASE_MODE=legacy): действует старая система выпуска на merge');
  }
  if (!production) escalate('Production-зеркало не отдало release-manifest.json');
  if (!beta) escalate('Beta не отдала release-manifest.json');
  if (production && mirrorsEqual === false) {
    escalate('Зеркала production разошлись по манифесту или buildId');
  }
  const baseVersion = ledger.baseTag.replace(/^v/, '');
  if (production && production.version !== baseVersion) {
    escalate(
      `Production ${production.version} не совпадает с базой накопления ${baseVersion}: ` +
      'возможен двойной выпуск или незаписанный релиз, ledger надо сверить вручную',
    );
  }

  const firedAt = triggerAt(ledger);
  const heldMs = firedAt ? Math.max(0, Date.parse(now) - Date.parse(firedAt)) : 0;
  if (ledger.wouldRelease) {
    const text =
      `Триггер релиза сработал (${ledger.trigger}), кандидат ${ledger.candidate}, ` +
      `удержание ${Math.floor(heldMs / DAY_MS)} дн.: нужен локальный e2e Мии по SHA main ` +
      'и запуск Release train с подтверждением номера';
    if (heldMs >= TRIGGER_ESCALATE_MS) escalate(text);
    else warn(text);
  } else if (ledger.userCount > 0 && ledger.ageDays >= 5) {
    warn(
      `Накопление стареет: ${ledger.userCount} пользовательских PR, возраст ` +
      `${ledger.ageDays} дн. из 7, кандидат ${ledger.candidate}`,
    );
  }

  if (beta && ledger.candidate) {
    const expectedBeta = `${ledger.candidate}-beta.`;
    if (!beta.version.startsWith(expectedBeta) && beta.version !== ledger.candidate) {
      warn(
        `Beta подписана ${beta.version}, а кандидат накопления ${ledger.candidate}: ` +
        'beta могла отстать от main',
      );
    }
  }
  if (quotaExpected && typeof quota !== 'number') {
    warn('Квота сборок Pages не проверена: API деплойментов недоступен токену watchdog');
  }
  if (typeof quota === 'number') {
    if (quota >= QUOTA_ESCALATE) {
      escalate(`Квота сборок Pages на исходе: ${quota} из ${QUOTA_BUDGET} за 30 дней`);
    } else if (quota >= QUOTA_WARN) {
      warn(`Сборок Pages за 30 дней уже ${quota} из ${QUOTA_BUDGET}`);
    }
  }

  return {
    level,
    reasons,
    triggerAt: firedAt,
    heldDays: Math.floor(heldMs / DAY_MS),
    candidate: ledger.candidate,
    userCount: ledger.userCount,
    noneCount: ledger.noneCount,
    ageDays: ledger.ageDays,
    holdReason: ledger.holdReason,
    quota: quota ?? null,
  };
}

export function renderWatchdog(assessment, { mode, production, beta }) {
  const lines = [
    '## Watchdog релизов',
    '',
    `- Режим выпуска: ${mode}`,
    `- Production: ${production ? `${production.version} (${String(production.buildId).slice(0, 7)})` : 'не отвечает'}`,
    `- Beta: ${beta ? `${beta.version} (${String(beta.buildId).slice(0, 7)})` : 'не отвечает'}`,
    `- Накопление: пользовательских PR ${assessment.userCount}, none ${assessment.noneCount}, ` +
      `возраст ${assessment.ageDays} дн., кандидат ${assessment.candidate ?? 'нет'}`,
    assessment.quota === null
      ? '- Квота сборок Pages: в этом прогоне не проверялась'
      : `- Квота сборок Pages: ${assessment.quota} из ${QUOTA_BUDGET} за 30 дней`,
    `- Уровень: **${assessment.level}**`,
  ];
  if (assessment.reasons.length) {
    lines.push('', ...assessment.reasons.map((reason) => `- ${reason}`));
  } else if (assessment.holdReason) {
    lines.push(`- Релиз удерживается штатно: ${assessment.holdReason}`);
  }
  return `${lines.join('\n')}\n`;
}

async function fetchManifest(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const manifest = await response.json();
    return { version: manifest.version, buildId: manifest.buildId, raw: manifest };
  } catch {
    return null;
  }
}

/** Сборки Pages за 30 дней по обоим окружениям; null без токена. */
async function fetchQuota() {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  if (!token || !account || process.env.WATCHDOG_QUOTA !== '1') return null;
  const since = new Date(Date.now() - 30 * DAY_MS).toISOString();
  let count = 0;
  for (const env of ['preview', 'production']) {
    for (let page = 1; page <= 20; page += 1) {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}` +
        `/pages/projects/0n26/deployments?env=${env}&page=${page}`,
        { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) },
      ).catch(() => null);
      if (!response?.ok) {
        console.log(`::warning::API деплойментов Pages: ${response?.status ?? 'нет ответа'}`);
        return null;
      }
      const body = await response.json();
      const result = body.result ?? [];
      count += result.filter((item) => (item.created_on ?? '') >= since).length;
      // Страница целиком старше окна — дальше только старее.
      if (!result.length || (result.at(-1).created_on ?? '') < since) break;
    }
  }
  return count;
}

if (import.meta.main) {
  const now = new Date().toISOString();
  const { mode } = resolveReleaseMode({
    config: readReleaseModeConfig(),
    override: process.env.ANHUB_RELEASE_MODE ?? '',
  });
  const { tag, source } = latestBase('HEAD');
  const { execFileSync } = await import('node:child_process');
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const ledger = buildLedger({
    baseTag: tag,
    headSha,
    changes: collectChanges(source, 'HEAD'),
    now,
  });
  const [cloudflare, github, beta] = await Promise.all([
    fetchManifest('https://0n26.pages.dev/release-manifest.json'),
    fetchManifest('https://0n26.github.io/release-manifest.json'),
    fetchManifest('https://beta.0n26.pages.dev/release-manifest.json'),
  ]);
  const mirrorsEqual = cloudflare && github
    ? JSON.stringify(cloudflare.raw) === JSON.stringify(github.raw)
    : null;
  const quota = await fetchQuota();
  const assessment = assessWatchdog({
    ledger, mode, production: cloudflare, beta, mirrorsEqual, quota,
    quotaExpected: process.env.WATCHDOG_QUOTA === '1', now,
  });
  const text = renderWatchdog(assessment, { mode, production: cloudflare, beta });
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  for (const reason of assessment.reasons) {
    console.log(`::${assessment.level === 'escalation' ? 'error' : 'warning'}::${reason}`);
  }
  if (assessment.level === 'escalation') process.exit(1);
}
