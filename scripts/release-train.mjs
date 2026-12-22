// Release train (ADR 0025): заморозка кандидата, машина состояний,
// финальный gate, продвижение артефакта и дайджест. Switch-over
// выполнен: это единственный путь обновления production, workflow
// запускается с подтверждением номера, dry-run по умолчанию. Чистые
// функции записи релиза переиспользуются из scripts/release.mjs.

import { execFileSync } from 'node:child_process';
import {
  candidateVersion, decideAccumulation, recalculateCandidate,
} from './release-accumulation.mjs';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectChanges, latestBase } from './release-shadow.mjs';
import { releaseEntry, snapshot } from './release.mjs';

const shaPattern = /^[0-9a-f]{40}$/;

export function assertSha(sha, name = 'SHA') {
  if (!shaPattern.test(sha ?? '')) throw new Error(`Некорректный ${name}: ${sha}`);
  return sha;
}

/**
 * Заморозка кандидата на конкретном SHA (0N2-275). Набор изменений
 * фиксируется списком SHA: PR, смерженный после заморозки, в набор не
 * попадает при любом повторном чтении main и уходит в следующее
 * накопление от frozenSha. Заморозка возможна только когда триггер
 * ADR 0025 сработал (готовый этап, 5 пользовательских PR или 7 дней)
 * и кандидат существует; иначе честный отказ с причиной удержания,
 * а не выдуманный релиз из пустого накопления.
 *
 * Идемпотентность: тот же вход (база, SHA, набор, время) даёт тот же
 * snapshot и тот же idempotencyKey — повторный триггер того же
 * накопления не плодит второй релиз.
 */
export function freezeAccumulation({ baseTag, frozenSha, changes, now, stageReady = false, reservedVersions = [], pendingBackports = [], rolledBackFrom = null }) {
  assertSha(frozenSha, 'frozen SHA');
  if (pendingBackports.length) {
    throw new Error(
      `Заморозка обычного релиза заблокирована: нет backport в main для ${pendingBackports.join(', ')}.`,
    );
  }
  if (!/^v\d+\.\d+\.\d+$/.test(baseTag ?? '')) {
    throw new Error(`Некорректный базовый тег: ${baseTag}`);
  }
  for (const change of changes) assertSha(change.sha, 'SHA изменения');
  const decision = decideAccumulation({
    baseVersion: baseTag.slice(1),
    changes,
    now,
    stageReady,
  });
  if (!decision.candidate) {
    throw new Error('Заморозка невозможна: нет пользовательских изменений, кандидата нет.');
  }
  if (!decision.wouldRelease) {
    throw new Error(`Заморозка невозможна: триггер не сработал (${decision.holdReason}).`);
  }
  // Резерв hotfix/отката: кандидат не обещает занятый номер, пересчёт
  // явный и остаётся в ledger (0N2-290).
  const recalculated = recalculateCandidate({
    baseVersion: decision.baseVersion,
    maxImpact: decision.maxImpact,
    reservedVersions,
  });
  return {
    state: 'frozen',
    baseTag,
    baseVersion: decision.baseVersion,
    candidate: recalculated.candidate,
    previousCandidate: recalculated.previousCandidate,
    reservedVersions: recalculated.reserved,
    candidateExplanation: recalculated.explanation,
    rolledBackFrom,
    maxImpact: decision.maxImpact,
    trigger: decision.trigger,
    triggers: decision.triggers,
    frozenSha,
    frozenAt: now,
    userCount: decision.userCount,
    noneCount: decision.noneCount,
    firstUserAt: decision.firstUserAt,
    // Набор — ровно изменения решения, в порядке merge. Тела коммитов
    // сюда не кладём: changelog собирается из git по этим SHA на
    // замороженном коммите, а не из подвижного описания PR.
    changes: decision.changes.map((change) => ({
      sha: change.sha,
      number: change.number ?? null,
      title: change.title,
      impact: change.impact,
      mergedAt: change.mergedAt,
    })),
    nextAccumulationFrom: frozenSha,
    idempotencyKey: `${baseTag}..${frozenSha}->v${recalculated.candidate}`,
  };
}

/**
 * Разделение изменений относительно заморозки: включённые в релиз и
 * следующее накопление. PR во время проверок виден во втором списке и
 * не может молча попасть в первый, потому что набор задан SHA.
 */
export function partitionChanges(frozen, changes) {
  const included = new Set(frozen.changes.map((change) => change.sha));
  return {
    included: changes.filter((change) => included.has(change.sha)),
    next: changes.filter((change) => !included.has(change.sha)),
  };
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trimEnd();
}

/** Источник тега: snapshot-коммит тега смотрит parent'ом на код релиза. */
export function tagSourceSha(tag) {
  const subject = git('show', '-s', '--format=%s', `refs/tags/${tag}`);
  const source = subject === `Release snapshot: ${tag}` ? `refs/tags/${tag}^` : `refs/tags/${tag}`;
  return git('rev-parse', source);
}

function isAncestor(ancestor, descendant) {
  try {
    git('merge-base', '--is-ancestor', ancestor, descendant);
    return true;
  } catch {
    return false;
  }
}

function releaseTags() {
  return git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*')
    .split('\n').filter(Boolean)
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
}

