import { expect, it } from 'vitest';
import {
  createAnimeLib, createHentaiLib, createLibSocialSource, createMangaLib, createRanobeLib, createSlashLib,
  type LibSocialKey,
} from '../../../src/sources/libsocial/index';
import { isReadableSource } from '../../../src/sources/source';

const signal = new AbortController().signal;

interface Call {
  url: string;
  init?: RequestInit;
}

function mockFetch(handler: (url: string) => Response) {
  const calls: Call[] = [];
  const fetcher = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url);
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

function headersOf(call: Call): Record<string, string> {
  return (call.init?.headers ?? {}) as Record<string, string>;
}

const emptyCatalog = () => Response.json({
  data: [],
  meta: { current_page: 1, has_next_page: false },
});

it('sends Site-Id and the site Referer for every LibSocial site', async () => {
  const expected: Record<LibSocialKey, [string, string]> = {
    animelib: ['5', 'https://animelib.org/'],
    mangalib: ['1', 'https://mangalib.me/'],
    slashlib: ['2', 'https://slashlib.me/'],
    ranobelib: ['3', 'https://ranobelib.me/'],
    hentailib: ['4', 'https://hentailib.me/'],
  };
  for (const key of Object.keys(expected) as LibSocialKey[]) {
    const { calls, fetcher } = mockFetch(emptyCatalog);
    const source = createLibSocialSource(key, fetcher);
    await source.getCatalog('test', 1, signal);
    const [siteId, referer] = expected[key];
    expect(headersOf(calls[0])['Site-Id'], key).toBe(siteId);
    expect(headersOf(calls[0]).Referer, key).toBe(referer);
    expect(calls[0].url).toContain('api.cdnlibs.org/api/');
    if (key !== 'animelib') expect(calls[0].url).toContain('site_id%5B%5D=' + siteId);
  }
});

it('exposes a readable source only for manga and ranobe sites', () => {
  const never = (async () => new Response(null, { status: 500 })) as unknown as typeof fetch;
  expect(isReadableSource(createAnimeLib(never))).toBe(false);
  expect(isReadableSource(createMangaLib(never))).toBe(true);
  expect(isReadableSource(createSlashLib(never))).toBe(true);
  expect(isReadableSource(createRanobeLib(never))).toBe(true);
  expect(isReadableSource(createHentaiLib(never))).toBe(true);
  expect(createMangaLib(never).kind).toBe('manga');
  expect(createRanobeLib(never).kind).toBe('ranobe');
});

it('normalizes manga catalog entries and derives pagination from has_next_page', async () => {
  const { fetcher } = mockFetch(() => Response.json({
    data: [{
      id: 206,
      name: 'One Piece',
      rus_name: 'Ван Пис',
      eng_name: 'One Piece',
      slug: 'one-piece',
      slug_url: '206--one-piece',
      cover: { default: 'http://cover.cdnlibs.org/evil.jpg', thumbnail: 'https://cover.cdnlibs.org/uploads/cover/one-piece/cover/x_thumb.jpg' },
      ageRestriction: { label: '16+' },
      type: { label: 'Манга' },
      status: { label: 'Онгоинг' },
      releaseDateString: '1997 г.',
    }, {
      id: 207,
      rus_name: 'Плохая обложка',
      slug_url: '207--bad-cover',
      cover: { default: 'https://user:pass@cover.cdnlibs.org/x.jpg' },
    }],
    meta: { current_page: 2, has_next_page: true },
  }));
  const source = createMangaLib(fetcher);
  const result = await source.getCatalog('one piece', 2, signal);
  expect(result.page).toBe(2);
  expect(result.totalPages).toBe(3);
  expect(result.items[0]).toMatchObject({
    alias: '206--one-piece',
    name: 'Ван Пис',
    alternateName: 'One Piece',
    poster: 'https://cover.cdnlibs.org/uploads/cover/one-piece/cover/x_thumb.jpg',
    year: 1997,
    ageRating: '16+',
    publishStatus: 'Онгоинг',
    type: 'Манга',
    id: 206,
  });
  expect(result.items[1].poster).toBeUndefined();
});

it('extracts summary text and genres for a manga title', async () => {
  const { fetcher } = mockFetch(() => Response.json({
    data: {
      id: 206,
      name: 'One Piece',
      rus_name: 'Ван Пис',
      slug: 'one-piece',
      slug_url: '206--one-piece',
      genres: [{ name: 'Боевик' }, { name: 'Фэнтези' }],
      summary: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Первый абзац.' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Второй абзац.' }] },
        ],
      },
    },
  }));
  const title = await createMangaLib(fetcher).getTitle('206--one-piece', signal);
  expect(title?.description).toBe('Первый абзац.\n\nВторой абзац.');
  expect(title?.genres).toEqual(['Боевик', 'Фэнтези']);
  expect(title?.episodes).toEqual([]);
});

it('returns null for a missing title and rejects network failures', async () => {
  const missing = mockFetch(() => new Response(null, { status: 404 }));
  await expect(createMangaLib(missing.fetcher).getTitle('206--one-piece', signal)).resolves.toBeNull();
  const broken = mockFetch(() => new Response(null, { status: 503 }));
  await expect(createMangaLib(broken.fetcher).getTitle('206--one-piece', signal)).rejects.toThrow('HTTP 503');
  const invalid = mockFetch(emptyCatalog);
  await expect(createMangaLib(invalid.fetcher).getTitle('../evil', signal)).resolves.toBeNull();
  expect(invalid.calls).toHaveLength(0);
});

