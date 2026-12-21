// Release impact (ADR 0025, этап 1 shadow): классификация PR для
// накопления релизов. Модуль ничего не выпускает и версию не меняет:
// старая система в scripts/release.mjs действует до switch-over.

export const IMPACTS = ['none', 'patch', 'minor', 'major'];

const titlePattern = /^(feat|fix|perf|docs|style|refactor|test|build|ci|chore|revert|deps)(?:\([A-Za-z0-9._/-]+\))?(!)?: [^\s].*$/;
const breakingChange = /^BREAKING[ -]CHANGE:[ \t]+\S/m;

// patch повторяет старую систему версий: fix/perf/revert/deps повышали
// patch, feat — minor, остальные типы релиз не выпускали.
const byType = new Map([
  ['feat', 'minor'],
  ['fix', 'patch'],
  ['perf', 'patch'],
  ['revert', 'patch'],
  ['deps', 'patch'],
]);

/** Тип Conventional Commit заголовка PR; неизвестный тип отклоняется. */
export function parseTitle(title) {
  const match = titlePattern.exec(title ?? '');
  if (!match) throw new Error(`Неизвестный тип PR в заголовке: ${title}`);
  return { type: match[1], breaking: Boolean(match[2]) };
}

/** Impact по умолчанию из типа заголовка и признака несовместимости. */
export function defaultImpact(title, body = '') {
  const { type, breaking } = parseTitle(title);
  if (breaking || breakingChange.test(body ?? '')) return 'major';
  return byType.get(type) ?? 'none';
}

/**
 * Заявленный в PR impact. Секция «## Release impact» со строкой
 * `Impact: none|patch|minor|major`; отступление от значения по типу
 * заголовка — только со строкой `Override: <причина одной строкой>`.
 * Секции нет (служебный PR автоматизации) — действует значение по типу.
 * Незаполненный шаблон и битое значение отклоняются.
 */
export function resolveImpact(title, body = '') {
  const text = (body ?? '').replaceAll('\r\n', '\n');
  const fallback = defaultImpact(title, text);
  const section = /^##[ \t]+Release impact[ \t]*$/m.exec(text);
  if (!section) return { impact: fallback, default: fallback, overrideReason: null };
  const rest = text.slice(section.index + section[0].length).split(/^##[ \t]+/m, 1)[0];
  const declared = /^Impact:[ \t]*(\S+)[ \t]*$/m.exec(rest);
  if (!declared || !IMPACTS.includes(declared[1])) {
    throw new Error('В секции Release impact нужна строка: Impact: none|patch|minor|major');
  }
  const reason = /^Override:[ \t]*(\S[^\n]*)$/m.exec(rest)?.[1].trim() ?? null;
  if (declared[1] !== fallback && (!reason || reason.length < 10)) {
    throw new Error(
      `Impact ${declared[1]} отступает от значения по типу (${fallback}): нужна строка Override: <причина>`,
    );
  }
  return {
    impact: declared[1],
    default: fallback,
    overrideReason: declared[1] === fallback ? null : reason,
  };
}

if (import.meta.main) {
  const [mode] = process.argv.slice(2);
  if (mode !== 'check') throw new Error('Укажите check (PR_TITLE и PR_BODY в окружении).');
  const result = resolveImpact(process.env.PR_TITLE ?? '', process.env.PR_BODY ?? '');
  console.log(
    `release impact: ${result.impact} (по типу: ${result.default}` +
      `${result.overrideReason ? `, override: ${result.overrideReason}` : ''})`,
  );
}
