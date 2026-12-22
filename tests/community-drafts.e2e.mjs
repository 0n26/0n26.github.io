// Локальный e2e черновиков обсуждения (в CI не запускается): ввод в
// формы отзыва, комментария и ответов, уход на другой тайтл и возврат,
// отмена с подтверждением, отправка, битый JSON, выход и смена аккаунта
// в соседней вкладке (гость и другой участник чужой черновик не видят).
// Gateway замокан, сессия подставлена.
// Запуск: npm run build && node tests/community-drafts.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4177';
const TITLE_ID = 52991;
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};

function chromiumExe() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден в ~/.cache/ms-playwright, задайте CHROMIUM_EXE');
}

const me = { id: 'u1', username: 'member', displayName: 'Участник', avatarUrl: null, role: 'member' };
const friend = { id: 'u2', username: 'friend', displayName: 'Друг', avatarUrl: null, role: 'member' };
const anya = { id: 'u3', username: 'anya', displayName: 'Аня', avatarUrl: null, role: 'member' };
const title = (id) => ({
  shikimoriId: id,
  titles: { ru: id === TITLE_ID ? 'Фрирен' : 'Другой тайтл', en: 'Title', original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9,
  status: 'released', episodes: 12, episodesAired: 12, nextEpisodeAt: null,
  description: 'Описание тайтла для проверки черновиков обсуждения.',
  releases: [], voices: [],
});

let myReview = null;
let comments = [
  { id: 'c1', author: friend, body: 'Первый комментарий', spoiler: false, createdAt: '2026-12-19T10:00:00Z', mine: false },
  { id: 'c2', author: anya, body: 'Второй комментарий', spoiler: false, createdAt: '2026-12-19T11:00:00Z', mine: false },
];
let replies = [
  { id: 'm1', author: friend, body: 'Ответ в ветке отзыва', spoiler: false, createdAt: '2026-12-19T10:30:00Z', mine: false },
];
let createdSeq = 0;

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4177', '--strictPort'], {
  stdio: 'pipe',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 }, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((user) => {
    // Сеем сессию один раз на вкладку: после выхода в соседней вкладке
    // перезагрузка должна остаться гостевой, а не воскресить вход.
    if (!sessionStorage.getItem('e2e.seeded')) {
      sessionStorage.setItem('e2e.seeded', '1');
      if (!localStorage.getItem('anhub.session')) {
        localStorage.setItem('anhub.session', JSON.stringify({
          sessionToken: 'e2e-token', user,
        }));
      }
    }
  }, me);
  await context.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
    });
    const body = () => JSON.parse(route.request().postData() ?? '{}');
    const authUser = route.request().headers().authorization === 'Bearer other-token'
      ? friend : me;
    if (url.pathname === '/api/me') return json({ user: authUser });
    if (url.pathname === '/api/auth/logout') return json({ ok: true });
    if (url.pathname === '/api/catalog/version') {
      return json({ version: 1, builtAt: null, total: 2, degraded: [] });
    }
    if (url.pathname === '/api/catalog/snapshot') {
      return json({
        version: 1, builtAt: null, total: 2, degraded: [],
        part: 0, parts: 1, items: [title(TITLE_ID), title(2)],
      });
    }
    if (url.pathname === '/api/catalog/index' || url.pathname === '/api/catalog/search') {
      return json({
        version: 1, builtAt: null, total: 2, limit: 60, offset: 0,
        items: [title(TITLE_ID), title(2)],
      });
    }
    const titleMatch = /^\/api\/catalog\/title\/(\d+)$/.exec(url.pathname);
    if (titleMatch) return json({ version: 1, title: title(Number(titleMatch[1])) });
    if (url.pathname.endsWith('/characters')) {
      return json({ status: 'empty', retryable: false, characters: [] });
    }
    if (url.pathname.endsWith('/community-summary')) {
      return json({
        titleId: TITLE_ID,
        reviews: { total: myReview ? 2 : 1, recommended: 1, notRecommended: myReview ? 1 : 0 },
        comments: { total: comments.length },
      });
    }
    if (url.pathname === `/api/social/titles/${TITLE_ID}/reviews`) {
      if (method === 'POST') {
        const input = body();
        myReview = {
          id: 'r-mine', author: me, recommended: input.recommended,
          body: input.body, spoiler: input.spoiler,
          createdAt: '2026-12-22T10:00:00Z',
          helpful: { count: 0, markedByMe: false }, repliesCount: 0, mine: true,
        };
        return json({ review: myReview });
      }
      return json({
        items: [{
          id: 'r1', author: friend, recommended: true,
          body: 'Отзыв друга о тайтле', spoiler: false,
          createdAt: '2026-12-19T10:00:00Z',
          helpful: { count: 2, markedByMe: false }, repliesCount: replies.length, mine: false,
        }],
        summary: { total: myReview ? 2 : 1, recommended: 1, notRecommended: myReview ? 1 : 0 },
        myReview: authUser.id === me.id ? myReview : null,
        nextCursor: null,
      });
    }
    if (url.pathname === `/api/social/titles/${TITLE_ID}/reviews/r1/replies`) {
      if (method === 'POST') {
        const input = body();
        createdSeq += 1;
        const created = {
          id: `m-mine-${createdSeq}`, author: me, body: input.body,
          spoiler: input.spoiler, replyToId: input.replyToId ?? null,
          createdAt: '2026-12-22T11:00:00Z', mine: true,
        };
        replies = [...replies, created];
        return json({ reply: created });
      }
      return json({ items: replies, nextCursor: null });
    }
    if (url.pathname === `/api/social/titles/${TITLE_ID}/comments`) {
      if (method === 'POST') {
        const input = body();
        createdSeq += 1;
        const created = {
          id: `c-mine-${createdSeq}`, author: me, body: input.body,
          spoiler: input.spoiler, replyToId: input.replyToId ?? null,
          createdAt: '2026-12-22T11:00:00Z', mine: true,
        };
        comments = [created, ...comments];
        return json({ comment: created });
      }
      return json({ items: comments, nextCursor: null });
    }
    if (url.pathname.startsWith('/api/social/titles/')) {
      if (url.pathname.endsWith('/reviews')) {
        return json({
          items: [], summary: { total: 0, recommended: 0, notRecommended: 0 },
          myReview: null, nextCursor: null,
        });
      }
      if (url.pathname.endsWith('/comments')) return json({ items: [], nextCursor: null });
    }
    return json({ ok: true });
  });

  const draft = (key) => page.evaluate(
    (k) => sessionStorage.getItem(k), `anhub.communityDraft.${key}`,
  );
  const awayAndBack = async () => {
    await page.goto(`${BASE}/anime/2`, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="title-reviews"]').waitFor({ timeout: 10000 });
    await page.goBack({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="title-reviews"]').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="title-comments"]').waitFor({ timeout: 10000 });
  };

  // 1. Отзыв: ввод, уход на другой тайтл, возврат восстанавливает все поля.
  await page.goto(`${BASE}/anime/${TITLE_ID}`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="title-reviews"]').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Написать отзыв' }).first().click();
  const reviewForm = page.locator('#review-create-form');
  await reviewForm.locator('textarea').fill('Черновик длинного отзыва');
  await reviewForm.getByText('Не рекомендую').click();
  await reviewForm.locator('input[type="checkbox"]').check();
  await page.waitForFunction(
    () => sessionStorage.getItem('anhub.communityDraft.52991:review')?.includes('Черновик'),
    null, { timeout: 5000 },
  );
  check('review draft saved', (await draft('52991:review'))?.includes('"spoiler":true') ?? false,
    await draft('52991:review'));
  await awayAndBack();
  await page.getByRole('button', { name: 'Написать отзыв' }).first().click();
  check('review draft restored after navigation',
    (await reviewForm.locator('textarea').inputValue()) === 'Черновик длинного отзыва'
      && await reviewForm.locator('input[type="checkbox"]').isChecked()
      && await reviewForm.locator('input[type="radio"][value="no"]').isChecked());

  // 2. Отмена непустого требует подтверждения, «Оставить текст» ничего не теряет.
  await reviewForm.getByRole('button', { name: 'Отмена' }).click();
  await reviewForm.getByText('Удалить черновик отзыва?').waitFor({ timeout: 5000 });
  await reviewForm.getByRole('button', { name: 'Оставить текст' }).click();
  check('cancel confirmation keeps text',
    (await reviewForm.locator('textarea').inputValue()) === 'Черновик длинного отзыва');

  // 3. Скрытие формы черновик сохраняет, отправка очищает.
  await page.getByRole('button', { name: 'Скрыть форму' }).first().click();
  await page.getByRole('button', { name: 'Написать отзыв' }).first().click();
  check('hide and reopen keeps draft',
    (await reviewForm.locator('textarea').inputValue()) === 'Черновик длинного отзыва');
  await reviewForm.getByRole('button', { name: 'Опубликовать отзыв' }).click();
  await page.locator('li[data-review-id="r-mine"]').waitFor({ timeout: 10000 });
  check('submit clears review draft', (await draft('52991:review')) === null);

  // 4. Редактирование черновиком не перекрывается и черновик не создает.
  const myCard = page.locator('li[data-review-id="r-mine"]');
  await myCard.getByRole('button', { name: 'Редактировать свой отзыв' }).click();
  await myCard.locator('textarea').fill('Несохраненная правка');
  await myCard.getByRole('button', { name: 'Отмена' }).click();
  await myCard.getByText('Закрыть без сохранения изменений?').waitFor({ timeout: 5000 });
  await myCard.getByRole('button', { name: 'Да, закрыть' }).click();
  await myCard.getByRole('button', { name: 'Редактировать свой отзыв' }).click();
  check('edit is not overwritten by draft',
    (await myCard.locator('textarea').inputValue()) === 'Черновик длинного отзыва'
      && (await draft('52991:review')) === null);
  await myCard.getByRole('button', { name: 'Отмена' }).click();

  // 5. Комментарий: ввод, навигация, возврат, отправка очищает.
  await page.getByRole('button', { name: 'Написать комментарий' }).first().click();
  const commentForm = page.locator('#comment-create-form');
  await commentForm.locator('textarea').fill('Черновик комментария');
  await commentForm.locator('input[type="checkbox"]').check();
  await awayAndBack();
  await page.getByRole('button', { name: 'Написать комментарий' }).first().click();
  check('comment draft restored after navigation',
    (await commentForm.locator('textarea').inputValue()) === 'Черновик комментария'
      && await commentForm.locator('input[type="checkbox"]').isChecked());
  await commentForm.getByRole('button', { name: 'Отправить комментарий' }).click();
  await page.waitForFunction(
    () => sessionStorage.getItem('anhub.communityDraft.52991:comment') === null,
    null, { timeout: 5000 },
  );
  check('submit clears comment draft', true);

  // 6. Ответы разным родителям не смешиваются, отмена одного не трогает другой.
  const rowC1 = page.locator('[data-message-id="c1"]');
  const rowC2 = page.locator('[data-message-id="c2"]');
  await rowC1.getByRole('button', { name: 'Ответить участнику Друг' }).click();
  await rowC1.locator('textarea').fill('Ответ первому');
  await rowC2.getByRole('button', { name: 'Ответить участнику Аня' }).click();
  await rowC2.locator('textarea').fill('Ответ второму');
  await awayAndBack();
  await rowC1.getByRole('button', { name: 'Ответить участнику Друг' }).click();
  await rowC2.getByRole('button', { name: 'Ответить участнику Аня' }).click();
  check('reply drafts stay with their parents',
    (await rowC1.locator('textarea').inputValue()) === 'Ответ первому'
      && (await rowC2.locator('textarea').inputValue()) === 'Ответ второму');
  await rowC2.getByRole('button', { name: 'Отмена' }).click();
  await rowC2.getByText('Удалить черновик?').waitFor({ timeout: 5000 });
  await rowC2.getByRole('button', { name: 'Да, удалить' }).click();
  check('confirmed cancel clears only its draft',
    (await draft('52991:comment:c2')) === null
      && (await draft('52991:comment:c1'))?.includes('Ответ первому') === true);
  await rowC1.getByRole('button', { name: 'Отправить ответ' }).click();
  await page.waitForFunction(
    () => sessionStorage.getItem('anhub.communityDraft.52991:comment:c1') === null,
    null, { timeout: 5000 },
  );
  check('reply submit clears its draft', true);

  // 7. Ветка отзыва: черновик ветки и черновик ответа на сообщение различны.
  const friendCard = page.locator('li[data-review-id="r1"]');
  await friendCard.getByTestId('review-replies-toggle').click();
  const thread = page.locator('[data-testid="review-thread"]');
  await thread.getByRole('button', { name: 'Ответить в этой ветке…' }).click();
  await thread.locator('form textarea').first().fill('Черновик в ветку');
  const rowM1 = thread.locator('[data-message-id="m1"]');
  await rowM1.getByRole('button', { name: 'Ответить участнику Друг' }).click();
  await rowM1.locator('textarea').fill('Черновик ответа в ветке');
  await awayAndBack();
  await friendCard.getByTestId('review-replies-toggle').click();
  await thread.getByRole('button', { name: 'Ответить в этой ветке…' }).click();
  await rowM1.getByRole('button', { name: 'Ответить участнику Друг' }).click();
  const threadForm = thread.locator('form').filter({ hasText: 'Ответ в этой ветке' });
  check('review thread drafts restored separately',
    (await threadForm.locator('textarea').inputValue()) === 'Черновик в ветку'
      && (await rowM1.locator('textarea').inputValue()) === 'Черновик ответа в ветке');
  await threadForm.getByRole('button', { name: 'Отправить ответ' }).click();
  await page.waitForFunction(
    () => sessionStorage.getItem('anhub.communityDraft.52991:review-reply:r1') === null,
    null, { timeout: 5000 },
  );
  check('thread submit clears only thread draft',
    (await draft('52991:review-reply:r1:m1'))?.includes('Черновик ответа') === true
      && (await rowM1.locator('textarea').inputValue()) === 'Черновик ответа в ветке');

  // 8. Битый JSON форму не ломает, новый ввод перезаписывает запись.
  await page.evaluate(() => {
    sessionStorage.setItem('anhub.communityDraft.52991:comment', 'not json');
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('[data-testid="title-comments"]').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Написать комментарий' }).first().click();
  check('broken draft json opens empty form',
    (await commentForm.locator('textarea').inputValue()) === '');
  await commentForm.locator('textarea').fill('Черновик перед выходом');
  await page.waitForFunction(
    () => sessionStorage.getItem('anhub.communityDraft.52991:comment')
      ?.includes('перед выходом'),
    null, { timeout: 5000 },
  );
  check('typing overwrites broken draft', true);

  // 9. Мобильная ширина: форма и подтверждение отмены без переполнения.
  await page.setViewportSize({ width: 390, height: 844 });
  await commentForm.getByRole('button', { name: 'Отмена' }).click();
  await commentForm.getByText('Удалить черновик?').waitFor({ timeout: 5000 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  check('mobile cancel confirmation has no horizontal overflow', overflow <= 0,
    `overflow=${overflow}`);
  await commentForm.getByRole('button', { name: 'Оставить текст' }).click();
  await page.setViewportSize({ width: 1280, height: 900 });

  // 10. Две вкладки: выход в соседней чистит черновик и открытую форму
  // первой, гость после перезагрузки текста не видит и не восстанавливает.
  const page2 = await context.newPage();
  page2.on('pageerror', (e) => errors.push(e.message));
  await page2.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page2.getByTestId('user-menu-trigger').click();
  await page2.getByRole('menuitem', { name: 'Выйти' }).click();
  await page.waitForFunction(
    () => !localStorage.getItem('anhub.session')
      && Object.keys(sessionStorage)
        .every((key) => !key.startsWith('anhub.communityDraft.')),
    null, { timeout: 5000 },
  );
  await page.getByTestId('login-required').waitFor({ timeout: 10000 });
  check('logout in other tab clears draft and open form',
    !(await page.locator('body').innerText()).includes('Черновик перед выходом'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByTestId('login-required').waitFor({ timeout: 10000 });
  check('guest does not restore draft after reload',
    (await draft('52991:comment')) === null
      && !(await page.locator('body').innerText()).includes('Черновик перед выходом'));

  // 11. Смена аккаунта в соседней вкладке: черновик первого участника
  // очищается, открытая форма сбрасывается, второй участник после
  // перезагрузки открывает пустую форму. Чужая запись, подброшенная в
  // sessionStorage в обход очистки, чтением тоже не отдаётся.
  await page.evaluate((user) => {
    localStorage.setItem('anhub.session', JSON.stringify({
      sessionToken: 'e2e-token', user,
    }));
  }, me);
  await page.goto(`${BASE}/anime/${TITLE_ID}`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="title-comments"]').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Написать комментарий' }).first().click();
  await commentForm.locator('textarea').fill('Черновик первого участника');
  await page.waitForFunction(
    () => sessionStorage.getItem('anhub.communityDraft.52991:comment')
      ?.includes('"ownerId":"u1"'),
    null, { timeout: 5000 },
  );
  check('draft record is bound to owner', true, await draft('52991:comment'));
  await page2.evaluate((user) => {
    localStorage.setItem('anhub.session', JSON.stringify({
      sessionToken: 'other-token', user,
    }));
  }, friend);
  await page.waitForFunction(
    () => Object.keys(sessionStorage)
      .every((key) => !key.startsWith('anhub.communityDraft.')),
    null, { timeout: 5000 },
  );
  await page.waitForFunction(
    () => document.querySelector('#comment-create-form textarea')?.value === '',
    null, { timeout: 5000 },
  );
  check('account switch in other tab clears draft and open form',
    !(await page.locator('body').innerText()).includes('Черновик первого участника'));
  await page.evaluate(() => {
    sessionStorage.setItem('anhub.communityDraft.52991:comment', JSON.stringify({
      body: 'Подброшенный чужой черновик', spoiler: false, ownerId: 'u1',
    }));
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('[data-testid="title-comments"]').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Написать комментарий' }).first().click();
  check('other user does not restore foreign draft after reload',
    (await commentForm.locator('textarea').inputValue()) === ''
      && (await draft('52991:comment')) === null);

  // 12. Выход очищает все черновики и сессию.
  await commentForm.locator('textarea').fill('Черновик второго участника');
  await page.waitForFunction(
    () => sessionStorage.getItem('anhub.communityDraft.52991:comment')
      ?.includes('"ownerId":"u2"'),
    null, { timeout: 5000 },
  );
  await page.getByTestId('user-menu-trigger').click();
  await page.getByRole('menuitem', { name: 'Выйти' }).click();
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  await page.waitForFunction(
    () => Object.keys(sessionStorage)
      .every((key) => !key.startsWith('anhub.communityDraft.')),
    null, { timeout: 5000 },
  );
  const afterLogout = await page.evaluate(() => ({
    session: localStorage.getItem('anhub.session'),
    drafts: Object.keys(sessionStorage)
      .filter((key) => key.startsWith('anhub.communityDraft.')),
  }));
  check('logout clears drafts and session',
    afterLogout.session === null && afterLogout.drafts.length === 0,
    JSON.stringify(afterLogout));

  check('no page errors', errors.length === 0, errors.join('; '));
} finally {
  await browser?.close();
  preview.kill();
}
const failed = results.filter((ok) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
