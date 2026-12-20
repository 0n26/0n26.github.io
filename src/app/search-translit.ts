// Транслит и ромадзи-варианты для локального поиска каталога.
//
// Идея: варианты генерируются один раз при построении поискового индекса
// (catalog-index.ts), а запрос пользователя не расширяется. Название на
// кириллице получает латинские написания, латинское/ромадзи — кириллические
// и альтернативные ромадзи-формы, поэтому «ataka titanov» находит «Атаку
// титанов», «шингеки» и «сингэки» — Shingeki, а «soso» и «sōsō» — Sousou.
// Опечатки поверх вариантов ловит существующий fuzzy-проход по токенам:
// варианты просто лежат в том же инвертированном индексе.

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const SPECIAL_LATIN: Record<string, string> = {
  æ: 'ae', œ: 'oe', ß: 'ss', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l',
};

/**
 * Сворачивание текста для поиска: нижний регистр, ё→е, диакритика долготы
 * и ударений снимается (sōsō → soso, café → cafe). Применяется и к
 * названиям в индексе, и к запросу, иначе формы не встретятся.
 */
const NEEDS_FOLD = /[ёіїєґæœßøđðþł\u00c0-\u024f\u0300-\u036f]/;

export function foldSearchText(text: string): string {
  const lower = text.toLowerCase();
  // Быстрый путь: обычная кириллица/латиница без диакритики — только регистр.
  if (!NEEDS_FOLD.test(lower)) return lower;
  return lower
    .replace(/ё/g, 'е')
    .replace(/[ії]/g, 'и')
    .replace(/є/g, 'е')
    .replace(/ґ/g, 'г')
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(/[æœßøđðþł]/g, (ch) => SPECIAL_LATIN[ch] ?? ch);
}

// --- кириллица → латиница: три ходовые схемы написания ---

const CYR_TO_LAT_SCHEMES: Record<string, string>[] = [
  { // основная: kh/ts/shch/yu/ya, как в большинстве каталогов
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i',
    й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's',
    т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  },
  { // паспортная/библиотечная: h/c/sch/iu/ia
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i',
    й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's',
    т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia',
  },
  { // фонетическая: x/j/ja/ju/yo, как пишут в чатах
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'j', з: 'z', и: 'i',
    й: 'j', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's',
    т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'ju', я: 'ja',
  },
];

function cyrillicToLatin(text: string, scheme: Record<string, string>): string {
  return text.replace(/[а-я]/g, (ch) => scheme[ch] ?? ch);
}

// --- латиница → кириллица: общий транслит ---

const LAT_DIGRAPHS = new Map<string, string>([
  ['shch', 'щ'], ['sch', 'щ'], ['zh', 'ж'], ['kh', 'х'], ['ts', 'ц'],
  ['ch', 'ч'], ['sh', 'ш'], ['yu', 'ю'], ['ya', 'я'], ['yo', 'е'],
  ['ye', 'е'], ['ja', 'я'], ['ju', 'ю'], ['jo', 'е'], ['je', 'е'],
  ['ia', 'я'], ['iu', 'ю'], ['ck', 'к'], ['ph', 'ф'], ['qu', 'кв'],
  ['ea', 'и'], ['ee', 'и'], ['oo', 'у'],
]);
const LAT_SINGLES: Record<string, string> = {
  a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х',
  i: 'и', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п', q: 'к',
  r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', z: 'з',
};

/**
 * Общий латинский транслит в кириллицу: naruto → наруто, frieren → фриерен.
 * Неоднозначные j и y дают по два варианта (j: дж/й, y: и/й), остальные
 * правила детерминированы, чтобы не раздувать индекс.
 */
function latinToCyrillic(token: string, j: string, y: string): string {
  let out = '';
  let i = 0;
  while (i < token.length) {
    const quad = LAT_DIGRAPHS.get(token.slice(i, i + 4));
    const triple = quad ? undefined : LAT_DIGRAPHS.get(token.slice(i, i + 3));
    const pair = quad || triple ? undefined : LAT_DIGRAPHS.get(token.slice(i, i + 2));
    const digraph = quad ?? triple ?? pair;
    if (digraph) {
      out += digraph;
      i += quad ? 4 : triple ? 3 : 2;
    } else if (token[i] === 'j') {
      out += j;
      i += 1;
    } else if (token[i] === 'y') {
      out += y;
      i += 1;
    } else {
      out += LAT_SINGLES[token[i]] ?? token[i];
      i += 1;
    }
  }
  return out;
}

