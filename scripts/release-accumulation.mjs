// Чистая логика накопления релизов (ADR 0025, этап 1 shadow): по набору
// изменений с последнего production-тега решает, выпустил бы релизный
// поезд выпуск сейчас и с каким номером. Ничего не выпускает сама.

import { IMPACTS } from './release-impact.mjs';

export const COUNT_TRIGGER = 5;
export const AGE_TRIGGER_MS = 7 * 24 * 60 * 60 * 1000;

const rank = new Map(IMPACTS.map((impact, index) => [impact, index]));
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** Следующий номер по максимальному impact; none номер не двигает. */
export function candidateVersion(baseVersion, maxImpact) {
  const version = versionPattern.exec(baseVersion ?? '');
  if (!version) throw new Error(`Некорректная базовая версия: ${baseVersion}`);
  if (!IMPACTS.includes(maxImpact)) throw new Error(`Неизвестный impact: ${maxImpact}`);
  const [major, minor, patch] = version.slice(1).map(Number);
  if (maxImpact === 'major') return `${major + 1}.0.0`;
  if (maxImpact === 'minor') return `${major}.${minor + 1}.0`;
  if (maxImpact === 'patch') return `${major}.${minor}.${patch + 1}`;
  return null;
}

/**
 * Решение по накоплению. changes — изменения после последнего тега в
 * любом порядке: { impact, mergedAt } плюс произвольные поля аудита.
 * Триггеры ADR 0025: готовый этап, 5 пользовательских PR, 7 дней с
 * первого пользовательского изменения. none в счётчик не входит и
 * триггер не запускает, но остаётся в наборе для аудита.
 */
export function decideAccumulation({ baseVersion, changes, now, stageReady = false }) {
  const nowMs = Date.parse(now);
  if (Number.isNaN(nowMs)) throw new Error(`Некорректное время решения: ${now}`);
  const sorted = [...changes].map((change) => {
    if (!IMPACTS.includes(change.impact)) {
      throw new Error(`Неизвестный impact изменения: ${change.impact}`);
    }
    const mergedMs = Date.parse(change.mergedAt);
    if (Number.isNaN(mergedMs)) throw new Error(`Некорректная дата изменения: ${change.mergedAt}`);
    return { ...change, mergedMs };
  }).sort((a, b) => a.mergedMs - b.mergedMs);

  const user = sorted.filter((change) => change.impact !== 'none');
  const none = sorted.filter((change) => change.impact === 'none');
  const maxImpact = user.reduce(
    (max, change) => (rank.get(change.impact) > rank.get(max) ? change.impact : max),
    'none',
  );
  const firstUserAt = user[0]?.mergedAt ?? null;
  const ageMs = user.length ? Math.max(0, nowMs - user[0].mergedMs) : 0;

  // Основной триггер — самый ранний по времени срабатывания: этап
  // готов сейчас, счётчик сработал на пятом PR, срок — через 7 дней
  // после первого изменения.
  const fired = [];
  if (user.length && stageReady) fired.push(['stage', nowMs]);
  if (user.length >= COUNT_TRIGGER) fired.push(['count', user[COUNT_TRIGGER - 1].mergedMs]);
  if (user.length && ageMs >= AGE_TRIGGER_MS) fired.push(['age', user[0].mergedMs + AGE_TRIGGER_MS]);
  fired.sort((a, b) => a[1] - b[1]);
  const triggers = fired.map(([name]) => name);

  const wouldRelease = triggers.length > 0;
  return {
    baseVersion,
    candidate: candidateVersion(baseVersion, maxImpact),
    maxImpact,
    userCount: user.length,
    noneCount: none.length,
    firstUserAt,
    ageMs,
    ageDays: Math.floor(ageMs / (24 * 60 * 60 * 1000)),
    triggers,
    trigger: triggers[0] ?? null,
    wouldRelease,
    state: wouldRelease ? 'ready' : 'accumulating',
    holdReason: wouldRelease
      ? null
      : user.length === 0
        ? 'нет пользовательских изменений'
        : `накоплено ${user.length} из ${COUNT_TRIGGER} PR, возраст ${Math.floor(ageMs / 86400000)} из 7 дней`,
    changes: sorted.map(({ mergedMs, ...change }) => change),
  };
}

function compareVersionValues(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/**
 * Кандидат с резервом номеров (ADR 0025, этап 4): hotfix и откаченный
 * плохой релиз занимают свой номер навсегда, кандидат накопления не
 * обещает занятое. Если кандидат не новее максимального резерва, тот
 * же impact применяется от резерва: patch 2.28.4 при резерве 2.28.4
 * становится 2.28.5, minor при резерве 2.29.0 — 2.30.0. Пересчёт
 * явный: previousCandidate и объяснение для ledger и beta-подписи.
 */
export function recalculateCandidate({ baseVersion, maxImpact, reservedVersions = [] }) {
  const candidate = candidateVersion(baseVersion, maxImpact);
  const reserved = [...new Set(reservedVersions.map((version) => {
    if (!versionPattern.test(version ?? '')) {
      throw new Error(`Некорректный резерв номера: ${version}`);
    }
    return version;
  }))].filter((version) => compareVersionValues(version, baseVersion) > 0)
    .sort(compareVersionValues);
  if (!candidate || !reserved.length
    || compareVersionValues(candidate, reserved.at(-1)) > 0) {
    return {
      candidate, previousCandidate: null, reserved,
      explanation: reserved.length
        ? `резерв ${reserved.join(', ')} кандидата ${candidate ?? 'нет'} не задевает`
        : 'резерва номеров нет',
    };
  }
  const recalculated = candidateVersion(reserved.at(-1), maxImpact);
  return {
    candidate: recalculated,
    previousCandidate: candidate,
    reserved,
    explanation: `номер ${reserved.at(-1)} занят hotfix/откатом, кандидат пересчитан ${candidate} -> ${recalculated}`,
  };
}