/**
 * Resume частично опубликованного релиза: snapshot-тег уже создан на
 * том же frozen SHA, но второе зеркало ещё не доехало. Последний тег
 * в этом состоянии — сам кандидат, поэтому обычное накопление от него
 * пустое и повторный dispatch раньше умирал. Здесь восстанавливаются
 * исходные база, набор и кандидат из тега и истории, без пересчёта
 * резерва: номер уже выпущен и не должен сдвигаться из-за самого себя.
 * Тег на том же SHA, не сходящийся с набором, changelog или базой, —
 * чужой: жёсткая остановка, а не молчаливое переиспользование номера.
 * Возвращает null, когда тега на frozen SHA нет и заморозка обычная.
 */
export function resumeFreezeFromGit({ frozenSha, baseTag = null, now, stageReady = false }) {
  const tags = releaseTags();
  const atFrozen = tags.filter((tag) => tagSourceSha(tag) === frozenSha);
  if (!atFrozen.length) return null;
  if (atFrozen.length > 1) {
    throw new Error(
      `На frozen SHA несколько релизных тегов (${atFrozen.join(', ')}): resume неоднозначен, стоп.`,
    );
  }
  const [tag] = atFrozen;
  const candidate = tag.slice(1);
  const newer = tags.filter((name) => compareVersions(name.slice(1), candidate) > 0);
  if (newer.length) {
    throw new Error(
      `Resume ${tag} остановлен: уже существует более новый релизный тег ${newer.sort((a, b) => compareVersions(a.slice(1), b.slice(1))).at(-1)}.`,
    );
  }
  let changelog;
  try {
    changelog = git('show', `refs/tags/${tag}:changelog.md`);
  } catch {
    throw new Error(`Тег ${tag} на frozen SHA без changelog: чужой тег, resume запрещён.`);
  }
  const heading = /^## \[?(\d+\.\d+\.\d+)\]?(?:\([^)]*\/compare\/v(\d+\.\d+\.\d+)\.\.\.v(\d+\.\d+\.\d+)\))?/m
    .exec(changelog);
  if (!heading || heading[1] !== candidate
    || (heading[3] && heading[3] !== candidate)) {
    throw new Error(
      `Тег ${tag} на frozen SHA не сходится с changelog (${heading?.[1] ?? 'нет записи'}): чужой тег, resume запрещён.`,
    );
  }
  // Исходная база — старший релизный тег-предок frozen SHA младше
  // кандидата. Сам кандидат из выбора исключён, иначе набор пуст.
  const bases = tags
    .filter((name) => compareVersions(name.slice(1), candidate) < 0)
    .map((name) => ({ tag: name, source: tagSourceSha(name) }))
    .filter(({ source }) => source !== frozenSha && isAncestor(source, frozenSha))
    .sort((a, b) => compareVersions(a.tag.slice(1), b.tag.slice(1)));
  const base = bases.at(-1);
  if (!base) {
    throw new Error(`Для resume ${tag} не найдена исходная база-предок frozen SHA: стоп.`);
  }
  if (baseTag && baseTag !== base.tag) {
    throw new Error(
      `Resume ${tag} восстанавливает базу ${base.tag}, а не запрошенную ${baseTag}: стоп.`,
    );
  }
  const changes = collectChanges(base.source, frozenSha);
  const snapshot = git('show', '-s', '--format=%s', `refs/tags/${tag}`) === `Release snapshot: ${tag}`;
  const frozenAt = snapshot
    ? new Date(git('show', '-s', '--format=%cI', `refs/tags/${tag}`)).toISOString()
    : now;
  const decision = decideAccumulation({
    baseVersion: base.tag.slice(1), changes, now: frozenAt, stageReady,
  });
  if (!decision.candidate) {
    throw new Error(`Тег ${tag} на frozen SHA без пользовательских изменений набора: чужой тег, resume запрещён.`);
  }
  // Compare в заголовке называет источник истории changelog: базу или
  // резервный hotfix, от которого кандидат был пересчитан при первой
  // заморозке. Кандидат обязан сходиться ровно с одним из этих путей,
  // иначе тег не принадлежит этому набору.
  const historySource = heading[2] ?? base.tag.slice(1);
  if (compareVersions(historySource, base.tag.slice(1)) < 0
    || compareVersions(historySource, candidate) >= 0
    || !tags.includes(`v${historySource}`)) {
    throw new Error(
      `Тег ${tag} называет источник истории v${historySource} вне базы ${base.tag} и кандидата: чужой тег, resume запрещён.`,
    );
  }
  const expected = candidateVersion(historySource, decision.maxImpact);
  if (expected !== candidate) {
    throw new Error(
      `Тег ${tag} не сходится с набором от ${base.tag} (ожидался кандидат ${expected}): чужой тег, resume запрещён.`,
    );
  }
  const reservedVersions = historySource === base.tag.slice(1) ? [] : [historySource];
  // Тег уже создан, значит триггер при первой заморозке сработал.
  // Count/age восстанавливаются из набора; если их не было, это был
  // готовый этап, даже когда повторный dispatch флаг не передал.
  const triggers = decision.triggers.length ? decision.triggers : ['stage'];
  return {
    state: 'frozen',
    baseTag: base.tag,
    baseVersion: base.tag.slice(1),
    candidate,
    previousCandidate: decision.candidate === candidate ? null : decision.candidate,
    reservedVersions,
    candidateExplanation:
      `resume существующего тега ${tag}: исходные база, набор и кандидат восстановлены без пересчёта резерва`,
    rolledBackFrom: null,
    maxImpact: decision.maxImpact,
    trigger: triggers[0],
    triggers,
    frozenSha,
    frozenAt,
    userCount: decision.userCount,
    noneCount: decision.noneCount,
    firstUserAt: decision.firstUserAt,
    changes: decision.changes.map((change) => ({
      sha: change.sha,
      number: change.number ?? null,
      title: change.title,
      impact: change.impact,
      mergedAt: change.mergedAt,
    })),
    nextAccumulationFrom: frozenSha,
    idempotencyKey: `${base.tag}..${frozenSha}->${tag}`,
    resume: true,
    resumedTag: tag,
  };
}

