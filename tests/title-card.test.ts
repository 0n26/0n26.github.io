import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const card = read('src/ui/TitleCard.tsx');
const css = read('src/styles.css');

// Grill 2026-12-26: единая карточка в покое только постер, информация
// минимум поверх затемнения по hover, фокусу и первому тапу.
describe('единая карточка аниме', () => {
  it('overlay показывает только название, рейтинг и серии', () => {
    expect(card).toContain('title-card-overlay');
    expect(card).toContain('cardEpisodesLabel(title)');
    expect(card).not.toContain('cardVoices');
    expect(card).not.toContain('titleAltName');
  });

  it('первый touch-тап показывает, клавиатура и мышь открывают сразу', () => {
    expect(card).toContain("pointerType.current === 'mouse'");
    expect(card).toContain('event.detail === 0');
    expect(card).toContain('event.preventDefault()');
    expect(card).toContain('REVEAL_EVENT');
  });

  it('название, рейтинг и серии доступны без hover', () => {
    expect(card).toContain('aria-label={ariaLabel}');
    expect(card).toContain('рейтинг ${rating.toFixed(2)}');
    expect(card).toContain('decorative');
  });

  it('hover только у точного указателя, фокус и revealed видны, Escape прячет', () => {
    expect(css).toContain('@media (hover: hover) and (pointer: fine)');
    expect(css).toContain('.title-card:focus-visible:not(.is-suppressed) .title-card-overlay');
    expect(css).toContain('.title-card.is-revealed .title-card-overlay');
    expect(card).toContain("event.key === 'Escape'");
  });

  it('карточка используется в каталоге, рекомендациях, расписании и профиле', () => {
    expect(read('src/pages/Catalog.tsx')).toContain('<TitleCard');
    expect(read('src/pages/Recommendations.tsx')).toContain('<TitleCard');
    expect(read('src/pages/Schedule.tsx')).toContain('<AnimePosterCard');
    expect(read('src/ui/ProfileSteam.tsx')).toContain('<AnimePosterCard');
  });
});
