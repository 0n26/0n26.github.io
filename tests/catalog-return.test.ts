import { describe, expect, it } from 'vitest';
import {
  navigationScrollAction, parseCatalogReturnState, withCatalogReturnState,
} from '../src/app/catalog-return';

const PAGE = 60;
const saved = withCatalogReturnState(null, {
  shown: 120, scrollY: 2400, focusHref: '/anime/52991',
});

describe('catalog-return state', () => {
  it('читает сохранённые shown, прокрутку и карточку фокуса', () => {
    expect(parseCatalogReturnState(saved, PAGE)).toEqual({
      shown: 120, scrollY: 2400, focusHref: '/anime/52991',
    });
  });

  it('чужие ключи history.state сохраняются при записи', () => {
    const next = withCatalogReturnState({ other: 1 }, {
      shown: 60, scrollY: 0, focusHref: null,
    });
    expect(next.other).toBe(1);
    expect(parseCatalogReturnState(next, PAGE)?.shown).toBe(60);
  });

  it('мусор, чужие записи и битый фокус не восстанавливаются', () => {
    expect(parseCatalogReturnState(null, PAGE)).toBeNull();
    expect(parseCatalogReturnState({}, PAGE)).toBeNull();
    expect(parseCatalogReturnState({ catalogReturn: { shown: '120', scrollY: 5 } }, PAGE))
      .toBeNull();
    expect(parseCatalogReturnState(
      { catalogReturn: { shown: 120, scrollY: Number.NaN } }, PAGE,
    )).toBeNull();
    expect(parseCatalogReturnState(
      { catalogReturn: { shown: 120, scrollY: 5, focusHref: 'https://evil.example' } },
      PAGE,
    )?.focusHref).toBeNull();
  });

  it('shown не опускается ниже порции, прокрутка не уходит в минус', () => {
    expect(parseCatalogReturnState(
      { catalogReturn: { shown: 12, scrollY: -50, focusHref: null } }, PAGE,
    )).toEqual({ shown: 60, scrollY: 0, focusHref: null });
  });
});

describe('navigationScrollAction', () => {
  const action = (
    trusted: boolean, fromPath: string, toPath: string,
    hash = '', state: unknown = null,
  ) => navigationScrollAction(trusted, fromPath, toPath, hash, state, PAGE);

  it('Back из тайтла в каталог с состоянием восстанавливает место', () => {
    expect(action(true, '/anime/:shikimoriId', '/', '', saved)).toBe('restore');
  });

  it('прямая навигация и меню в каталог открываются сверху', () => {
    // Меню/логотип/ссылка «Каталог» — синтетический popstate push-навигации.
    expect(action(false, '/anime/:shikimoriId', '/')).toBe('top');
    // Меню на той же странице каталога — тоже сверху, даже с состоянием.
    expect(action(false, '/', '/', '', saved)).toBe('top');
    // Back в каталог без сохранённого состояния — сверху.
    expect(action(true, '/schedule', '/')).toBe('top');
  });

  it('якоря отзывов и комментариев не ломаются', () => {
    // Back к якорю тайтла: позицию возвращает браузер, мы не трогаем.
    expect(action(true, '/anime/:shikimoriId', '/anime/:shikimoriId', '#reviews')).toBe('keep');
    expect(action(true, '/', '/anime/:shikimoriId', '#comments')).toBe('keep');
    // Прямая ссылка с якорем с другой страницы: сверху, затем тайтл
    // сам доводит прокрутку до раздела.
    expect(action(false, '/feed', '/anime/:shikimoriId', '#reviews')).toBe('top');
  });

  it('остальные переходы сохраняют прежнее поведение', () => {
    expect(action(true, '/', '/schedule')).toBe('top');
    expect(action(true, '/feed', '/feed')).toBe('keep');
  });
});