function latinToCyrillicVariants(token: string): string[] {
  const convert = (j: string, y: string) => latinToCyrillic(token, j, y);
  const variants = [convert('дж', 'и')];
  if (token.includes('j')) variants.push(convert('й', 'и'));
  if (token.includes('y')) variants.push(convert('дж', 'й'));
  // spy → спай: конечная y после согласной звучит как «ай».
  if (/[^aeiou]y$/.test(token) && token.indexOf('y') === token.length - 1) {
    variants.push(convert('дж', 'ай'));
  }
  return variants;
}

// --- ромадзи: распознавание и варианты ---

const ROMAJI_ONSETS = [
  'sh', 'ch', 'ts', 'ky', 'gy', 'ny', 'hy', 'by', 'py', 'my', 'ry',
  'k', 'g', 's', 'z', 't', 'd', 'n', 'h', 'b', 'p', 'm', 'y', 'r', 'w', 'j', 'f',
];

interface RomajiSyllable {
  onset: string;
  vowel: string;
  /** Сдвоенный согласный перед слогом (гаккоу): удваивает согласный. */
  geminate: boolean;
}

/** Разбор токена на ромадзи-слоги; null — токен не похож на ромадзи. */
function parseRomaji(token: string): RomajiSyllable[] | null {
  if (token.length < 3 || !/^[a-z]+$/.test(token)) return null;
  const syllables: RomajiSyllable[] = [];
  let i = 0;
  let geminate = false;
  while (i < token.length) {
    const ch = token[i];
    if ('aiueo'.includes(ch)) {
      syllables.push({ onset: '', vowel: ch, geminate: false });
      i += 1;
      continue;
    }
    // Слоговая n: перед согласным или в конце слова.
    if (ch === 'n' && (i + 1 === token.length || !'aiueoy'.includes(token[i + 1]))) {
      syllables.push({ onset: 'n', vowel: '', geminate: false });
      i += 1;
      continue;
    }
    // Сдвоенный согласный (kk, ss, tt…): долгота следующего слога.
    if (ch === token[i + 1] && 'bcdfghjklmpqrstvwxz'.includes(ch)) {
      geminate = true;
      i += 1;
      continue;
    }
    const onset = ROMAJI_ONSETS.find((o) => token.startsWith(o, i));
    const vowel = onset ? token[i + onset.length] : undefined;
    if (!onset || !vowel || !'aiueo'.includes(vowel)) return null;
    syllables.push({ onset, vowel, geminate });
    geminate = false;
    i += onset.length + 1;
  }
  return syllables.length >= 2 ? syllables : null;
}

// Поливанов (си/ти/цу, э) и ходовая запись по Хэпбёрну (ши/чи/джи, е):
// в фэндоме живут обе — «сингэки» и «шингеки», «кёдзин» и «кьёджин».
const ROMAJI_CYR_ONSETS: { polivanov: Record<string, string>; hepburn: Record<string, string> } = {
  polivanov: {
    k: 'к', g: 'г', s: 'с', z: 'дз', t: 'т', d: 'д', n: 'н', h: 'х', b: 'б',
    p: 'п', m: 'м', y: 'й', r: 'р', w: 'в', j: 'дз', f: 'ф',
    sh: 'с', ch: 'т', ts: 'ц',
    ky: 'к', gy: 'г', ny: 'н', hy: 'х', by: 'б', py: 'п', my: 'м', ry: 'р',
  },
  hepburn: {
    k: 'к', g: 'г', s: 'с', z: 'з', t: 'т', d: 'д', n: 'н', h: 'х', b: 'б',
    p: 'п', m: 'м', y: 'й', r: 'р', w: 'в', j: 'дж', f: 'ф',
    sh: 'ш', ch: 'ч', ts: 'ц',
    ky: 'к', gy: 'г', ny: 'н', hy: 'х', by: 'б', py: 'п', my: 'м', ry: 'р',
  },
};
// Йотированные слоги (kya, ryu, sha, ja…): гласная пишется я/ю/е.
const YOD_VOWELS: Record<string, string> = { a: 'я', u: 'ю', o: 'е', e: 'е', i: 'и' };

