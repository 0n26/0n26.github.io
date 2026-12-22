import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// Экран загрузки живёт inline в оболочке: первый кадр до JS, офлайн из
// precache и без роста главного чанка. Тест сторожит именно этот контракт,
// а не точную вёрстку знака.
describe('экран загрузки при запуске', () => {
  it('inline splash стоит до module script и не тянет внешних файлов', () => {
    const splash = html.indexOf('id="anhub-boot"');
    const moduleScript = html.indexOf('<script type="module"');
    expect(splash).toBeGreaterThan(-1);
    expect(splash).toBeLessThan(moduleScript);
    expect(html).toContain('class="anhub-boot-moon"');
    expect(html).toContain('class="anhub-boot-play"');
    expect(html).not.toMatch(/anhub-boot[^>]*(?:src|href)=/);
  });

  it('фон и theme-color следуют выбранной теме', () => {
    expect(html).toContain("localStorage.getItem('anhub-theme')");
    expect(html).toContain("dark ? '#101014' : '#FAFAF8'");
    expect(html).toContain('html.dark #anhub-boot');
    expect(html).toContain('id="anhub-theme-color"');
  });

  it('уходит по готовности интерфейса с fade 180 мс и без перехвата кликов', () => {
    expect(html).toContain('transition: opacity 180ms cubic-bezier(.22, 1, .36, 1)');
    expect(html).toContain('#anhub-boot.is-leaving { opacity: 0; pointer-events: none; }');
    expect(html).toContain('app.childElementCount > 0');
    expect(html).toContain('observer.observe(app, { childList: true })');
  });

  it('через 12 секунд или при падении module script показывает обновление', () => {
    expect(html).toContain('window.setTimeout(showError, 12000)');
    expect(html).toContain('Не удалось загрузить AnHub');
    expect(html).toContain('>Обновить</button>');
    expect(html).toContain("target.tagName === 'SCRIPT'");
    expect(html).toContain('window.location.reload()');
  });

  it('доступность, reduced motion и скрытая вкладка без задержки', () => {
    expect(html).toContain('role="status" aria-label="Загружается AnHub"');
    expect(html).toContain('@media (prefers-reduced-motion: reduce)');
    expect(html).toContain("document.visibilityState !== 'visible'");
    expect(html).toContain("event.key === 'Escape'");
    expect(html).toContain('min-height: 44px');
  });
});
