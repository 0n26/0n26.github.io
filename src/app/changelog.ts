// История релизов — только корневой changelog.md. Его собирает
// scripts/release.mjs из squash-коммитов (заголовков и описаний PR) при
// merge в main; сюда файл попадает как есть на этапе сборки, ручной ленты
// в коде нет и быть не должно.
import changelogMarkdown from '../../changelog.md?raw';

export { APP_VERSION, APP_VERSION_LABEL } from './version';

export interface ChangelogChange {
  title: string;
  /** Ссылка на PR или коммит из заголовка изменения, если есть. */
  link: { label: string; url: string } | null;
  /** Абзацы и пункты описания из тела коммита, markdown-обёртка снята. */
  body: string[];
}

export interface ChangelogSection {
  title: string;
  changes: ChangelogChange[];
}

export interface ChangelogEntry {
  version: string;
  /** ISO-дата релиза из заголовка changelog.md. */
  date: string | null;
  /** Ссылка compare предыдущего тега, если заголовок её несёт. */
  compareUrl: string | null;
  sections: ChangelogSection[];
  /** Все изменения плоским текстом — для поиска по истории в тестах. */
  items: string[];
}

const RELEASE_HEADING = /^##\s+(?:\[(\d+\.\d+\.\d+)\]\(([^)]+)\)|(\d+\.\d+\.\d+))(?:\s+\((\d{4}-\d{2}-\d{2})\))?\s*$/;
const SECTION_HEADING = /^###\s+(.+?)\s*$/;
const CHANGE_LINE = /^\*\s+(.+?)\s*$/;
const TRAILING_LINK = /\s*\(\[([^\]]+)\]\(([^)]+)\)\)\s*$/;

const SERVICE_TEXT = /\bLinear\b|\b0N2-\d+\b|Никит(?:а|ы|е|у|ой|ою)?(?![\p{L}])/iu;
const SERVICE_BLOCK = /^(?:[-*]\s*)?(?:тесты|проверка|preview|merge|авто-merge)\s*:|^(?:[-*]\s*)?(?:Linear\b|0N2-\d+\b|служебн|merge\s*[—-]\s*за\b)/iu;

function cleanPublicText(text: string): string {
  return text
    .replace(/\s*\([^)]*(?:\bLinear\b|\b0N2-\d+\b|Никит[\p{L}]*)[^)]*\)/giu, '')
    .replace(/по\s+(?:решению|просьбе|указанию|слову)\s+Никит[\p{L}]*/giu, '')
    .replace(/(?:^|[\s,;:—-])(?:Linear\s+)?0N2-\d+\b[.:]?\s*/giu, ' ')
    .replace(/\bLinear\b\s*/giu, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:—]+|[\s,;:—]+$/g, '')
    .trim();
}

function isServiceText(text: string): boolean {
  return SERVICE_TEXT.test(text) || SERVICE_BLOCK.test(text);
}

function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();
}

/** Разбирает changelog.md формата release.mjs в записи релизов. */
export function parseChangelog(markdown: string): ChangelogEntry[] {
  const entries: ChangelogEntry[] = [];
  let entry: ChangelogEntry | null = null;
  let section: ChangelogSection | null = null;
  let ignoredSection = false;
  let change: ChangelogChange | null = null;
  let block: string[] = [];

  const flushBlock = () => {
    if (change && block.length) {
      const text = cleanPublicText(plainText(block.join(' ')));
      if (text && !isServiceText(text)) change.body.push(text);
    }
    block = [];
  };
  const flushEntry = () => {
    flushBlock();
    if (!entry) return;
    entry.items = entry.sections.flatMap((item) =>
      item.changes.map((value) => [value.title, ...value.body].join('\n')));
    entries.push(entry);
  };

  for (const rawLine of markdown.replaceAll('\r\n', '\n').split('\n')) {
    const release = RELEASE_HEADING.exec(rawLine);
    if (release) {
      flushEntry();
      entry = {
        version: release[1] ?? release[3],
        compareUrl: release[2] ?? null,
        date: release[4] ?? null,
        sections: [],
        items: [],
      };
      section = null;
      ignoredSection = false;
      change = null;
      continue;
    }
    if (!entry) continue;

    const sectionMatch = SECTION_HEADING.exec(rawLine);
    if (sectionMatch) {
      flushBlock();
      const title = plainText(sectionMatch[1]);
      ignoredSection = title === 'Внутренние изменения' || title === 'Документация';
      section = ignoredSection ? null : { title, changes: [] };
      if (section) entry.sections.push(section);
      change = null;
      continue;
    }

    const changeMatch = CHANGE_LINE.exec(rawLine);
    if (changeMatch && ignoredSection) {
      flushBlock();
      change = null;
      continue;
    }
    if (changeMatch) {
      flushBlock();
      if (!section) {
        section = { title: 'Изменения', changes: [] };
        entry.sections.push(section);
      }
      const link = TRAILING_LINK.exec(changeMatch[1]);
      change = {
        title: cleanPublicText(plainText(link ? changeMatch[1].slice(0, link.index) : changeMatch[1]))
          || 'обновление сайта',
        link: link ? { label: link[1], url: link[2] } : null,
        body: [],
      };
      section.changes.push(change);
      continue;
    }

    if (!change) continue;
    const line = rawLine.replace(/^ {2}/, '');
    if (!line.trim()) {
      flushBlock();
      continue;
    }
    // Вложенный пункт описания начинает новый блок, перенос строки внутри
    // абзаца склеивается пробелом.
    if (/^[-*]\s+/.test(line.trim()) && block.length) flushBlock();
    block.push(line.trim());
  }
  flushEntry();
  return entries;
}

export const CHANGELOG: readonly ChangelogEntry[] = parseChangelog(changelogMarkdown);

export function latestChangelogEntry(): ChangelogEntry {
  return CHANGELOG[0];
}

const MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

/** '2026-12-15' → '15 декабря 2026'; без даты — 'Скоро'. */
export function formatChangelogDate(date: string | null): string {
  if (!date) return 'Скоро';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return date;
  return `${Number(match[3])} ${month} ${match[1]}`;
}
