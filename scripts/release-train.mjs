// Release train (ADR 0025, этап 3): заморозка кандидата, машина
// состояний, финальный gate, продвижение артефакта и дайджест.
// Механизм не включён сам по себе: workflow запускается вручную,
// dry-run по умолчанию, switch-over — отдельный этап 6. Старая система
// выпуска в scripts/release.mjs действует до switch-over и здесь не
// меняется, кроме переиспользования её чистых функций записи релиза.

import { execFileSync } from 'node:child_process';
import { decideAccumulation } from './release-accumulation.mjs';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectChanges, latestBase } from './release-shadow.mjs';
import { releaseEntry } from './release.mjs';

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
export function freezeAccumulation({ baseTag, frozenSha, changes, now, stageReady = false }) {
  assertSha(frozenSha, 'frozen SHA');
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
  return {
    state: 'frozen',
    baseTag,
    baseVersion: decision.baseVersion,
    candidate: decision.candidate,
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
    idempotencyKey: `${baseTag}..${frozenSha}->v${decision.candidate}`,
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

/**
 * Заморозка по git-истории: база — последний релизный тег-предок
 * frozenSha (или явный baseTag для dry-run replay истории), набор —
 * коммиты базы..frozenSha. Frozen SHA обязан быть предком или равен
 * HEAD проверяемого дерева, иначе набор не соответствует коду.
 */
export function freezeFromGit({ frozenSha, baseTag = null, now, stageReady = false }) {
  assertSha(frozenSha, 'frozen SHA');
  const resolved = git('rev-parse', `${frozenSha}^{commit}`);
  if (resolved !== frozenSha) throw new Error(`Frozen SHA не коммит: ${frozenSha}`);
  const base = baseTag
    ? { tag: baseTag, source: tagSourceSha(baseTag) }
    : latestBase(frozenSha);
  git('merge-base', '--is-ancestor', base.source, frozenSha);
  const changes = collectChanges(base.source, frozenSha);
  return freezeAccumulation({ baseTag: base.tag, frozenSha, changes, now, stageReady });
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
    previousCandidate: null,
    history: [{ state: 'frozen', event: 'freeze', at, detail: frozen.trigger }],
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
    return moved(createLedger(refrozen, at), 'frozen', event, at,
      refrozen.candidate === ledger.candidate ? 'тот же кандидат' : `кандидат пересчитан ${ledger.candidate} -> ${refrozen.candidate}`,
      {
        previousCandidate: refrozen.candidate === ledger.candidate ? ledger.previousCandidate : ledger.candidate,
        history: [...ledger.history, { state: 'frozen', event, at, detail: refrozen.frozenSha }],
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
    if (index.includes('-beta.')) failures.push('index.html несёт beta-подпись');
  }
  return { ok: failures.length === 0, failures };
}

/**
 * Файлы кандидата для сборки артефакта и snapshot тега: changelog с
 * одной записью на замороженный набор поверх истории базового тега и
 * версии package/lock. Запись собирает существующий releaseEntry:
 * только секция «Изменения», none не публикуется, служебное вырезано.
 */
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
  const entry = releaseEntry(repository, ledger.baseVersion, ledger.candidate, ledger.frozenAt, changes);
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
    const baseChangelog = git('show', `refs/tags/${ledger.baseTag}:changelog.md`) + '\n';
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
  } else if (mode === 'render') {
    const { readFileSync } = await import('node:fs');
    const ledger = JSON.parse(readFileSync(option('--file'), 'utf8'));
    console.log(renderTrainLedger(ledger, option('--now', new Date().toISOString())));
  } else {
    throw new Error('Укажите freeze|materialize|smoke-artifact|gate|render (см. заголовок модуля).');
  }
}
