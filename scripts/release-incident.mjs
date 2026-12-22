// Инцидентные пути релизов (ADR 0025, этап 4): hotfix от production-
// тега и rollback на предыдущий тег. Механизм ручной и dry-run по
// умолчанию, как релизный поезд этапа 3: switch-over — этап 6, старая
// система выпуска действует до него. Hotfix-ledger имеет ту же форму,
// что ledger поезда, поэтому gate, тег, зеркала, changelog и дайджест
// переиспользуются, а не дублируются второй машиной состояний.

import { execFileSync } from 'node:child_process';
import { candidateVersion, recalculateCandidate } from './release-accumulation.mjs';
import { collectChanges } from './release-shadow.mjs';
import {
  assertSha, candidateFiles, compareVersions, createCandidateTag, createLedger,
  renderDigest, renderTrainLedger, simulatePublish, tagSourceSha,
} from './release-train.mjs';
import { readFileSync, writeFileSync } from 'node:fs';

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

const backportTrailer = /^Hotfix-Backport:[ \t]*(v\d+\.\d+\.\d+)[ \t]*$/m;

/** Трейлер backport в теле squash-коммита main: `Hotfix-Backport: vX.Y.Z`. */
export function parseBackportTrailer(body) {
  return backportTrailer.exec(body ?? '')?.[1] ?? null;
}

/**
 * Ожидающие backport: hotfix-версии, чей трейлер ещё не появился в
 * main. Обычный релиз до backport заблокирован (0N2-291), иначе
 * накопленный набор уехал бы в production без срочного исправления и
 * откатил бы его молча.
 */
export function pendingBackports({ hotfixVersions, mainBodies }) {
  const done = new Set(mainBodies.map((body) => parseBackportTrailer(body)).filter(Boolean));
  return hotfixVersions
    .map((version) => (version.startsWith('v') ? version : `v${version}`))
    .filter((tag) => tagPattern.test(tag) && !done.has(tag))
    .sort((a, b) => compareVersions(a.slice(1), b.slice(1)));
}

export function assertOrdinaryReleaseAllowed(pending) {
  if (pending?.length) {
    throw new Error(
      `Обычный релиз заблокирован: нет backport в main для ${pending.join(', ')}. ` +
      'Сначала backport PR с трейлером Hotfix-Backport, затем релиз.',
    );
  }
  return true;
}

/**
 * Ожидающие backport по git: релизный тег, чей исходный коммит не
 * предок main, — hotfix-ветка (обычный релиз всегда из main), пока в
 * main нет его трейлера. Маркер release-incident.json в дереве тега,
 * если есть, подтверждает вид операции в аудите.
 */
export function pendingBackportsFromGit(mainRef = 'origin/main') {
  const tags = git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*').split('\n').filter(Boolean);
  const hotfixVersions = tags.filter((tag) => !isAncestor(tagSourceSha(tag), mainRef));
  const bodies = git('log', '--format=%B%x00', mainRef).split('\0');
  return pendingBackports({ hotfixVersions, mainBodies: bodies });
}


/**
 * План rollback (0N2-292): production одной операцией возвращается на
 * предыдущий тег, оба зеркала одним артефактом тега. Плохой номер не
 * переиспользуется и остаётся резервом: исправление выходит новым
 * patch поверх плохого номера, а не тем же номером ещё раз. Откат
 * дальше предыдущего тега этой операцией запрещён — это уже отдельное
 * решение с потерей промежуточных релизов.
 */
