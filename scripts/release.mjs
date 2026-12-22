import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseImpactTrailer } from './release-impact.mjs';

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const releaseHeading = /^## \[?(\d+\.\d+\.\d+)\b/m;
const breakingChange = /^BREAKING[ -]CHANGE:[ \t]+(\S[^\r\n]*)/m;
const sections = new Map([
  ['feat', 'Возможности'], ['fix', 'Исправления'], ['perf', 'Производительность'],
  ['revert', 'Отменённые изменения'], ['deps', 'Зависимости'],
]);

/** Impact изменения: trailer squash-коммита, иначе тип заголовка. */
export function impactOf(title, body = '') {
  // Backport hotfix не дублируется в changelog следующего релиза.
  if (/^Hotfix-Backport:[ \t]*v\d+\.\d+\.\d+[ \t]*$/m.test(body)) return 'none';
  const trailer = parseImpactTrailer(body);
  if (trailer) return trailer.impact;
  const change = /^(feat|fix|perf|docs|style|refactor|test|build|ci|chore|revert|deps)(?:\([A-Za-z0-9._/-]+\))?(!)?: [^\s].*$/.exec(title);
  if (!change) throw new Error('Некорректная версия или заголовок Conventional Commit.');
  if (change[2] || breakingChange.test(body)) return 'major';
  if (change[1] === 'feat') return 'minor';
  return sections.has(change[1]) ? 'patch' : 'none';
}

export function nextVersion(base, title, body) {
  const version = versionPattern.exec(base);
  if (!version) throw new Error('Некорректная версия или заголовок Conventional Commit.');
  const [major, minor, patch] = version.slice(1).map(Number);
  // Trailer impact — источник правды (ADR 0025): внутренний fix с
  // impact none версию не выпускает, служебный тип с override minor
  // выпускает minor. Тип заголовка — только fallback старой истории.
  const impact = impactOf(title, body);
  if (impact === 'major') return `${major + 1}.0.0`;
  if (impact === 'minor') return `${major}.${minor + 1}.0`;
  if (impact === 'patch') return `${major}.${minor}.${patch + 1}`;
  return base;
}

const serviceText = /\bLinear\b|\b0N2-\d+\b|Никит(?:а|ы|е|у|ой|ою)?(?![\p{L}])/iu;
const serviceBlock = /^(?:[-*]\s*)?(?:тесты|проверка|preview|merge|авто-merge)\s*:|^(?:[-*]\s*)?(?:Linear\b|0N2-\d+\b|служебн|merge\s*[—-]\s*за\b)/iu;

function cleanInline(text) {
  return text
    .replace(/\s*\([^)]*(?:\bLinear\b|\b0N2-\d+\b|Никит[\p{L}]*)[^)]*\)/giu, '')
    .replace(/по\s+(?:решению|просьбе|указанию|слову)\s+Никит[\p{L}]*/giu, '')
    .replace(/(?:^|[\s,;:—-])(?:Linear\s+)?0N2-\d+\b[.:]?\s*/giu, ' ')
    .replace(/\bLinear\b\s*/giu, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([—-])\s*([—-])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:—]+|[\s,;:—]+$/g, '')
    .trim();
}

/** Публичный текст релиза: только обновление для пользователей. */
export function publicChangelogText(text) {
  const blocks = [];
  let block = [];
  const flush = () => {
    if (!block.length) return;
    const cleaned = cleanInline(block.join('\n'));
    if (cleaned && !serviceText.test(cleaned) && !serviceBlock.test(cleaned)) blocks.push(cleaned);
    block = [];
  };
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    if (!line.trim()) { flush(); continue; }
    if (/^[-*]\s+/.test(line.trim()) && block.length) flush();
    block.push(line);
  }
  flush();
  return blocks.join('\n\n');
}