/**
 * Заморозка по git-истории: база — последний релизный тег-предок
 * frozenSha (или явный baseTag для dry-run replay истории), набор —
 * коммиты базы..frozenSha. Frozen SHA обязан быть предком или равен
 * HEAD проверяемого дерева, иначе набор не соответствует коду.
 * Существующий тег кандидата на том же SHA — resume того же релиза.
 */
export function freezeFromGit({ frozenSha, baseTag = null, now, stageReady = false, reservedVersions = null }) {
  assertSha(frozenSha, 'frozen SHA');
  const resolved = git('rev-parse', `${frozenSha}^{commit}`);
  if (resolved !== frozenSha) throw new Error(`Frozen SHA не коммит: ${frozenSha}`);
  const resumed = resumeFreezeFromGit({ frozenSha, baseTag, now, stageReady });
  if (resumed) return resumed;
  const base = baseTag
    ? { tag: baseTag, source: tagSourceSha(baseTag) }
    : latestBase(frozenSha);
  git('merge-base', '--is-ancestor', base.source, frozenSha);
  const changes = collectChanges(base.source, frozenSha);
  const reserved = reservedVersions ?? git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*')
    .split('\n').filter(Boolean).map((tag) => tag.slice(1))
    .filter((version) => compareVersions(version, base.tag.slice(1)) > 0);
  return freezeAccumulation({
    baseTag: base.tag, frozenSha, changes, now, stageReady, reservedVersions: reserved,
  });
}

// --- Машина состояний, очередь и ledger (0N2-276) ---

export const TRAIN_STATES = [
  'frozen', 'gating', 'ready-for-release', 'tagging', 'tagged',
  'deploying', 'smoke', 'held', 'done',
];

const transitions = new Map([
  ['frozen', new Map([['gate-start', 'gating']])],
  ['gating', new Map([['gate-pass', 'ready-for-release'], ['gate-fail', 'held']])],
  ['ready-for-release', new Map([['tag-start', 'tagging']])],
  ['tagging', new Map([['tag-done', 'tagged'], ['tag-fail', 'held']])],
  ['tagged', new Map([['deploy-start', 'deploying']])],
  ['deploying', new Map([
    ['mirror-done', 'deploying'], ['mirror-fail', 'deploying'],
    ['retry', 'deploying'], ['deploy-done', 'smoke'],
  ])],
  ['smoke', new Map([['smoke-pass', 'done'], ['smoke-fail', 'held']])],
  ['held', new Map([['refreeze', 'frozen'], ['retry', null]])],
  ['done', new Map()],
]);

export function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** Ledger — источник состояния релиза: snapshot заморозки плюс история. */
export function createLedger(frozen, at = frozen.frozenAt) {
  return {
    ...frozen,
    state: 'frozen',
    tag: null,
    mirrors: { cloudflare: 'pending', github: 'pending' },
    failedMirror: null,
    attempts: 0,
    holdReason: null,
    heldAt: null,
    heldFrom: null,
    previousCandidate: frozen.previousCandidate ?? null,
    history: [{
      state: 'frozen',
      event: 'freeze',
      at,
      detail: frozen.resume ? `resume ${frozen.resumedTag}, ${frozen.trigger}` : frozen.trigger,
    }],
  };
}

function moved(ledger, state, event, at, detail, patch = {}) {
  return {
    ...ledger,
    ...patch,
    state,
    history: [...ledger.history, { state, event, at, detail: detail ?? null }],
  };
}

/**
 * Переход машины состояний. Нелегальный переход — ошибка, а не тихий
 * пропуск: релиз нельзя выпустить в обход gate, тега или зеркал.
 * Красный gate удерживает релиз без тега, номер не сгорает: held
 * хранит кандидата и причину, исправление идёт refreeze новым SHA.
 * Частичный деплой не откатывается: mirror-done идемпотентен, retry
 * продолжает тот же релиз с того же состояния.
 */