export function planRollback({
  productionVersion, previousVersion, targetTag, targetSha, now, reason,
}) {
  assertVersion(productionVersion, 'production версия');
  assertVersion(previousVersion, 'предыдущая версия');
  if (!tagPattern.test(targetTag ?? '')) throw new Error(`Некорректный тег отката: ${targetTag}`);
  assertSha(targetSha, 'SHA тега отката');
  if (!reason?.trim()) throw new Error('Rollback требует причину.');
  const targetVersion = targetTag.slice(1);
  if (targetVersion !== previousVersion) {
    throw new Error(
      `Rollback только на предыдущий тег v${previousVersion}, а не на ${targetTag}.`,
    );
  }
  if (compareVersions(targetVersion, productionVersion) >= 0) {
    throw new Error(`Тег отката ${targetTag} не старше production ${productionVersion}.`);
  }
  return {
    kind: 'rollback',
    state: 'planned',
    fromVersion: productionVersion,
    candidate: targetVersion,
    targetTag,
    targetSha,
    frozenSha: targetSha,
    frozenAt: now,
    reason: reason.trim(),
    reservedVersions: [productionVersion],
    mirrors: { cloudflare: 'pending', github: 'pending' },
    attempts: 0,
    history: [{ state: 'planned', event: 'plan', at: now, detail: reason.trim() }],
    idempotencyKey: `rollback:${productionVersion}->${targetVersion}@${targetSha}`,
  };
}

/** Следующий номер после отката: плохой номер занят навсегда. */
export function nextCandidateAfterRollback({ badVersion, maxImpact }) {
  assertVersion(badVersion, 'плохая версия');
  const candidate = candidateVersion(badVersion, maxImpact);
  return {
    candidate,
    reservedVersions: [badVersion],
    explanation: `номер ${badVersion} откачен и не переиспользуется, исправление — ${candidate}`,
  };
}

/** План зеркал отката по наблюдаемому состоянию: готовое пропускается. */
export function planRollbackPublish(ledger, observed) {
  if (ledger.kind !== 'rollback') throw new Error('План отката только для rollback-ledger.');
  const steps = [];
  for (const mirror of ['cloudflare', 'github']) {
    const seen = observed.mirrors?.[mirror] ?? null;
    if (seen && compareVersions(seen.version, ledger.fromVersion) > 0) {
      throw new Error(`Зеркало ${mirror} уже на ${seen.version}, новее откатываемой ${ledger.fromVersion}.`);
    }
    steps.push(seen?.version === ledger.candidate && seen?.buildId === ledger.targetSha
      ? { step: `deploy-${mirror}`, action: 'skip', reason: 'зеркало уже на предыдущем теге' }
      : { step: `deploy-${mirror}`, action: 'do', reason: 'артефакт предыдущего тега на зеркало' });
  }
  steps.push({ step: 'smoke', action: 'do', reason: 'манифесты зеркал равны предыдущему тегу' });
  steps.push({ step: 'digest', action: 'do', reason: 'Telegram-дайджест отката после smoke' });
  return steps;
}

/** Учебная симуляция отката со сбоем зеркала и retry того же отката. */
export function simulateRollback(ledger, { at, failMirrorOnce = null } = {}) {
  let current = {
    ...ledger, state: 'deploying',
    history: [...ledger.history, { state: 'deploying', event: 'deploy-start', at, detail: null }],
  };
  for (const mirror of ['cloudflare', 'github']) {
    if (failMirrorOnce === mirror) {
      current = {
        ...current,
        mirrors: { ...current.mirrors, [mirror]: 'failed' },
        attempts: current.attempts + 1,
        history: [...current.history,
          { state: 'deploying', event: 'mirror-fail', at, detail: mirror },
          { state: 'deploying', event: 'retry', at, detail: mirror }],
      };
    }
    current = {
      ...current,
      mirrors: { ...current.mirrors, [mirror]: 'done' },
      history: [...current.history, { state: 'deploying', event: 'mirror-done', at, detail: mirror }],
    };
  }
  return {
    ...current, state: 'done',
    history: [...current.history,
      { state: 'smoke', event: 'deploy-done', at, detail: null },
      { state: 'done', event: 'smoke-pass', at, detail: 'оба зеркала на предыдущем теге' }],
  };
}

/** Дайджест отката только после smoke обоих зеркал. */
export function renderRollbackDigest(ledger) {
  if (ledger.kind !== 'rollback' || ledger.state !== 'done') {
    throw new Error('Дайджест отката только после smoke обоих зеркал.');
  }
  return [
    `↩️ AnHub временно возвращён на версию ${ledger.candidate}`,
    '',
    `Версия ${ledger.fromVersion} отозвана, исправление выйдет новым номером.`,
    'Открыть: https://0n26.pages.dev · https://0n26.github.io',
    `Changelog: https://0n26.pages.dev/changelog · сборка ${ledger.targetSha.slice(0, 7)}`,
  ].join('\n');
}