function releaseNote(repository, { title, body, number, sha }) {
  const url = `https://github.com/${repository}`;
  const type = title.match(/^[a-z]+/)[0];
  const impact = impactOf(title, body);
  const migration = publicChangelogText(breakingChange.exec(body)?.[1] ?? '');
  const link = number ? `[#${number}](${url}/pull/${number})` : `[\`${sha.slice(0, 7)}\`](${url}/commit/${sha})`;
  // Публичная запись — только секция «Изменения» PR (TASK-PR-TEMPLATES):
  // заголовок коммита дословно в changelog не идёт и секцию не дублирует.
  // Заголовок остаётся fallback, когда секции нет в старой истории.
  const blocks = describeBody(body).split(/\n\n+/)
    .map((block) => block.replace(/^[-*]\s+/, '').trim())
    .filter((block) => block && !/^нет пользовательских изменений\.?$/i.test(block));
  if (migration) blocks.push(`**Несовместимость:** ${migration}`);
  if (!blocks.length) {
    blocks.push(publicChangelogText(title.slice(title.indexOf(':') + 2)) || 'обновление сайта');
  }
  const [first, ...rest] = blocks;
  const entry = [`* ${first} (${link})`,
    ...rest.map((block) => `\n  ${block.replace(/\n/g, '\n  ')}`)].join('\n');
  const section = impact === 'major' ? 'Несовместимые изменения'
    : impact === 'minor' ? 'Возможности'
    : type === 'perf' ? 'Производительность'
    : type === 'deps' ? 'Зависимости'
    : type === 'revert' ? 'Отменённые изменения'
    : 'Исправления';
  return [section, entry];
}

export function releaseEntry(repository, base, version, date, changes) {
  const groups = new Map();
  for (const change of changes) {
    // Внутренние изменения не публикуем: решает impact, а не тип
    // заголовка. На сайте только обновления для пользователей.
    if (impactOf(change.title, change.body) === 'none') continue;
    const [section, note] = releaseNote(repository, change);
    if (groups.has(section)) groups.get(section).push(note);
    else groups.set(section, [note]);
  }
  const heading = `## [${version}](https://github.com/${repository}/compare/v${base}...v${version}) (${date.slice(0, 10)})`;
  return `${heading}\n\n${Array.from(groups, ([section, notes]) => `### ${section}\n\n${notes.join('\n\n')}`).join('\n\n')}`;
}

function isChangelogSync(title, body) {
  return title === 'docs(changelog): синхронизировать историю релизов' &&
    /^Копия changelog\.md из тега v\d+\.\d+\.\d+\. Без повышения версии\.(?:\r?\n|$)/.test(body);
}

function metadata(read, version, changelog) {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  pkg.version = lock.version = lock.packages[''].version = version;
  return {
    'package.json': `${JSON.stringify(pkg, null, 2)}\n`,
    'package-lock.json': `${JSON.stringify(lock, null, 2)}\n`,
    'changelog.md': changelog,
  };
}