export function transition(ledger, event, { at, detail = null, mirror = null, tag = null, refrozen = null } = {}) {
  if (!at) throw new Error('Переходу нужно время at.');
  const allowed = transitions.get(ledger.state);
  if (!allowed?.has(event)) {
    throw new Error(`Переход ${event} из состояния ${ledger.state} запрещён.`);
  }
  if (event === 'mirror-done' || event === 'mirror-fail') {
    if (!Object.hasOwn(ledger.mirrors, mirror ?? '')) {
      throw new Error(`Неизвестное зеркало: ${mirror}`);
    }
    if (event === 'mirror-done' && ledger.mirrors[mirror] === 'done') return ledger;
    const mirrors = { ...ledger.mirrors, [mirror]: event === 'mirror-done' ? 'done' : 'failed' };
    return moved(ledger, 'deploying', event, at, mirror, {
      mirrors,
      failedMirror: event === 'mirror-fail' ? mirror : ledger.failedMirror === mirror ? null : ledger.failedMirror,
      attempts: event === 'mirror-fail' ? ledger.attempts + 1 : ledger.attempts,
    });
  }
  if (event === 'deploy-done') {
    const pending = Object.entries(ledger.mirrors).filter(([, v]) => v !== 'done').map(([k]) => k);
    if (pending.length) throw new Error(`Деплой не завершён, зеркала не готовы: ${pending.join(', ')}`);
  }
  if (event === 'tag-done') {
    if (tag !== `v${ledger.candidate}`) {
      throw new Error(`Тег ${tag} не соответствует кандидату v${ledger.candidate}.`);
    }
    return moved(ledger, 'tagged', event, at, tag, { tag });
  }
  if (event === 'gate-fail' || event === 'tag-fail' || event === 'smoke-fail') {
    if (!detail) throw new Error('Удержание релиза требует причину.');
    return moved(ledger, 'held', event, at, detail, {
      holdReason: detail, heldAt: at, heldFrom: ledger.state,
    });
  }
  if (event === 'refreeze') {
    if (ledger.tag) throw new Error('После тега refreeze запрещён: номер уже выпущен.');
    if (!refrozen || refrozen.baseTag !== ledger.baseTag) {
      throw new Error('Refreeze требует новый snapshot от того же базового тега.');
    }
    // История удержания сохраняется: ledger — источник состояния, а
    // не только текущий snapshot. moved() допишет событие refreeze.
    const fresh = createLedger(refrozen, at);
    return moved({ ...fresh, history: ledger.history }, 'frozen', event, at,
      refrozen.candidate === ledger.candidate ? 'тот же кандидат' : `кандидат пересчитан ${ledger.candidate} -> ${refrozen.candidate}`,
      {
        previousCandidate: refrozen.candidate === ledger.candidate ? ledger.previousCandidate : ledger.candidate,
      });
  }
  if (event === 'retry') {
    if (ledger.state === 'held') {
      if (ledger.heldFrom === 'gating') {
        throw new Error('После красного gate нужен refreeze новым SHA, а не retry того же набора.');
      }
      return moved(ledger, ledger.heldFrom, event, at, detail, {
        holdReason: null, heldAt: null, heldFrom: null, attempts: ledger.attempts + 1,
      });
    }
    return moved(ledger, 'deploying', event, at, detail, { attempts: ledger.attempts + 1 });
  }
  const next = allowed.get(event);
  return moved(ledger, next, event, at, detail,
    event === 'gate-pass' ? { holdReason: null, heldAt: null, heldFrom: null } : {});
}

/** Монотонность: кандидат строго новее базы и текущего production. */
export function assertMonotonic(ledger, productionVersion) {
  if (compareVersions(ledger.candidate, ledger.baseVersion) <= 0) {
    throw new Error(`Кандидат ${ledger.candidate} не новее базы ${ledger.baseVersion}.`);
  }
  if (productionVersion && compareVersions(ledger.candidate, productionVersion) <= 0) {
    throw new Error(
      `Кандидат ${ledger.candidate} не новее production ${productionVersion}: ` +
      'деплой назад возможен только явным rollback.',
    );
  }
  return ledger;
}

/**
 * Единая очередь production-релизов: один активный, остальные ждут по
 * порядку. Повторный триггер того же накопления (тот же
 * idempotencyKey) — дубликат, а не второй релиз.
 */
export function enqueueRelease(queue, ledger) {
  const known = [queue.active, ...queue.waiting].filter(Boolean);
  if (known.some((item) => item.idempotencyKey === ledger.idempotencyKey)) {
    return { queue, duplicate: true };
  }
  if (!queue.active) return { queue: { active: ledger, waiting: queue.waiting }, duplicate: false };
  return { queue: { active: queue.active, waiting: [...queue.waiting, ledger] }, duplicate: false };
}

export function completeActive(queue) {
  if (!queue.active) throw new Error('Очередь пуста: завершать нечего.');
  if (queue.active.state !== 'done') {
    throw new Error(`Активный релиз в состоянии ${queue.active.state}, а не done.`);
  }
  const [next = null, ...waiting] = queue.waiting;
  return { active: next, waiting };
}

export function holdAgeMs(ledger, now) {
  return ledger.heldAt ? Math.max(0, Date.parse(now) - Date.parse(ledger.heldAt)) : 0;
}

/** Человекочитаемый ledger для summary workflow и отчёта. */
export function renderTrainLedger(ledger, now) {
  const lines = [
    `## Release train ${ledger.candidate}`,
    '',
    `- Состояние: ${ledger.state}, база: ${ledger.baseTag}, триггер: ${ledger.trigger}`,
    `- Замороженный SHA: \`${ledger.frozenSha}\`, набор: ${ledger.userCount} пользовательских, ${ledger.noneCount} none`,
    `- Тег: ${ledger.tag ?? 'нет'}, зеркала: cloudflare=${ledger.mirrors.cloudflare}, github=${ledger.mirrors.github}, попыток retry: ${ledger.attempts}`,
  ];
  if (ledger.state === 'held') {
    lines.push(`- Удержан: ${ledger.holdReason} (возраст ${Math.floor(holdAgeMs(ledger, now) / 60000)} мин, номер не сгорел)`);
  }
  if (ledger.resume) lines.push(`- Resume существующего тега ${ledger.resumedTag}: база, набор и кандидат восстановлены без пересчёта резерва`);
  if (ledger.previousCandidate) lines.push(`- Кандидат пересчитан: ${ledger.previousCandidate} -> ${ledger.candidate}`);
  lines.push('', '| Состояние | Событие | Время | Детали |', '|---|---|---|---|');
  for (const row of ledger.history) {
    lines.push(`| ${row.state} | ${row.event} | ${row.at} | ${row.detail ?? ''} |`);
  }
  return `${lines.join('\n')}\n`;
}


