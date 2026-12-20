import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Правило проекта: GitHub Actions проверяет только функционал
// (типы, unit/интеграционные тесты, сборка). UI-тесты в CI не
// запускаем и браузер для них не устанавливаем; фокус-тесты —
// локальный инструмент разработчика. Этот тест не даёт вернуть
// UI-прогон в workflow при слиянии веток конвейера.
const root = fileURLToPath(new URL('..', import.meta.url));
const workflowsDir = join(root, '.github', 'workflows');

function workflowText(): { name: string; text: string }[] {
  return readdirSync(workflowsDir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => ({
      name,
      // Комментарии не исполняются: правило можно описывать словами.
      text: readFileSync(join(workflowsDir, name), 'utf8')
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('#'))
        .join('\n'),
    }));
}

describe('CI: только функциональные проверки', () => {
  it('ни один workflow не ставит браузер и не запускает UI-тесты', () => {
    const banned = /playwright|chromium|test:focus|focus\.e2e|catalog-cache\.e2e/i;
    for (const { name, text } of workflowText()) {
      expect(text, name).not.toMatch(banned);
    }
  });

  it('verify запускает функциональный check: типы, тесты, сборка', () => {
    const ci = workflowText().find(({ name }) => name === 'ci.yml');
    expect(ci).toBeDefined();
    expect(ci!.text).toContain('npm run check');
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.scripts.check).toBe(
      'npm run typecheck && npm test && npm run build',
    );
    expect(pkg.scripts.test).toBe('vitest run');
    expect(pkg.scripts.check).not.toMatch(/e2e|focus/);
  });

  it('vitest берёт только функциональные тесты, e2e-скрипты вне прогона', () => {
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf8');
    expect(config).toContain("include: ['tests/**/*.test.{ts,mjs}']");
  });
});
