import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { motion } from '../src/theme/tokens';

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('src/styles.css');
const player = read('src/ui/player/Player.tsx');
const pip = read('src/ui/player/pip.ts');
const community = read('src/ui/Community.tsx');
const social = read('src/ui/Social.tsx');

// Волна 1 (0N2-423): контур движется в одном ритме и не тянет лишнего.
// Тест сторожит контракты, а не точную вёрстку: токены 160/180 и одна
// кривая, reduced motion без бесконечных пульсов, только ru локаль в
// пакете плеера, лёгкие модули вместо admin/economy-графа на тайтле и
// отсутствие дублей CSS контура.
describe('движение и вес контура', () => {
  it('токены движения: hover 160 мс, поверхности 180 мс, одна кривая', () => {
    expect(motion.fast).toBe('160ms');
    expect(motion.base).toBe('180ms');
    expect(motion.ease).toBe('cubic-bezier(.22, 1, .36, 1)');
    expect(css).toContain('--motion-fast: 160ms;');
    expect(css).toContain('--motion-base: 180ms;');
    expect(css).toContain('--motion-ease: cubic-bezier(.22, 1, .36, 1);');
    // Длительностей вне ритма в собственном CSS не осталось: ни 140/200 мс,
    // ни чужих кривых у переходов контура.
    expect(css).not.toMatch(/transition:[^;]*\b(?:140|200)ms\b/);
    expect(css).not.toMatch(/transition:[^;]*(?<![-\w])ease(?:-in|-out|-in-out)?\b/);
  });

  it('hover каталога, тайтла и плеера — одно групповое правило 160 мс', () => {
    const group = css.slice(css.indexOf('a, .btn, .nav-link'));
    expect(group.slice(0, group.indexOf('}'))).toContain(
      'background-color var(--motion-fast) var(--motion-ease)',
    );
    for (const selector of [
      '.title-card .poster',
      '.title-quick-link',
      '.character-card',
      '.player-menu-button',
      '.player-episode-nav',
      '.episode-btn',
      '.chip',
    ]) {
      expect(group.slice(0, group.indexOf('{'))).toContain(selector);
    }
    // Подсказка обрезанного названия показывается и по hover карточки,
    // а не только с клавиатуры (селектор на обёртке, где живёт ::after).
    expect(css).toContain(
      '.title-card:hover .title-card-name-wrap.is-truncated::after',
    );
  });

  it('собственный CSS не анимирует layout, прогресс — через scaleX', () => {
    expect(css).not.toMatch(
      /transition:[^;]*\b(?:width|height|top|left|right|bottom|inset|margin|padding)\b/,
    );
    for (const path of [
      'src/ui/ProfileSteam.tsx',
      'src/app/pwa-update.tsx',
      'src/ui/AppSettings.tsx',
    ]) {
      const source = read(path);
      expect(source).toContain('scaleX(');
      expect(source).not.toMatch(/style=\{\{ width: `\$\{/);
    }
    expect(css).toContain('transform-origin: left center;');
  });

  it('reduced motion гасит переходы и бесконечные пульсы, включая PiP', () => {
    expect(css).toContain('animation-iteration-count: 1 !important;');
    expect(css).toContain('transition-duration: .01ms !important;');
    // Все бесконечные пульсы — только внутри no-preference.
    const infinite = [...css.matchAll(/animation: [^;]*infinite/g)];
    expect(infinite.length).toBeGreaterThan(0);
    for (const match of infinite) {
      const before = css.slice(0, match.index);
      const gate = before.lastIndexOf('@media (prefers-reduced-motion:');
      expect(css.slice(gate, gate + 60)).toContain('no-preference');
    }
    // Document PiP — отдельный документ без styles.css: токены и reduced
    // продублированы явно.
    expect(pip).toContain('@media (prefers-reduced-motion: reduce)');
    expect(pip).toContain('opacity 180ms cubic-bezier(.22, 1, .36, 1)');
    expect(pip).toContain('background-color 160ms cubic-bezier(.22, 1, .36, 1)');
    // Скин плеера настроен публичными переменными, reduced — явно.
    expect(css).toContain('--media-duration-controls: var(--motion-base);');
    expect(css).toContain('--media-duration-menu: 0s;');
  });

  it('в пакете плеера только русская локаль, без loader всех паков', () => {
    expect(player).toContain("import { createI18n } from '@videojs/react/i18n';");
    expect(player).toContain(
      "import '@videojs/react/i18n/locales/ru/register';",
    );
    const localeImports = player.match(
      /@videojs\/react\/i18n\/locales\/[a-z-]+\/register/g,
    );
    expect(localeImports).toEqual(['@videojs/react/i18n/locales/ru/register']);
    // Дефолтный I18nProvider из основного пакета несёт loader всех паков.
    expect(player).not.toMatch(/import \{[^}]*\bI18nProvider\b[^}]*\} from '@videojs\/react';/);
  });

  it('тайтл и плеер не тянут admin/economy/social граф ради мелочей', () => {
    expect(player).toContain("from '../../app/drop-check'");
    expect(player).not.toMatch(/from '\.\.\/\.\.\/app\/economy'/);
    expect(community).toContain("from './MemberAvatar'");
    expect(community).not.toMatch(/from '\.\/Social'/);
    expect(social).toContain("from '../app/role-labels'");
    expect(social).not.toMatch(/from '\.\.\/app\/admin'/);
    expect(read('src/app/community.ts')).toContain("from './shop-labels'");
  });

  it('дублей CSS контура не осталось', () => {
    const count = (needle: string) => css.split(needle).length - 1;
    expect(count('.player-episodes-count { display: none; }')).toBe(1);
    expect(count('.player-menu-button-label { max-width: 90px; }')).toBe(1);
    expect(count('@keyframes pulse-opacity')).toBe(1);
    expect(css).not.toContain('@keyframes admin-skeleton-pulse');
    expect(css).not.toContain('@keyframes steam-skeleton-pulse');
    expect(css).not.toContain('@keyframes catalog-cache-pulse');
    expect(css).not.toContain('@keyframes title-quick-pulse');
  });
});