function romajiToCyrillic(
  syllables: RomajiSyllable[],
  style: 'polivanov' | 'hepburn',
  softSign: boolean,
): string {
  const onsets = ROMAJI_CYR_ONSETS[style];
  const eVowel = style === 'polivanov' ? 'э' : 'е';
  let out = '';
  syllables.forEach((syllable, index) => {
    const next = syllables[index + 1];
    if (syllable.onset === 'n' && syllable.vowel === '') { // слоговая n
      out += 'н';
      return;
    }
    if (syllable.vowel === '') return; // вторая половина долгой гласной
    // Поливанов: ся/тя/дзя; запись по Хэпбёрну: ша/ча/джа.
    const yod = syllable.onset.endsWith('y')
      || (style === 'polivanov' && ['sh', 'ch', 'j'].includes(syllable.onset)
        && syllable.vowel !== 'i');
    let onset = syllable.onset === 'y' ? '' : (onsets[syllable.onset] ?? syllable.onset);
    if (syllable.geminate && onset) onset = onset[onset.length - 1] + onset;
    // Долгие гласные: ou/oo → о, uu → у, ei → эй/ей одной гласной.
    const longO = syllable.vowel === 'o' && next?.onset === '' && (next.vowel === 'u' || next.vowel === 'o');
    const longU = syllable.vowel === 'u' && next?.onset === '' && next.vowel === 'u';
    const longE = syllable.vowel === 'e' && next?.onset === '' && next.vowel === 'i';
    if (longO || longU || longE) next.vowel = '';
    let vowel: string;
    if (syllable.vowel === '') vowel = '';
    else if (longE) vowel = style === 'polivanov' ? 'эй' : 'ей';
    else if (yod && syllable.onset !== 'y') vowel = YOD_VOWELS[syllable.vowel];
    else if (syllable.onset === 'y') vowel = { a: 'я', u: 'ю', o: 'е', e: 'е', i: 'и' }[syllable.vowel]!;
    else vowel = { a: 'а', i: 'и', u: 'у', e: eVowel, o: 'о' }[syllable.vowel]!;
    // «кьёджин» рядом с «кёдзин»: мягкий знак после йотированного onset.
    const soft = softSign && syllable.onset.endsWith('y') ? 'ь' : '';
    out += onset + soft + vowel;
  });
  return out;
}

/** Сворачивание долготы: sousou → soso, yuuki → yuki, sensei → sense. */
function foldRomajiLongVowels(token: string): string {
  return token
    .replace(/ou/g, 'o')
    .replace(/oo/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/ei/g, 'e')
    .replace(/ee/g, 'e')
    .replace(/aa/g, 'a')
    .replace(/ii/g, 'i');
}

const HEPBURN_TO_KUNREI: [RegExp, string][] = [
  [/sha/g, 'sya'], [/shu/g, 'syu'], [/sho/g, 'syo'], [/shi/g, 'si'],
  [/cha/g, 'tya'], [/chu/g, 'tyu'], [/cho/g, 'tyo'], [/chi/g, 'ti'],
  [/tsu/g, 'tu'], [/fu/g, 'hu'], [/ja/g, 'zya'], [/ju/g, 'zyu'],
  [/jo/g, 'zyo'], [/ji/g, 'zi'],
];
const KUNREI_TO_HEPBURN: [RegExp, string][] = [
  [/sya/g, 'sha'], [/syu/g, 'shu'], [/syo/g, 'sho'], [/si/g, 'shi'],
  [/tya/g, 'cha'], [/tyu/g, 'chu'], [/tyo/g, 'cho'], [/ti/g, 'chi'],
  [/tu/g, 'tsu'], [/hu/g, 'fu'], [/zya/g, 'ja'], [/zyu/g, 'ju'],
  [/zyo/g, 'jo'], [/zi/g, 'ji'],
];

function applyRules(token: string, rules: [RegExp, string][]): string {
  return rules.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), token);
}

