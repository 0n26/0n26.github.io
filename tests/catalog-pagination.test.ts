import { describe, expect, it } from 'vitest';
import {
  catalogCountLabel, catalogFirstRowCount, catalogLoadMoreAriaLabel, catalogLoadMoreLabel,
  catalogNextPageSize, catalogShownLabel, formatCatalogCount,
} from '../src/app/catalog-pagination';

describe('catalog-pagination', () => {
  it('числа форматируются с разделителями тысяч', () => {
    expect(formatCatalogCount(24528)).toBe('24\u00a0528');
    expect(formatCatalogCount(60)).toBe('60');
    expect(formatCatalogCount(0)).toBe('0');
  });

  it('кнопка обещает только следующую порцию, а не весь остаток', () => {
    expect(catalogLoadMoreLabel(60, 24528, 60)).toBe('Загрузить ещё 60');
    expect(catalogLoadMoreLabel(120, 24528, 60)).toBe('Загрузить ещё 60');
    expect(catalogShownLabel(60, 24528)).toBe('Показано 60 из 24\u00a0528');
    expect(catalogShownLabel(120, 24528)).toBe('Показано 120 из 24\u00a0528');
  });

  it('у хвоста списка порция честно меньше, в конце кнопки нет', () => {
    expect(catalogNextPageSize(24480, 24528, 60)).toBe(48);
    expect(catalogLoadMoreLabel(24480, 24528, 60)).toBe('Загрузить ещё 48');
    expect(catalogLoadMoreLabel(24528, 24528, 60)).toBeNull();
    expect(catalogLoadMoreAriaLabel(24528, 24528, 60)).toBeNull();
    expect(catalogShownLabel(24528, 24528)).toBe('Показано 24\u00a0528 из 24\u00a0528');
  });

  it('доступное имя называет действие и порцию с правильным словом', () => {
    expect(catalogLoadMoreAriaLabel(60, 24528, 60)).toBe('Загрузить ещё 60 тайтлов');
    expect(catalogLoadMoreAriaLabel(59, 60, 60)).toBe('Загрузить ещё 1 тайтл');
    expect(catalogLoadMoreAriaLabel(57, 60, 60)).toBe('Загрузить ещё 3 тайтла');
  });

  it('счётчик различает каталог и выдачу по фильтрам', () => {
    expect(catalogCountLabel(24528, 24528, false))
      .toBe('Тайтлов в каталоге: 24\u00a0528');
    expect(catalogCountLabel(61, 24528, true))
      .toBe('Подходит по фильтрам: 61 из 24\u00a0528 в каталоге');
    // Постраничный путь без снимка: общий размер неизвестен, не выдумываем.
    expect(catalogCountLabel(61, null, true)).toBe('Подходит по фильтрам: 61');
    expect(catalogCountLabel(24528, null, false))
      .toBe('Тайтлов в каталоге: 24\u00a0528');
    // Фильтр пропустил всё: без бессмысленного «из того же числа».
    expect(catalogCountLabel(100, 100, true)).toBe('Подходит по фильтрам: 100');
  });

  it('неточный итог пресета в постраничном пути подписан верхней границей', () => {
    expect(catalogCountLabel(120, null, true, true))
      .toBe('Подходит по фильтрам: не больше 120');
    expect(catalogShownLabel(55, 120, true)).toBe('Показано 55 из не более 120');
    // Все страницы загружены: итог точен, подписи обычные.
    expect(catalogCountLabel(118, null, true, false))
      .toBe('Подходит по фильтрам: 118');
    expect(catalogShownLabel(118, 118, false)).toBe('Показано 118 из 118');
  });

  it('фильтр с малым набором: числа относятся к набору, а не каталогу', () => {
    expect(catalogShownLabel(60, 61)).toBe('Показано 60 из 61');
    expect(catalogLoadMoreLabel(60, 61, 60)).toBe('Загрузить ещё 1');
    expect(catalogShownLabel(5, 5)).toBe('Показано 5 из 5');
    expect(catalogLoadMoreLabel(5, 5, 60)).toBeNull();
  });
});

describe('catalogFirstRowCount', () => {
  it('первый ряд по ширинам: телефон, планшет, десктоп', () => {
    expect(catalogFirstRowCount(320)).toBe(2);
    expect(catalogFirstRowCount(390)).toBe(2);
    expect(catalogFirstRowCount(768)).toBe(5);
    expect(catalogFirstRowCount(1024)).toBe(5);
    expect(catalogFirstRowCount(1366)).toBe(6);
    expect(catalogFirstRowCount(1920)).toBe(9);
    expect(catalogFirstRowCount(2560)).toBe(10);
  });
});
