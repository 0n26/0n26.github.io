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
