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

  it('preview: build без Cloudflare секретов, deploy без checkout PR', () => {
    const ci = workflowText().find(({ name }) => name === 'ci.yml')!.text;
    // Секция job: от `  <id>:` до следующей job того же уровня.
    const job = (id: string): string => {
      const start = ci.indexOf(`\n  ${id}:\n`);
      expect(start, id).toBeGreaterThanOrEqual(0);
      const rest = ci.slice(start + 1);
      const next = rest.search(/\n  [a-z][a-z0-9-]*:\n/);
      return next === -1 ? rest : rest.slice(0, next);
    };

    // Build исполняет код PR: никаких секретов и environment,
    // сборка уезжает артефактом.
    const build = job('preview-build');
    expect(build).not.toContain('CLOUDFLARE_');
    expect(build).not.toContain('secrets.');
    expect(build).not.toContain('environment:');
    expect(build).toContain('actions/upload-artifact@');
    expect(build).toContain('path: .cloudflare-dist');
    expect(build).toContain("needs.changes.outputs.site == 'true'");

    // Deploy держит секреты environment, но код PR не скачивает:
    // только артефакт сборки и wrangler.
    const deploy = job('preview-deploy');
    expect(deploy).not.toContain('actions/checkout@');
    expect(deploy).toContain('actions/download-artifact@');
    expect(deploy).toContain('name: cloudflare-preview');
    expect(deploy).toContain('secrets.CLOUDFLARE_API_TOKEN');
    expect(deploy).toContain('secrets.CLOUDFLARE_ACCOUNT_ID');
    expect(deploy).toContain('wrangler@4.176.0 pages deploy .cloudflare-dist');
    expect(deploy).toContain('group: preview-beta');
    // Чек preview обязательный в защите main: имя deploy job не менять.
    expect(deploy).toContain('name: preview');
    expect(deploy).toContain("needs.changes.outputs.site == 'true'");

    // Авто-merge ждёт deploy, но законно skipped preview
    // (PR без изменений сайта) merge не блокирует.
    const merge = job('auto-merge');
    expect(merge).toContain('preview-deploy');
    expect(merge).toContain(
      "(needs.preview-deploy.result == 'success' || needs.preview-deploy.result == 'skipped')",
    );
    expect(merge).toContain(
      "(needs.preview-build.result == 'success' || needs.preview-build.result == 'skipped')",
    );
  });

  it('зеркала: одна сборка, детерминированный builtAt, smoke сравнивает манифесты', () => {
    const pages = workflowText().find(({ name }) => name === 'pages.yml')!.text;
    // Обе сборки зеркал получают один buildId и epoch коммита релиза:
    // манифесты обязаны совпасть байт-в-байт, а не только версией.
    expect(pages.match(/ANHUB_BUILD_ID: \$\{\{ needs\.release\.outputs\.sha \}\}/g))
      .toHaveLength(2);
    expect(pages.match(/SOURCE_DATE_EPOCH: \$\{\{ needs\.release\.outputs\.epoch \}\}/g))
      .toHaveLength(2);
    expect(pages).toContain('cmp -s /tmp/manifest-pages.json /tmp/manifest-github.json');
    expect(pages).toContain('mirror manifests identical');
  });

  it('none без сайта не собирает beta, квота сборок под предупреждением', () => {
    const ci = workflowText().find(({ name }) => name === 'ci.yml')!.text;
    const pages = workflowText().find(({ name }) => name === 'pages.yml')!.text;
    // Preview существует только для PR, меняющих сайт: служебный PR
    // сборку Pages не тратит и подпись beta не сдвигает.
    expect(ci.match(/needs\.changes\.outputs\.site == 'true'/g)).toHaveLength(2);
    // Production-зеркала служебный push тоже не пересобирает.
    for (const path of ["'docs/**'", "'.github/**'", "'tests/**'", "'scripts/**'"]) {
      expect(pages).toContain(path);
    }
    expect(ci).toContain('Warn when the Pages build budget runs low');
    expect(ci).toContain('budget 500, warn at 400');
  });

  it('switch-over: merge production не трогает, старая система только по переключателю', () => {
    const pages = workflowText().find(({ name }) => name === 'pages.yml')!.text;
    // Режим решает файл и переключатель отката, неизвестное значение
    // останавливает workflow в release-mode.mjs, а не выбирает систему.
    expect(pages).toContain('ANHUB_RELEASE_MODE: ${{ vars.ANHUB_RELEASE_MODE }}');
    expect(pages).toContain('node scripts/release-mode.mjs');
    // Старый выпуск на merge — только явный legacy.
    expect(pages).toContain("needs.mode.outputs.mode == 'legacy'");
    // В режиме train push даёт только ledger накопления без деплоя.
    const accumulation = pages.slice(
      pages.indexOf('\n  accumulation:\n'),
      pages.indexOf('\n  release:\n'),
    );
    expect(accumulation).toContain("needs.mode.outputs.mode == 'train'");
    expect(accumulation).toContain('release-shadow.mjs');
    expect(accumulation).not.toContain('release.mjs publish');
    expect(accumulation).not.toContain('pages deploy');
    expect(accumulation).not.toContain('secrets.');
    const config = JSON.parse(readFileSync(join(root, 'release-mode.json'), 'utf8'));
    expect(config.mode).toBe('train');
    expect(config.cutover.baseTag).toMatch(/^v\d+\.\d+\.\d+$/);
  });

  it('setup-node по .nvmrc: файл есть в checkout каждой job', () => {
    // Retry 2.29.0: smoke делал sparse-checkout только scripts,
    // setup-node не нашёл .nvmrc и уронил job после деплоя обоих
    // зеркал; digest падал бы так же. Job с node-version-file
    // обязана либо делать полный checkout в корень, либо включать
    // .nvmrc в sparse-список корневого checkout.
    for (const { name, text } of workflowText()) {
      const jobs = text.split(/\n(?=  [a-z][a-z0-9-]*:\n)/);
      for (const job of jobs) {
        if (!job.includes('node-version-file: .nvmrc')) continue;
        const id = job.match(/^  ([a-z][a-z0-9-]*):/m)?.[1] ?? name;
        const checkouts = job
          .split(/\n(?=      - )/)
          .filter((step) => step.includes('actions/checkout@'));
        const nvmrcAtRoot = checkouts.some((step) =>
          !/^\s+path:/m.test(step) &&
          (!step.includes('sparse-checkout:') ||
            /^\s+\.nvmrc\s*$/m.test(step) ||
            step.includes('sparse-checkout: .nvmrc')));
        expect(nvmrcAtRoot, `${name} job ${id}`).toBe(true);
      }
    }
  });

  it('vitest берёт только функциональные тесты, e2e-скрипты вне прогона', () => {
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf8');
    expect(config).toContain("include: ['tests/**/*.test.{ts,mjs}']");
  });
});