// --- Финальный gate кандидата (0N2-277) ---

/**
 * Оценка финального gate. Ledger обязан быть в gating. Все проверки
 * явные: функциональные тесты замороженного SHA, smoke собранного
 * артефакта кандидата, smoke beta/gateway и локальный браузерный e2e
 * Мии как evidence (buildId и версия обязаны совпасть с заморозкой,
 * сценарии названы). Красный gate -> held с причинами, тега нет,
 * номер не сгорел. Зелёный -> ready-for-release, отдельное от Done
 * состояние гейта эпика.
 */
export function evaluateGate(ledger, checks, at) {
  if (ledger.state !== 'gating') {
    throw new Error(`Gate оценивается из gating, а не из ${ledger.state}.`);
  }
  const failures = [];
  if (checks.functional !== 'pass') failures.push('функциональные тесты замороженного SHA красные');
  if (checks.artifactSmoke !== 'pass') failures.push('smoke артефакта кандидата красный');
  if (checks.betaSmoke !== 'pass') failures.push('smoke beta/gateway красный');
  if (checks.requireLocalE2e) {
    const e2e = checks.localE2e;
    if (!e2e || e2e.result !== 'pass') failures.push('нет зелёного локального браузерного e2e');
    else if (e2e.buildId !== ledger.frozenSha) failures.push('локальный e2e не по замороженному SHA');
    else if (e2e.version !== ledger.candidate) failures.push('локальный e2e не по версии кандидата');
    else if (!e2e.scenarios?.length) failures.push('локальный e2e без названных сценариев');
  }
  if (failures.length) {
    return transition(ledger, 'gate-fail', { at, detail: failures.join('; ') });
  }
  return transition(ledger, 'gate-pass', {
    at,
    detail: checks.requireLocalE2e
      ? `functional+artifact+beta+e2e (${checks.localE2e.scenarios.join(', ')})`
      : 'functional+artifact+beta (dry-run без локального e2e)',
  });
}

/**
 * Smoke собранного артефакта кандидата до тега и зеркал: манифест
 * называет именно кандидата, замороженный buildId и stable-канал,
 * оболочка несёт ту же версию, beta-подписи и каталога в артефакте
 * нет. Буквальный beta-артефакт на зеркала не продвигается: у него
 * channel=beta и подпись кандидата, production нужен stable-артефакт
 * того же замороженного SHA, собранный один раз и продвигаемый как есть.
 */
export function smokeArtifact(dir, { version, buildId }) {
  const failures = [];
  const manifestPath = join(dir, 'release-manifest.json');
  const indexPath = join(dir, 'index.html');
  if (!existsSync(manifestPath)) failures.push('нет release-manifest.json');
  if (!existsSync(indexPath)) failures.push('нет index.html');
  if (existsSync(join(dir, 'catalog-index.json'))) failures.push('в артефакте catalog-index.json');
  if (existsSync(manifestPath) && existsSync(indexPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.version !== version) failures.push(`манифест версия ${manifest.version}, ожидалась ${version}`);
    if (manifest.buildId !== buildId) failures.push(`манифест buildId ${manifest.buildId}, ожидался ${buildId}`);
    if (manifest.channel !== 'stable') failures.push(`манифест канал ${manifest.channel}, ожидался stable`);
    const index = readFileSync(indexPath, 'utf8');
    if (!index.includes(`&quot;version&quot;:&quot;${version}&quot;`)) {
      failures.push('index.html не несёт версию кандидата в identity');
    }
    // Beta-подпись ловит канал манифеста: текст changelog в оболочке
    // легитимно может упоминать beta-версии прошлых релизов.
  }
  return { ok: failures.length === 0, failures };
}

/**
 * Файлы кандидата для сборки артефакта и snapshot тега: changelog с
 * одной записью на замороженный набор поверх истории базового тега и
 * версии package/lock. Запись собирает существующий releaseEntry:
 * только секция «Изменения», none не публикуется, служебное вырезано.
 */
/**
 * Тег, чья история changelog — основа записи кандидата: при резерве
 * hotfix это тег hotfix, иначе запись hotfix потерялась бы в
 * следующем накопленном релизе. Без резерва — базовый тег.
 */
export function changelogSourceTag(ledger) {
  const reserved = [...(ledger.reservedVersions ?? [])].sort(compareVersions);
  return reserved.length ? `v${reserved.at(-1)}` : ledger.baseTag;
}