function describeBody(message) {
  const body = message.replaceAll('\r\n', '\n');
  const section = /^##[ \t]+Изменения[ \t]*$/m.exec(body);
  // Без публичной секции описание не публикуем: остальное тело PR служебное.
  if (!section) return '';
  const description = body.slice(section.index + section[0].length).split(/^##[ \t]+/m, 1)[0];
  return publicChangelogText(description
    .split(/^(?:BREAKING[ -]CHANGE|Release-Impact(?:-Override)?|Hotfix-Backport|Release-As|Co-authored-by|Signed-off-by|Reviewed-by|Refs|Fixes|Closes)(?::| #)/mi, 1)[0]);
}

function command(executable, args, options) {
  return execFileSync(executable, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, ...options });
}

function git(...args) {
  return command('git', args).trimEnd();
}

function tagVersion(tag) {
  if (!tag?.startsWith('v') || !versionPattern.test(tag.slice(1))) throw new Error(`Неизвестный тег релиза: ${tag}`);
  return tag.slice(1);
}

export function snapshot(tag, source, date, files) {
  const temp = mkdtempSync(join(tmpdir(), 'release-index-'));
  try {
    // Build the tag tree without staging changes or touching main's checkout.
    const env = { ...process.env, GIT_INDEX_FILE: join(temp, 'index') };
    const index = (...args) => command('git', args, { env }).trim();
    index('read-tree', source);
    // Workflows в snapshot — как в HEAD: тег релиза, собранный из
    // старого коммита набора, иначе создавал бы или удалял workflow
    // относительно main, а токен Actions без workflows-permission
    // такой push отклоняет и релиз встаёт. Состав релиза задают
    // исходный коммит и метаданные ниже, workflows в него не входят.
    index('rm', '-r', '-f', '--cached', '--ignore-unmatch', '.github/workflows');
    try {
      index('read-tree', '--prefix=.github/workflows/', 'HEAD:.github/workflows');
    } catch { /* workflows в HEAD нет — snapshot без них */ }
    for (const [file, content] of Object.entries(files)) {
      const blob = command('git', ['hash-object', '-w', '--stdin'], { input: content }).trim();
      index('update-index', '--cacheinfo', `100644,${blob},${file}`);
    }
    return command('git', ['commit-tree', index('write-tree'), '-p', source, '-m', `Release snapshot: ${tag}`], {
      env: {
        ...env,
        GIT_AUTHOR_NAME: 'github-actions[bot]', GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
        GIT_COMMITTER_NAME: 'github-actions[bot]', GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
        GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
      },
    }).trim();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function publish(repository) {
  let tag = command('gh', ['release', 'view', '--json', 'tagName', '--jq', '.tagName']).trim();
  let version = tagVersion(tag);
  const ref = `refs/tags/${tag}`;
  const source = git('show', '-s', '--format=%s', ref) === `Release snapshot: ${tag}` ? `${ref}^` : ref;
  git('merge-base', '--is-ancestor', source, 'HEAD');
  let changelog = git('show', `${ref}:changelog.md`) + '\n';
  const revisions = git('rev-list', '--first-parent', '--reverse', `${source}..HEAD`);
  const changes = [];
  for (const sha of revisions ? revisions.split('\n') : []) {
    const [subject, date, ...lines] = git('show', '-s', '--format=%s%n%cI%n%b', sha).split('\n');
    const pr = /^(.*) \(#([1-9]\d*)\)$/.exec(subject);
    const title = pr?.[1] ?? subject;
    const body = lines.join('\n');
    if (isChangelogSync(title, body)) continue;
    changes.push({ title, body, number: pr?.[2], sha });
    const next = nextVersion(version, title, body);
    if (next === version) continue;
    if (!pr) throw new Error(`В сообщении squash-коммита ${sha} нет номера PR.`);

    const entry = releaseEntry(repository, version, next, date, changes);
    // Keep reviewed corrections in main, but never replace newer history with a stale copy.
    const reviewed = git('show', `${sha}:changelog.md`) + '\n';
    if (reviewed.match(releaseHeading)?.[1] === version) changelog = reviewed;
    const start = changelog.search(releaseHeading);
    if (start < 0) throw new Error(`В теге ${tag} нет истории релизов.`);
    changelog = `${changelog.slice(0, start)}${entry}\n\n${changelog.slice(start)}`;
    tag = `v${next}`;
    const commit = snapshot(tag, sha, date, metadata((file) => git('show', `${sha}:${file}`), next, changelog));
    git('-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', 'origin', `${commit}:refs/tags/${tag}`);
    command('gh', ['release', 'create', tag, '--verify-tag', '--latest', '--title', tag, '--notes-file', '-'], { input: entry });
    version = next;
    changes.length = 0;
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
}

/**
 * История для сборки: проверенная правка в main с тем же номером, что
 * тег, важнее копии в теге (чистка служебных записей без переписывания
 * тега и GitHub Release). Номер не совпал — история строго из тега,
 * поэтому beta-«Готовится» и чужие правки в production не попадают.
 */
export function materializedChangelog(version, mainChangelog, tagChangelog) {
  return mainChangelog.match(releaseHeading)?.[1] === version
    ? mainChangelog : tagChangelog;
}

function materialize(tag) {
  const version = tagVersion(tag);
  const changelog = materializedChangelog(version,
    readFileSync('changelog.md', 'utf8'),
    git('show', `refs/tags/${tag}:changelog.md`) + '\n');
  for (const [file, content] of Object.entries(metadata((file) => readFileSync(file, 'utf8'), version, changelog))) {
    writeFileSync(file, content);
  }
}

if (import.meta.main) {
  const [, , mode, tag] = process.argv;
  switch (mode) {
    case 'materialize':
      materialize(tag);
      break;
    case 'publish':
      publish(process.env.GITHUB_REPOSITORY);
      break;
    default:
      throw new Error('Укажите publish или materialize <tag>.');
  }
}
