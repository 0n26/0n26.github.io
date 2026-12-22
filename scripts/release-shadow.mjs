// Release ledger и shadow-лог (ADR 0025, этап 1): считает накопление с
// последнего production-тега и показывает решение «выпустил бы / не
// выпустил бы». Ничего не деплоит, тегов не создаёт, номер не сжигает:
// только чтение git-истории и вывод в лог/summary workflow.

import { execFileSync } from 'node:child_process';
import { decideAccumulation, recalculateCandidate } from './release-accumulation.mjs';
import { parseImpactTrailer, resolveImpact } from './release-impact.mjs';

const syncTitle = 'docs(changelog): синхронизировать историю релизов';

/** Изменение накопления из squash-коммита; служебная синхронизация — null. */
export function changeFromCommit({ sha, subject, body = '', date }) {
  const pr = /^(.*) \(#([1-9]\d*)\)$/.exec(subject);
  const title = pr?.[1] ?? subject;
  if (title === syncTitle) return null;
  const trailer = parseImpactTrailer(body);
  // Backport hotfix уже выпущен своим patch: в порог накопления и
  // changelog следующего релиза он не входит второй раз (0N2-291).
  const backport = /^Hotfix-Backport:[ \t]*(v\d+\.\d+\.\d+)[ \t]*$/m.exec(body)?.[1];
  const resolved = backport
    ? { impact: 'none', overrideReason: `backport ${backport} уже выпущен hotfix` }
    : trailer ?? resolveImpact(title, body);
  return {
    sha,
    number: pr ? Number(pr[2]) : null,
    title,
    impact: resolved.impact,
    impactSource: backport ? 'backport' : trailer ? 'trailer' : 'pr',
    overrideReason: resolved.overrideReason ?? null,
    mergedAt: date,
  };
}

/** Ledger: решение плюс аудит каждого изменения, включая none-набор. */
export function buildLedger({ baseTag, headSha, changes, now, stageReady = false, reservedVersions = [] }) {
  const decision = decideAccumulation({
    baseVersion: baseTag.replace(/^v/, ''),
    changes,
    now,
    stageReady,
  });
  // Shadow-кандидат тоже не обещает номер hotfix/отката (ревью 0N2-294).
  const recalculated = recalculateCandidate({
    baseVersion: decision.baseVersion,
    maxImpact: decision.maxImpact,
    reservedVersions,
  });
  return {
    shadow: true, baseTag, headSha, evaluatedAt: now, ...decision,
    candidate: recalculated.candidate,
    previousCandidate: recalculated.previousCandidate,
    reservedVersions: recalculated.reserved,
    candidateExplanation: recalculated.explanation,
  };
}

const triggerText = {
  stage: 'готовый этап',
  count: '5 пользовательских PR',
  age: '7 дней с первого изменения',
};

export function renderLedger(ledger) {
  const lines = [
    '## Release shadow (ничего не выпускает)',
    '',
    `- База: ${ledger.baseTag}, head: \`${ledger.headSha.slice(0, 7)}\`, оценка: ${ledger.evaluatedAt}`,
    `- Кандидат: ${ledger.candidate ?? 'нет (нет пользовательских изменений)'}, максимальный impact: ${ledger.maxImpact}`,
    `- Пользовательских PR: ${ledger.userCount}, none: ${ledger.noneCount}, возраст удержания: ${ledger.ageDays} дн.`,
    ledger.wouldRelease
      ? `- Решение: выпустил бы релиз (триггер: ${triggerText[ledger.trigger]})`
      : `- Решение: не выпустил бы (${ledger.holdReason})`,
    '',
    '| PR | Impact | Источник | Дата | Заголовок |',
    '|---|---|---|---|---|',
  ];
  for (const change of ledger.changes) {
    const title = change.title.replaceAll('|', '\\|');
    const override = change.overrideReason ? ` (override: ${change.overrideReason})` : '';
    lines.push(
      `| ${change.number ? `#${change.number}` : '—'} | ${change.impact} | ${change.impactSource} | ${change.mergedAt.slice(0, 10)} | ${title}${override} |`,
    );
  }
  if (!ledger.changes.length) lines.push('| — | — | — | — | накопление пусто |');
  return `${lines.join('\n')}\n`;
}

/**
 * Прогон shadow по истории: для каждого прошлого релиза накопление от
 * предыдущего тега и решение на момент последнего изменения набора.
 * Кандидат сверяется с фактически выпущенным номером.
 */
export function replayHistory(releases) {
  return releases.map(({ tag, baseTag, changes }) => {
    const evaluatedAt = changes.at(-1)?.mergedAt ?? null;
    const decision = evaluatedAt
      ? decideAccumulation({ baseVersion: baseTag.replace(/^v/, ''), changes, now: evaluatedAt })
      : null;
    return {
      tag,
      baseTag,
      userCount: decision?.userCount ?? 0,
      noneCount: decision?.noneCount ?? 0,
      candidate: decision?.candidate ?? null,
      wouldRelease: decision?.wouldRelease ?? false,
      trigger: decision?.trigger ?? null,
      matchesActual: decision?.candidate === tag.replace(/^v/, ''),
    };
  });
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trimEnd();
}

/** Последний релизный тег, чей исходный коммит — предок head. */
export function latestBase(head) {
  const tags = git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*', '--sort=-v:refname')
    .split('\n').filter(Boolean);
  for (const tag of tags) {
    const subject = git('show', '-s', '--format=%s', `refs/tags/${tag}`);
    const source = subject === `Release snapshot: ${tag}` ? `refs/tags/${tag}^` : `refs/tags/${tag}`;
    try {
      git('merge-base', '--is-ancestor', source, head);
    } catch {
      continue;
    }
    return { tag, source: git('rev-parse', source) };
  }
  throw new Error('Не найден релизный тег-предок для shadow-расчёта.');
}

export function collectChanges(baseSource, head) {
  const range = git('rev-list', '--first-parent', '--reverse', `${baseSource}..${head}`);
  if (!range) return [];
  return range.split('\n').map((sha) => {
    const [subject, date, ...lines] = git('show', '-s', '--format=%s%n%cI%n%b', sha).split('\n');
    return changeFromCommit({ sha, subject, body: lines.join('\n'), date });
  }).filter(Boolean);
}

function tagSource(tag) {
  const subject = git('show', '-s', '--format=%s', `refs/tags/${tag}`);
  const source = subject === `Release snapshot: ${tag}` ? `refs/tags/${tag}^` : `refs/tags/${tag}`;
  return git('rev-parse', source);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === 'history') {
    const limit = Number(args[args.indexOf('--limit') + 1]) || 20;
    const tags = git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*', '--sort=v:refname')
      .split('\n').filter(Boolean).slice(-(limit + 1));
    const releases = tags.slice(1).map((tag, index) => ({
      tag,
      baseTag: tags[index],
      changes: collectChanges(tagSource(tags[index]), tagSource(tag)),
    }));
    const rows = replayHistory(releases);
    for (const row of rows) {
      console.log(
        `${row.baseTag} -> ${row.tag}: пользовательских ${row.userCount}, none ${row.noneCount}, ` +
        `кандидат ${row.candidate ?? 'нет'}, выпустил бы: ${row.wouldRelease ? `да (${row.trigger})` : 'нет'}, ` +
        `номер совпал: ${row.matchesActual ? 'да' : 'НЕТ'}`,
      );
    }
    const mismatches = rows.filter((row) => !row.matchesActual).length;
    console.log(`Итого релизов: ${rows.length}, расхождений номера: ${mismatches}`);
    process.exit(mismatches ? 1 : 0);
  }
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : args[index + 1];
  };
  const head = option('--head', 'HEAD');
  const now = option('--now', new Date().toISOString());
  const { tag, source } = latestBase(head);
  const changes = collectChanges(source, head);
  // Shadow на живом PR: PR ещё не смержен, добавляем его как следующее
  // изменение набора, чтобы решение было видно до merge.
  if (process.env.SHADOW_PR_TITLE) {
    const resolved = resolveImpact(process.env.SHADOW_PR_TITLE, process.env.SHADOW_PR_BODY ?? '');
    changes.push({
      sha: git('rev-parse', head),
      number: Number(process.env.SHADOW_PR_NUMBER) || null,
      title: process.env.SHADOW_PR_TITLE,
      impact: resolved.impact,
      impactSource: 'pr-open',
      overrideReason: resolved.overrideReason,
      mergedAt: now,
    });
  }
  const ledger = buildLedger({
    baseTag: tag,
    headSha: git('rev-parse', head),
    changes,
    now,
    stageReady: args.includes('--stage-ready'),
    reservedVersions: git('tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*')
      .split('\n').filter(Boolean).map((name) => name.slice(1)),
  });
  console.log(option('--format', 'md') === 'json' ? JSON.stringify(ledger, null, 2) : renderLedger(ledger));
}
