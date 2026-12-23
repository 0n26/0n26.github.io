import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const titlePage = readFileSync(
  new URL('../src/pages/Title.tsx', import.meta.url), 'utf8',
);
const styles = readFileSync(
  new URL('../src/styles.css', import.meta.url), 'utf8',
);

describe('шапка тайтла ведёт к просмотру', () => {
  it('плеер идёт сразу после шапки, описание и список ниже', () => {
    const ready = titlePage.slice(titlePage.indexOf('const name = titleName'));
    const order = [
      'className="title-head"',
      'href="#player"',
      'id="player"',
      '<TitleDescriptionCard',
      '<ListControl',
      '<Characters',
      '<Reviews',
      '<Comments',
    ].map((marker) => ready.indexOf(marker));

    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('скелетон повторяет тот же порядок блоков', () => {
    const skeleton = titlePage.slice(
      titlePage.indexOf('aria-busy="true"'),
      titlePage.indexOf('const name = titleName'),
    );
    const order = [
      'className="title-head"',
      'title-player-section',
      'className="title-intro"',
      'title-skeleton-list',
    ].map((marker) => skeleton.indexOf(marker));

    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('кнопки шапки переносят фокус в раздел, прямая ссылка доводит прокрутку', () => {
    // Якорь без фокуса оставлял клавиатуру в шапке: следующий Tab шёл
    // не в раздел, а обратно по шапке. Разделы принимают фокус сами.
    const router = readFileSync(
      new URL('../src/app/router.ts', import.meta.url), 'utf8',
    );
    expect(router).toContain("href?.[0] === '#'");
    expect(titlePage).toContain('id="player"\n        tabIndex={-1}');
    expect(titlePage).toContain("['#player', '#my-list'].includes(hash)");
    const listControl = readFileSync(
      new URL('../src/ui/ListControl.tsx', import.meta.url), 'utf8',
    );
    expect(listControl).toContain('id="my-list" tabIndex={-1}');
  });

  it('мобильная шапка держит постер рядом с названием, а не колонкой', () => {
    expect(styles).toContain(
      'grid-template-columns: minmax(112px, 38%) minmax(0, 1fr)',
    );
    expect(styles).toContain(
      'grid-template-areas: "poster main" "genres genres" "actions actions"',
    );
    expect(styles).toContain('font-size: clamp(25px, 7vw, 30px)');
    expect(styles).not.toContain('.title-poster { width: 160px; }');
  });
});