export function candidateFiles(ledger, repository, read, baseChangelog) {
  const changes = ledger.changes.map((change) => {
    const [subject, ...lines] = git('show', '-s', '--format=%s%n%b', change.sha).split('\n');
    const pr = /^(.*) \(#([1-9]\d*)\)$/.exec(subject);
    return {
      title: pr?.[1] ?? subject,
      body: lines.join('\n'),
      number: pr?.[2] ?? change.number,
      sha: change.sha,
    };
  });
  const entry = releaseEntry(repository, changelogSourceTag(ledger).slice(1), ledger.candidate, ledger.frozenAt, changes);
  const heading = /^## \[?\d+\.\d+\.\d+\b/m;
  const start = baseChangelog.search(heading);
  if (start < 0) throw new Error(`В changelog базы ${ledger.baseTag} нет истории релизов.`);
  const changelog = `${baseChangelog.slice(0, start)}${entry}\n\n${baseChangelog.slice(start)}`;
  const entries = changelog.match(new RegExp(`^## \\[${ledger.candidate.replaceAll('.', '\\.')}\\]`, 'gm')) ?? [];
  if (entries.length !== 1) throw new Error(`Запись ${ledger.candidate} в changelog не одна: ${entries.length}`);
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  pkg.version = lock.version = lock.packages[''].version = ledger.candidate;
  return {
    entry,
    files: {
      'package.json': `${JSON.stringify(pkg, null, 2)}\n`,
      'package-lock.json': `${JSON.stringify(lock, null, 2)}\n`,
      'changelog.md': changelog,
    },
  };
}


// --- Тег и продвижение артефакта без пересборки (0N2-278) ---

/**
 * План публикации по наблюдаемому состоянию мира: тег и манифесты
 * зеркал. Каждый шаг check-then-act, поэтому повторный запуск после
 * частичного сбоя продолжает тот же релиз: готовое зеркало
 * пропускается, существующий тег того же замороженного SHA
 * принимается, а тег чужого SHA или зеркало новее кандидата —
 * жёсткая остановка, а не перезапись номера.
 */
export function planPublish(ledger, observed) {
  if (!['ready-for-release', 'tagging', 'tagged', 'deploying', 'smoke'].includes(ledger.state)) {
    throw new Error(`Публикация из состояния ${ledger.state} запрещена: нужен зелёный gate.`);
  }
  if (compareVersions(ledger.candidate, ledger.baseVersion) <= 0) {
    throw new Error(`Кандидат ${ledger.candidate} не новее базы ${ledger.baseVersion}.`);
  }
  // Production равный кандидату — частичный релиз того же номера,
  // resume разрешён; production новее кандидата — стоп.
  if (observed.productionVersion
    && compareVersions(ledger.candidate, observed.productionVersion) < 0) {
    throw new Error(`Production ${observed.productionVersion} новее кандидата ${ledger.candidate}.`);
  }
  const steps = [];
  const tag = observed.tag ?? { exists: false };
  if (tag.exists) {
    if (tag.parentSha !== ledger.frozenSha || tag.changelogVersion !== ledger.candidate) {
      throw new Error(
        `Тег v${ledger.candidate} уже существует на другом содержимом ` +
        `(parent ${tag.parentSha}, changelog ${tag.changelogVersion}): номер не переиспользуется.`,
      );
    }
    steps.push({ step: 'tag', action: 'skip', reason: 'тег уже на замороженном SHA' });
  } else {
    steps.push({ step: 'tag', action: 'do', reason: 'snapshot-тег, parent — замороженный SHA' });
  }
  for (const mirror of ['cloudflare', 'github']) {
    const seen = observed.mirrors?.[mirror] ?? null;
    if (seen && compareVersions(seen.version, ledger.candidate) > 0) {
      throw new Error(`Зеркало ${mirror} уже на ${seen.version}, новее кандидата ${ledger.candidate}.`);
    }
    if (seen?.version === ledger.candidate && seen?.buildId === ledger.frozenSha) {
      steps.push({ step: `deploy-${mirror}`, action: 'skip', reason: 'зеркало уже на кандидате и buildId' });
    } else {
      steps.push({ step: `deploy-${mirror}`, action: 'do', reason: 'тот же артефакт gate, без пересборки' });
    }
  }
  steps.push({ step: 'smoke', action: 'do', reason: 'манифесты зеркал равны, версия и buildId кандидата' });
  steps.push({ step: 'changelog-sync', action: 'do', reason: 'одна запись из тега в main служебным PR' });
  steps.push({ step: 'digest', action: 'do', reason: 'Telegram-дайджест после smoke' });
  return steps;
}

/**
 * Перепроверка непосредственно перед тегом: пока шёл gate, старая
 * система отката или другой релиз могли выпустить версию.
 * База обязана остаться последним релизом, production — на базе;
 * иначе кандидат устарел и нужен refreeze, а не тег поверх чужого
 * релиза. Существующий тег того же кандидата — resume, разрешён.
 */
export function verifyPublish(ledger, { latestBaseTag, productionVersion = null, tag = { exists: false } }) {
  if (tag.exists) {
    if (tag.parentSha !== ledger.frozenSha || tag.changelogVersion !== ledger.candidate) {
      throw new Error(`Тег v${ledger.candidate} уже существует на другом содержимом.`);
    }
    // Resume того же номера не должен откатывать уже уехавший вперёд
    // релиз: более новый тег или production новее кандидата — стоп.
    if (latestBaseTag && compareVersions(latestBaseTag.slice(1), ledger.candidate) > 0) {
      throw new Error(
        `Resume v${ledger.candidate} остановлен: последний релиз уже ${latestBaseTag}.`,
      );
    }
    if (productionVersion && compareVersions(productionVersion, ledger.candidate) > 0) {
      throw new Error(
        `Resume v${ledger.candidate} остановлен: production уже на ${productionVersion}.`,
      );
    }
    return { resume: true };
  }
  if (latestBaseTag !== ledger.baseTag) {
    throw new Error(
      `База ${ledger.baseTag} уже не последний релиз (${latestBaseTag}): нужен refreeze.`,
    );
  }
  // После rollback production на предыдущем теге, а база накопления —
  // откаченный плохой тег: номер не переиспользуется, исправление
  // новым номером поверх плохого (0N2-292).
  const afterRollback = ledger.rolledBackFrom === ledger.baseTag
    && productionVersion
    && compareVersions(productionVersion, ledger.baseVersion) < 0;
  if (productionVersion && productionVersion !== ledger.baseVersion && !afterRollback) {
    throw new Error(
      `Production уже на ${productionVersion}, а не на базе ${ledger.baseVersion}: нужен refreeze.`,
    );
  }
  return { resume: false };
}

/**
 * Учебная симуляция публикации целиком на фикстурах: тег, оба зеркала
 * одним артефактом, опциональный сбой второго зеркала с retry того же
 * релиза, smoke и done. Ничего не деплоит и тегов не создаёт.
 */
export function simulatePublish(ledger, { at, failMirrorOnce = null } = {}) {
  let current = ledger.state === 'frozen'
    ? transition(ledger, 'gate-start', { at }) : ledger;
  if (current.state === 'gating') {
    current = evaluateGate(current, {
      functional: 'pass', artifactSmoke: 'pass', betaSmoke: 'pass',
      requireLocalE2e: false,
    }, at);
  }
  current = transition(current, 'tag-start', { at });
  current = transition(current, 'tag-done', { at, tag: `v${current.candidate}` });
  current = transition(current, 'deploy-start', { at });
  for (const mirror of ['cloudflare', 'github']) {
    if (failMirrorOnce === mirror) {
      current = transition(current, 'mirror-fail', { at, mirror });
      current = transition(current, 'retry', { at, detail: `повтор ${mirror}` });
    }
    current = transition(current, 'mirror-done', { at, mirror });
  }
  current = transition(current, 'deploy-done', { at });
  return transition(current, 'smoke-pass', { at, detail: 'зеркала на одном buildId' });
}

/**
 * Snapshot-тег кандидата: дерево замороженного SHA плюс метаданные
 * релиза (changelog одной записью, версии package), parent тега —
 * ровно замороженный SHA, код релиза не меняется. Существующий тег
 * проверяется и не перезаписывается. push — только явным флагом.
 */
export function createCandidateTag(ledger, { repository, push = false, extraFiles = {} } = {}) {
  const tag = `v${ledger.candidate}`;
  const existing = (() => {
    try { return git('rev-parse', `refs/tags/${tag}`); } catch { return null; }
  })();
  if (existing) {
    const parentSha = tagSourceSha(tag);
    const changelog = git('show', `refs/tags/${tag}:changelog.md`);
    const version = /^## \[?(\d+\.\d+\.\d+)\b/m.exec(changelog)?.[1];
    if (parentSha !== ledger.frozenSha || version !== ledger.candidate) {
      throw new Error(`Тег ${tag} уже существует на другом содержимом, номер не переиспользуется.`);
    }
    const entry = changelog.split(/^## /m)[1];
    return { tag, commit: existing, created: false, entry: entry ? `## ${entry.trimEnd()}` : null };
  }
  const baseChangelog = git('show', `refs/tags/${changelogSourceTag(ledger)}:changelog.md`) + '\n';
  const { entry, files } = candidateFiles(
    ledger, repository, (file) => git('show', `${ledger.frozenSha}:${file}`), baseChangelog,
  );
  const commit = snapshot(tag, ledger.frozenSha, ledger.frozenAt, { ...files, ...extraFiles });
  if (push) {
    git('-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
      'push', 'origin', `${commit}:refs/tags/${tag}`);
  }
  return { tag, commit, created: true, entry };
}


// --- Changelog одной записью и Telegram-дайджест (0N2-279) ---

const serviceInPublic = /\bLinear\b|\b0N2-\d+\b|Никит(?:а|ы|е|у|ой|ою)?(?![\p{L}])/iu;

/**
 * Аудит публичной записи релиза: ровно одна запись кандидата, она
 * первая в истории, служебных фраз и номеров задач нет. Changelog —
 * источник правды, дайджест его только пересказывает.
 */
export function auditChangelog(changelog, candidate) {
  const failures = [];
  const headings = [...changelog.matchAll(/^## \[?(\d+\.\d+\.\d+)\b/gm)].map((m) => m[1]);
  if (headings[0] !== candidate) failures.push(`первая запись ${headings[0]}, ожидалась ${candidate}`);
  if (headings.filter((v) => v === candidate).length !== 1) {
    failures.push(`записей ${candidate} не одна`);
  }
  const entry = changelog.split(/^## /m)[1] ?? '';
  if (serviceInPublic.test(entry)) failures.push('в записи служебный текст');
  if (!/^\* /m.test(entry)) failures.push('в записи нет пунктов изменений');
  return { ok: failures.length === 0, failures };
}

/**
 * Telegram-дайджест релиза из записи changelog: версия, пункты
 * изменений без ссылок на PR, оба зеркала и код сборки. Дайджест
 * отправляется только после production smoke (состояние done),
 * раньше релиз участникам не анонсируется.
 */
export function renderDigest(ledger, entry) {
  if (ledger.state !== 'done') {
    throw new Error(`Дайджест только после production smoke, состояние ${ledger.state}.`);
  }
  const items = entry.split('\n')
    .filter((line) => line.startsWith('* '))
    .map((line) => line.slice(2)
      .replace(/\s*\(\[#\d+\]\([^)]*\)\)\s*$/, '')
      .replace(/\s*\(\[`[0-9a-f]+`\]\([^)]*\)\)\s*$/, '')
      .trim())
    .filter(Boolean);
  if (!items.length) throw new Error('В записи релиза нет пунктов для дайджеста.');
  if (items.some((item) => serviceInPublic.test(item))) {
    throw new Error('В дайджест попал служебный текст.');
  }
  return [
    `✨ Релиз AnHub ${ledger.candidate}`,
    '',
    'Уже доступно в основной версии:',
    ...items.map((item) => `• ${item}`),
    '',
    'Открыть: https://0n26.pages.dev · https://0n26.github.io',
    `Changelog: https://0n26.pages.dev/changelog · сборка ${ledger.frozenSha.slice(0, 7)}`,
  ].join('\n');
}


if (import.meta.main) {
  const [mode, ...args] = process.argv.slice(2);
  const option = (name, fallback = null) => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : args[index + 1];
  };
  if (mode === 'freeze') {
    const frozenSha = option('--sha', git('rev-parse', 'HEAD'));
    const frozen = freezeFromGit({
      frozenSha,
      baseTag: option('--base-tag'),
      now: option('--now', new Date().toISOString()),
      stageReady: args.includes('--stage-ready'),
    });
    console.log(JSON.stringify(args.includes('--ledger') ? createLedger(frozen) : frozen, null, 2));
  } else if (mode === 'materialize') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    const baseChangelog = git('show', `refs/tags/${changelogSourceTag(ledger)}:changelog.md`) + '\n';
    const { entry, files } = candidateFiles(
      ledger, process.env.GITHUB_REPOSITORY ?? '0n26/0n26.github.io',
      (file) => readFileSync(file, 'utf8'), baseChangelog,
    );
    for (const [file, content] of Object.entries(files)) writeFileSync(file, content);
    console.log(entry);
  } else if (mode === 'smoke-artifact') {
    const result = smokeArtifact(option('--dir', 'dist'), {
      version: option('--version'), buildId: option('--build-id'),
    });
    console.log(result.ok ? 'artifact smoke ok' : `artifact smoke FAIL: ${result.failures.join('; ')}`);
    process.exit(result.ok ? 0 : 1);
  } else if (mode === 'gate') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    const at = option('--at', new Date().toISOString());
    const gating = ledger.state === 'frozen'
      ? transition(ledger, 'gate-start', { at }) : ledger;
    const scenarios = (option('--e2e-scenarios', '') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const result = evaluateGate(gating, {
      functional: option('--functional'),
      artifactSmoke: option('--artifact-smoke'),
      betaSmoke: option('--beta-smoke'),
      requireLocalE2e: args.includes('--require-e2e'),
      localE2e: {
        result: option('--e2e-result', 'pass'),
        buildId: option('--e2e-build-id'),
        version: ledger.candidate,
        scenarios,
      },
    }, at);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.state === 'ready-for-release' ? 0 : 2);
  } else if (mode === 'verify-publish') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    const tagName = `v${ledger.candidate}`;
    let tag = { exists: false };
    try {
      git('rev-parse', `refs/tags/${tagName}`);
      tag = {
        exists: true,
        parentSha: tagSourceSha(tagName),
        changelogVersion: /^## \[?(\d+\.\d+\.\d+)\b/m
          .exec(git('show', `refs/tags/${tagName}:changelog.md`))?.[1],
      };
    } catch { /* тега нет — обычный путь */ }
    const result = verifyPublish(ledger, {
      latestBaseTag: latestBase(git('rev-parse', 'HEAD')).tag,
      productionVersion: option('--production-version'),
      tag,
    });
    console.log(JSON.stringify(result));
  } else if (mode === 'publish-plan') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    const observed = JSON.parse(readFileSync(option('--observed'), 'utf8'));
    console.log(JSON.stringify(planPublish(ledger, observed), null, 2));
  } else if (mode === 'simulate') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    const done = simulatePublish(ledger, {
      at: option('--at', new Date().toISOString()),
      failMirrorOnce: option('--fail-mirror'),
    });
    console.log(args.includes('--render')
      ? renderTrainLedger(done, option('--at', new Date().toISOString()))
      : JSON.stringify(done, null, 2));
  } else if (mode === 'tag') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    if (ledger.state !== 'ready-for-release' && ledger.state !== 'tagging') {
      throw new Error(`Тег из состояния ${ledger.state} запрещён: нужен ready-for-release.`);
    }
    const result = createCandidateTag(ledger, {
      repository: process.env.GITHUB_REPOSITORY ?? '0n26/0n26.github.io',
      push: args.includes('--push'),
    });
    if (option('--notes-file') && result.entry) writeFileSync(option('--notes-file'), `${result.entry}\n`);
    console.log(JSON.stringify({ tag: result.tag, commit: result.commit, created: result.created }));
  } else if (mode === 'digest') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    const done = ledger.state === 'done' ? ledger
      : simulatePublish(ledger, { at: option('--at', new Date().toISOString()) });
    const entry = readFileSync(option('--entry-file'), 'utf8');
    console.log(renderDigest(done, entry));
  } else if (mode === 'audit-changelog') {
    const result = auditChangelog(
      readFileSync(option('--file', 'changelog.md'), 'utf8'), option('--version'),
    );
    console.log(result.ok ? 'changelog audit ok' : `changelog audit FAIL: ${result.failures.join('; ')}`);
    process.exit(result.ok ? 0 : 1);
  } else if (mode === 'render') {
    const { readFileSync } = await import('node:fs');
    const ledger = JSON.parse(readFileSync(option('--file'), 'utf8'));
    console.log(renderTrainLedger(ledger, option('--now', new Date().toISOString())));
  } else {
    throw new Error('Укажите freeze|materialize|smoke-artifact|gate|render (см. заголовок модуля).');
  }
}
