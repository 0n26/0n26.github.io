// Release train (ADR 0025, этап 3): заморозка кандидата, машина
// состояний, финальный gate, продвижение артефакта и дайджест.
// Механизм не включён сам по себе: workflow запускается вручную,
// dry-run по умолчанию, switch-over — отдельный этап 6. Старая система
// выпуска в scripts/release.mjs действует до switch-over и здесь не
// меняется, кроме переиспользования её чистых функций записи релиза.

import { execFileSync } from 'node:child_process';
import { decideAccumulation } from './release-accumulation.mjs';
import { collectChanges, latestBase } from './release-shadow.mjs';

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
    console.log(JSON.stringify(frozen, null, 2));
  } else {
    throw new Error('Укажите freeze [--sha SHA] [--base-tag vX.Y.Z] [--stage-ready] [--now ISO].');
  }
}