it('maps chapter branches with team labels', async () => {
  const { fetcher } = mockFetch(() => Response.json({
    data: [{
      volume: '1',
      number: '1',
      number_secondary: '1',
      name: 'Глава первая',
      branches: [
        { branch_id: 42, teams: [{ name: 'Команда А' }] },
        { branch_id: null, teams: [] },
      ],
    }],
  }));
  const chapters = await createMangaLib(fetcher).getChapters('206--one-piece', signal);
  expect(chapters).toEqual([{
    volume: '1',
    number: '1',
    numberSecondary: '1',
    name: 'Глава первая',
    branches: [
      { id: '42', label: 'Команда А' },
      { id: null, label: 'Основной перевод' },
    ],
  }]);
});

it('joins manga pages against the compress image server from constants', async () => {
  const { calls, fetcher } = mockFetch((url) => {
    if (url.includes('/constants')) {
      return Response.json({
        data: {
          imageServers: [
            { id: 'main', url: 'https://img2.imglib.info', site_ids: [1, 3] },
            { id: 'compress', url: 'https://img3.cdnlibs.org', site_ids: [1, 3] },
            { id: 'compress', url: 'https://img3.hentaicdn.org', site_ids: [2] },
          ],
        },
      });
    }
    return Response.json({
      data: {
        volume: '1',
        number: '1',
        branch_id: null,
        pages: [
          { slug: 2, url: '//manga/one-piece/chapters/1/02.jpg', width: 100, height: 200 },
          { slug: 1, url: '//manga/one-piece/chapters/1/01.jpg', width: 100, height: 150 },
          { slug: 3, url: 'https://evil.example/page.jpg' },
        ],
      },
    });
  });
  const chapter = await createMangaLib(fetcher).getChapter('206--one-piece', { volume: '1', number: '1', branchId: null }, signal);
  expect(chapter?.blocks).toEqual([
    { type: 'image', url: 'https://img3.cdnlibs.org/manga/one-piece/chapters/1/01.jpg', width: 100, height: 150 },
    { type: 'image', url: 'https://img3.cdnlibs.org/manga/one-piece/chapters/1/02.jpg', width: 100, height: 200 },
  ]);
  expect(calls.some((call) => call.url.includes('branch_id'))).toBe(false);
});

it('falls back to the known image server when constants is unavailable', async () => {
  const { fetcher } = mockFetch((url) => url.includes('/constants')
    ? new Response(null, { status: 503 })
    : Response.json({
      data: { volume: '1', number: '1', pages: [{ slug: 1, url: '//manga/x/chapters/1/01.jpg' }] },
    }));
  const chapter = await createMangaLib(fetcher).getChapter('206--one-piece', { volume: '1', number: '1', branchId: null }, signal);
  expect(chapter?.blocks).toEqual([
    { type: 'image', url: 'https://img3.cdnlibs.org/manga/x/chapters/1/01.jpg' },
  ]);
});

it('converts ranobe HTML into safe text and image blocks', async () => {
  const { fetcher } = mockFetch(() => Response.json({
    data: {
      volume: '1',
      number: '2',
      content: '<script>steal()</script>'
        + '<p>Первая <b>строка</b> &amp; ещё</p>'
        + '<img src="https://ranobelib.me/uploads/ranobe/x/1.jpg">'
        + '<p onclick="evil()">Вторая строка</p>'
        + '<img src="https://evil.example/track.jpg">',
    },
  }));
  const chapter = await createRanobeLib(fetcher).getChapter('117--x', { volume: '1', number: '2', branchId: null }, signal);
  expect(chapter?.blocks).toEqual([
    { type: 'text', text: 'Первая строка & ещё' },
    { type: 'image', url: 'https://ranobelib.me/uploads/ranobe/x/1.jpg' },
    { type: 'text', text: 'Вторая строка' },
  ]);
});

it('loads AnimeLIB episodes and maps direct streams plus a Kodik embed on demand', async () => {
  const { fetcher } = mockFetch((url) => {
    if (url.includes('/episodes/101')) {
      return Response.json({
        data: {
          players: [
            {
              player: 'Kodik',
              src: '//kodikplayer.com/seria/1331419/abc/720p',
            },
            {
              player: 'CDN',
              video: {
                quality: [
                  { quality: 720, href: 'https://cdn.example-video.net/e1/720/video.mp4' },
                  { quality: 480, href: 'https://cdn.example-video.net/e1/480/video.mp4' },
                ],
              },
            },
          ],
        },
      });
    }
    if (url.includes('/episodes?anime_id=12')) {
      return Response.json({
        data: [
          { id: 101, name: 'Серия 1', number: '1', item_number: 1 },
          { id: 102, name: 'Серия 2', number: '2', item_number: 2 },
        ],
      });
    }
    return Response.json({
      data: {
        id: 12,
        name: 'ONE PIECE',
        rus_name: 'Ван-Пис',
        slug: 'one-piece-anime',
        slug_url: '12--one-piece-anime',
        shikimori_href: 'https://shiki.one/animes/21',
        summary: 'Экипаж пиратов отправляется в море.',
      },
    });
  });
  const source = createAnimeLib(fetcher);
  const title = await source.getTitle('12--one-piece-anime', signal);
  expect(title?.shikimoriId).toBe(21);
  expect(title?.description).toBe('Экипаж пиратов отправляется в море.');
  expect(title?.episodesTotal).toBe(2);
  expect(title?.episodes).toMatchObject([
    { id: '101', number: 1, name: 'Серия 1', streams: [] },
    { id: '102', number: 2, streams: [] },
  ]);
  const sources = await source.getEpisodeSources!('101', signal);
  expect(sources.embedUrl).toBe('https://kodikplayer.com/seria/1331419/abc/720p');
  expect(sources.streams).toEqual([
    { quality: 720, url: 'https://cdn.example-video.net/e1/720/video.mp4' },
    { quality: 480, url: 'https://cdn.example-video.net/e1/480/video.mp4' },
  ]);
});