// --- Единая очередь релиза, hotfix и rollback (0N2-293) ---

const operationPriority = { rollback: 0, hotfix: 1, release: 2 };

/**
 * Монотонность операции относительно текущего production: релиз и
 * hotfix только вперёд, rollback только явный назад от текущей
 * версии. Устаревшая операция из очереди production молча не
 * откатывает — ей нужен refreeze/новый план, а не деплой как есть.
 */
export function assertOperationMonotonic(operation, productionVersion) {
  assertVersion(productionVersion, 'production версия');
  if (operation.kind === 'rollback') {
    if (operation.fromVersion !== productionVersion) {
      throw new Error(
        `Rollback устарел: production уже ${productionVersion}, а не ${operation.fromVersion}.`,
      );
    }
    if (compareVersions(operation.candidate, productionVersion) >= 0) {
      throw new Error('Rollback не ведёт на более старую версию.');
    }
    return operation;
  }
  if (compareVersions(operation.candidate, productionVersion) <= 0) {
    throw new Error(
      `${operation.kind} ${operation.candidate} не новее production ${productionVersion}: нужен refreeze.`,
    );
  }
  if (operation.kind === 'hotfix' && operation.baseVersion !== productionVersion) {
    throw new Error(
      `Hotfix устарел: база ${operation.baseVersion}, production уже ${productionVersion}.`,
    );
  }
  return operation;
}

/**
 * Единая очередь: активная операция не вытесняется, ожидающие идут
 * rollback -> hotfix -> обычный релиз, внутри вида по порядку
 * постановки. Дубликат по idempotencyKey второй операцией не
 * становится. В Actions та же очередь — concurrency-группа
 * release-train у обоих workflow без отмены.
 */
export function enqueueOperation(queue, operation) {
  if (!(operation.kind in operationPriority)) {
    throw new Error(`Неизвестный вид операции: ${operation.kind}`);
  }
  const known = [queue.active, ...queue.waiting].filter(Boolean);
  if (known.some((item) => item.idempotencyKey === operation.idempotencyKey)) {
    return { queue, duplicate: true };
  }
  if (!queue.active) {
    return { queue: { active: operation, waiting: queue.waiting }, duplicate: false };
  }
  const waiting = [...queue.waiting, operation]
    .map((item, index) => ({ item, index }))
    .sort((a, b) => operationPriority[a.item.kind] - operationPriority[b.item.kind]
      || a.index - b.index)
    .map(({ item }) => item);
  return { queue: { active: queue.active, waiting }, duplicate: false };
}

/**
 * Завершение активной операции: production становится её кандидатом,
 * следующая операция проверяется на монотонность уже от новой
 * версии. Устаревшая следующая не запускается молча, а возвращается
 * как blocked с причиной для refreeze.
 */
export function completeOperation(queue, productionVersion) {
  if (!queue.active) throw new Error('Очередь пуста: завершать нечего.');
  if (queue.active.state !== 'done') {
    throw new Error(`Активная операция в состоянии ${queue.active.state}, а не done.`);
  }
  assertOperationMonotonic(queue.active, productionVersion);
  const nextProduction = queue.active.candidate;
  const [next = null, ...waiting] = queue.waiting;
  let blocked = null;
  if (next) {
    try {
      assertOperationMonotonic(next, nextProduction);
    } catch (error) {
      blocked = { operation: next, reason: error.message };
    }
  }
  // Заблокированная операция остаётся активной в held: новая операция
  // не должна прыгать через неё в пустое активное место очереди.
  return {
    queue: blocked
      ? { active: { ...next, state: 'held', holdReason: blocked.reason }, waiting }
      : { active: next, waiting },
    productionVersion: nextProduction,
    blocked,
  };
}