// --- раскладка клавиатуры ЙЦУКЕН ↔ QWERTY ---

const LAYOUT_EN_TO_RU: Record<string, string> = {
  q: 'й', w: 'ц', e: 'у', r: 'к', t: 'е', y: 'н', u: 'г', i: 'ш', o: 'щ',
  p: 'з', a: 'ф', s: 'ы', d: 'в', f: 'а', g: 'п', h: 'р', j: 'о', k: 'л',
  l: 'д', z: 'я', x: 'ч', c: 'с', v: 'м', b: 'и', n: 'т', m: 'ь',
};
const LAYOUT_RU_TO_EN: Record<string, string> = Object.fromEntries(
  Object.entries(LAYOUT_EN_TO_RU).map(([en, ru]) => [ru, en]),
);

function layoutVariant(token: string): string | null {
  const map = /[а-я]/.test(token) ? LAYOUT_RU_TO_EN : LAYOUT_EN_TO_RU;
  if (![...token].every((ch) => map[ch] || /[0-9]/.test(ch))) return null;
  const converted = [...token].map((ch) => map[ch] ?? ch).join('');
  return converted === token ? null : converted;
}

/**
 * Все поисковые варианты одного токена названия, кроме самого токена:
 * транслит в другую письменность, ромадзи-формы и раскладка клавиатуры.
 * Количество ограничено (≤ 9), индекс на 24 тыс. карточек не раздувается.
 */
export function tokenSearchVariants(token: string): string[] {
  const variants = new Set<string>();
  const add = (variant: string | null | undefined) => {
    if (variant && variant !== token && variant.length >= 2) variants.add(variant);
  };
  if (/[а-я]/.test(token)) {
    for (const scheme of CYR_TO_LAT_SCHEMES) add(cyrillicToLatin(token, scheme));
    // naruto, набранное в русской раскладке: тфкгещ.
    add(layoutVariant(cyrillicToLatin(token, CYR_TO_LAT_SCHEMES[0])));
  } else if (/[a-z]/.test(token)) {
    const cyrVariants = latinToCyrillicVariants(token);
    for (const variant of cyrVariants) add(variant);
    // «наруто», набранное в английской раскладке: yfhenj.
    add(layoutVariant(cyrVariants[0]));
    const syllables = parseRomaji(token);
    if (syllables) {
      // parseRomaji мутирует гласные при долготе — копии на каждый стиль.
      const copy = () => syllables.map((s) => ({ ...s }));
      add(romajiToCyrillic(copy(), 'polivanov', false));
      add(romajiToCyrillic(copy(), 'hepburn', false));
      if (token.match(/[bcdfghjklmnpqrstvwz]y[auo]/)) {
        add(romajiToCyrillic(copy(), 'hepburn', true));
      }
      const folded = foldRomajiLongVowels(token);
      add(folded);
      add(applyRules(token, HEPBURN_TO_KUNREI));
      add(foldRomajiLongVowels(applyRules(token, HEPBURN_TO_KUNREI)));
      add(applyRules(token, KUNREI_TO_HEPBURN));
    }
  }
  add(layoutVariant(token));
  return [...variants];
}

/**
 * Варианты полного названия для точного поиска по подстроке: свёрнутое
 * исходное, транслит целиком (фраза «ataka titanov» целиком совпадает с
 * «Атака титанов») и кириллическая запись латинского названия.
 */
export function nameSearchVariants(name: string): string[] {
  const folded = foldSearchText(name);
  const variants = new Set<string>([folded]);
  if (/[а-я]/.test(folded)) {
    // Фраза целиком — по основной схеме; остальные схемы покрывает
    // токен-проход, лишняя строка в haystack каждой карточки не нужна.
    variants.add(cyrillicToLatin(folded, CYR_TO_LAT_SCHEMES[0]));
  } else if (/[a-z]/.test(folded)) {
    const words = folded.split(/([^a-z0-9]+)/);
    const cyr = words
      .map((word) => (/^[a-z]+$/.test(word) ? latinToCyrillic(word, 'дж', 'и') : word))
      .join('');
    variants.add(cyr);
  }
  return [...variants].filter(Boolean);
}