/** Маркер инцидента в дереве hotfix-тега для аудита и backport-скана. */
export function incidentMarker(ledger) {
  return {
    'release-incident.json': `${JSON.stringify({
      kind: ledger.kind,
      baseTag: ledger.baseTag ?? null,
      candidate: ledger.candidate,
      frozenSha: ledger.frozenSha,
      reason: ledger.reason ?? null,
      backportTrailer: ledger.backport?.trailer ?? null,
    }, null, 2)}\n`,
  };
}

/** Файлы hotfix-кандидата: changelog одной записью плюс маркер. */
export function hotfixFiles(ledger, repository, read, baseChangelog) {
  const { entry, files } = candidateFiles(ledger, repository, read, baseChangelog);
  return { entry, files: { ...files, ...incidentMarker(ledger) } };
}

export function createHotfixTag(ledger, { repository, push = false } = {}) {
  return createCandidateTag(ledger, {
    repository, push, extraFiles: incidentMarker(ledger),
  });
}



if (import.meta.main) {
  const [mode, ...args] = process.argv.slice(2);
  const option = (name, fallback = null) => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : args[index + 1];
  };
  const now = option('--at', new Date().toISOString());
  if (mode === 'check-backport') {
    const pending = pendingBackportsFromGit(option('--ref', 'origin/main'));
    if (pending.length) {
      console.error(`backport pending: ${pending.join(', ')} — обычный релиз заблокирован`);
      process.exit(2);
    }
    console.log('backport pending: нет, обычный релиз не заблокирован');
  } else if (mode === 'plan-hotfix') {
    const productionTag = option('--production-tag');
    const fixSha = option('--fix-sha');
    const reason = option('--reason');
    // Учебный dry-run: набор синтетический и явно помечен, реальный
    // план проверяет ветку от тега и утечку накопления по git.
    const plan = args.includes('--training')
      ? {
        ...planHotfix({
          productionTag, fixSha, now, reason,
          changes: [{
            sha: fixSha, number: null, title: 'fix(site): учебное срочное исправление',
            impact: 'patch', mergedAt: now,
          }],
        }),
        training: true,
      }
      : hotfixFromGit({ productionTag, fixSha, now, reason });
    console.log(JSON.stringify(createLedger(plan), null, 2));
  } else if (mode === 'plan-rollback') {
    const targetTag = option('--target-tag');
    const plan = planRollback({
      productionVersion: option('--production-version'),
      previousVersion: option('--previous-version'),
      targetTag,
      targetSha: tagSourceSha(targetTag),
      now,
      reason: option('--reason'),
    });
    console.log(JSON.stringify(plan, null, 2));
  } else if (mode === 'materialize') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    if (ledger.kind !== 'hotfix') throw new Error('Materialize только для hotfix-ledger.');
    const baseChangelog = git('show', `refs/tags/${ledger.baseTag}:changelog.md`) + '\n';
    const { entry, files } = hotfixFiles(
      ledger, process.env.GITHUB_REPOSITORY ?? '0n26/0n26.github.io',
      (file) => readFileSync(file, 'utf8'), baseChangelog,
    );
    for (const [file, content] of Object.entries(files)) writeFileSync(file, content);
    console.log(entry);
  } else if (mode === 'tag') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    if (ledger.kind !== 'hotfix' || !['ready-for-release', 'tagging'].includes(ledger.state)) {
      throw new Error(`Тег hotfix из состояния ${ledger.state} запрещён: нужен ready-for-release.`);
    }
    const result = createHotfixTag(ledger, {
      repository: process.env.GITHUB_REPOSITORY ?? '0n26/0n26.github.io',
      push: args.includes('--push'),
    });
    if (option('--notes-file') && result.entry) {
      writeFileSync(option('--notes-file'), `${result.entry}\n`);
    }
    console.log(JSON.stringify({ tag: result.tag, commit: result.commit, created: result.created }));
  } else if (mode === 'simulate') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    const done = ledger.kind === 'rollback'
      ? simulateRollback(ledger, { at: now, failMirrorOnce: option('--fail-mirror') })
      : simulatePublish(ledger, { at: now, failMirrorOnce: option('--fail-mirror') });
    console.log(args.includes('--render') && ledger.kind !== 'rollback'
      ? renderTrainLedger(done, now)
      : JSON.stringify(done, null, 2));
  } else if (mode === 'digest') {
    const ledger = JSON.parse(readFileSync(option('--ledger'), 'utf8'));
    if (ledger.kind === 'rollback') {
      const done = ledger.state === 'done' ? ledger : simulateRollback(ledger, { at: now });
      console.log(renderRollbackDigest(done));
    } else {
      const done = ledger.state === 'done' ? ledger : simulatePublish(ledger, { at: now });
      console.log(renderDigest(done, readFileSync(option('--entry-file'), 'utf8')));
    }
  } else if (mode === 'training') {
    // Учебный прогон целиком без тега и деплоя: hotfix, резерв и
    // пересчёт кандидата, блокировка backport, откат и очередь.
    const productionTag = option('--production-tag');
    const fixSha = option('--fix-sha', git('rev-parse', 'HEAD'));
    const baseVersion = productionTag.slice(1);
    const hotfix = createLedger({
      ...planHotfix({
        productionTag, fixSha, now, reason: 'учебный инцидент dry-run',
        changes: [{
          sha: fixSha, number: null, title: 'fix(site): учебное срочное исправление',
          impact: 'patch', mergedAt: now,
        }],
      }),
      training: true,
    });
    const recalculated = recalculateCandidate({
      baseVersion, maxImpact: 'patch', reservedVersions: [hotfix.candidate],
    });
    const pending = pendingBackports({ hotfixVersions: [hotfix.candidate], mainBodies: [] });
    let blocked = '';
    try { assertOrdinaryReleaseAllowed(pending); } catch (error) { blocked = error.message; }
    const unblocked = pendingBackports({
      hotfixVersions: [hotfix.candidate],
      mainBodies: [`backport\n\nHotfix-Backport: v${hotfix.candidate}`],
    });
    const hotfixDone = simulatePublish(hotfix, { at: now, failMirrorOnce: 'github' });
    const rollback = simulateRollback(planRollback({
      productionVersion: hotfix.candidate,
      previousVersion: baseVersion,
      targetTag: productionTag,
      targetSha: tagSourceSha(productionTag),
      now,
      reason: 'учебный откат dry-run',
    }), { at: now, failMirrorOnce: 'github' });
    const ordinary = {
      kind: 'release', candidate: recalculated.candidate,
      baseVersion, state: 'frozen', idempotencyKey: 'training-release',
    };
    let queue = enqueueOperation({ active: null, waiting: [] }, ordinary).queue;
    queue = enqueueOperation(queue, { ...hotfix, state: 'frozen' }).queue;
    queue = enqueueOperation(queue, { ...rollback, state: 'planned' }).queue;
    console.log([
      '## Учебный прогон hotfix/rollback (dry-run, тег и зеркала не трогались)',
      '',
      `- Hotfix: ${productionTag} -> v${hotfix.candidate} без накопления, ветка ${hotfix.branch}, симуляция ${hotfixDone.state}, зеркала ${hotfixDone.mirrors.cloudflare}/${hotfixDone.mirrors.github}`,
      `- Резерв: ${recalculated.explanation}`,
      `- Backport: pending ${pending.join(', ')}; обычный релиз заблокирован (${blocked}); после трейлера pending ${unblocked.length}`,
      `- Rollback: ${rollback.fromVersion} -> ${rollback.candidate}, симуляция ${rollback.state}, плохой номер ${rollback.fromVersion} не переиспользуется, исправление ${nextCandidateAfterRollback({ badVersion: rollback.fromVersion, maxImpact: 'patch' }).candidate}`,
      `- Очередь: активна ${queue.active.kind} ${queue.active.candidate}, ждут ${queue.waiting.map((item) => `${item.kind} ${item.candidate}`).join(', ')} (активная не вытесняется)`,
      '',
      renderRollbackDigest(rollback),
    ].join('\n'));
  } else {
    throw new Error('Укажите check-backport|plan-hotfix|plan-rollback|materialize|tag|simulate|digest|training.');
  }
}
