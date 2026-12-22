// Contributors AnHub: только реальные люди, без ботов и служебных аккаунтов.
// Живые цифры отдаёт backend-агрегат /api/contributors (GitHub stats/pulls
// сайта и backend, кэш 6 часов). Встроенный снимок ниже — fallback на
// 22 декабря 2026 года, если агрегат недоступен; дата показывается честно.
import { apiRequest } from './api';

export interface Contributor {
  login: string;
  profileUrl: string;
  avatarUrl: string;
  /** Коммиты в main сайта и backend суммарно. */
  commits: number;
  /** Слитые pull request в обоих репозиториях. */
  mergedPullRequests: number;
  linesAdded: number;
  linesDeleted: number;
}

export const CONTRIBUTORS_SNAPSHOT_DATE = '22 декабря 2026';
export const CONTRIBUTORS_SNAPSHOT_UPDATED_AT = '2026-12-22T16:20:00.000Z';

export const CONTRIBUTORS: readonly Contributor[] = [
  {
    login: '0n26',
    profileUrl: 'https://github.com/0n26',
    avatarUrl: 'https://avatars.githubusercontent.com/u/24767863?v=4&s=128',
    commits: 296,
    mergedPullRequests: 264,
    linesAdded: 139882,
    linesDeleted: 32677,
  },
  {
    login: 'AmenixF3SL',
    profileUrl: 'https://github.com/AmenixF3SL',
    avatarUrl: 'https://avatars.githubusercontent.com/u/155732606?v=4&s=128',
    commits: 6,
    mergedPullRequests: 6,
    linesAdded: 2372,
    linesDeleted: 217,
  },
];

export interface ContributorTotals {
  commits: number;
  mergedPullRequests: number;
  linesAdded: number;
  linesDeleted: number;
}

export function contributorTotals(
  contributors: readonly Contributor[] = CONTRIBUTORS,
): ContributorTotals {
  return contributors.reduce<ContributorTotals>(
    (totals, contributor) => ({
      commits: totals.commits + contributor.commits,
      mergedPullRequests: totals.mergedPullRequests + contributor.mergedPullRequests,
      linesAdded: totals.linesAdded + contributor.linesAdded,
      linesDeleted: totals.linesDeleted + contributor.linesDeleted,
    }),
    { commits: 0, mergedPullRequests: 0, linesAdded: 0, linesDeleted: 0 },
  );
}

/** Доля коммитов участника в процентах, один знак после запятой. */
export function commitSharePercent(
  contributor: Contributor,
  totals: ContributorTotals = contributorTotals(),
): number {
  if (totals.commits === 0) return 0;
  return Math.round((contributor.commits / totals.commits) * 1000) / 10;
}

const numberFormat = new Intl.NumberFormat('ru-RU');

/** 127015 → «127 015» с неразрывными пробелами русской локали. */
export function formatCount(value: number): string {
  return numberFormat.format(value);
}


export interface ContributorsData {
  contributors: Contributor[];
  totals: ContributorTotals;
  updatedAt: string;
  source: 'live' | 'cache' | 'fallback';
  stale: boolean;
}

export const CONTRIBUTORS_FALLBACK: ContributorsData = {
  contributors: [...CONTRIBUTORS],
  totals: contributorTotals(),
  updatedAt: CONTRIBUTORS_SNAPSHOT_UPDATED_AT,
  source: 'fallback',
  stale: true,
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

/** Битый или пустой агрегат не заменяет fallback выдуманными цифрами. */
export function normalizeContributors(raw: unknown): ContributorsData | null {
  const root = record(raw);
  const contributors: Contributor[] = [];
  for (const item of Array.isArray(root.contributors) ? root.contributors : []) {
    const row = record(item);
    const login = typeof row.login === 'string' ? row.login : '';
    const commits = count(row.commits);
    const mergedPullRequests = count(row.mergedPullRequests);
    const linesAdded = count(row.linesAdded);
    const linesDeleted = count(row.linesDeleted);
    if (!login || /\[bot\]$/i.test(login) || commits === null
      || mergedPullRequests === null || mergedPullRequests < 1
      || linesAdded === null || linesDeleted === null) continue;
    contributors.push({
      login,
      profileUrl: typeof row.profileUrl === 'string' && row.profileUrl
        ? row.profileUrl : `https://github.com/${login}`,
      avatarUrl: typeof row.avatarUrl === 'string' ? row.avatarUrl : '',
      commits,
      mergedPullRequests,
      linesAdded,
      linesDeleted,
    });
  }
  if (contributors.length === 0) return null;
  contributors.sort((a, b) => b.commits - a.commits || a.login.localeCompare(b.login));
  const totalsRaw = record(root.totals);
  const computed = contributorTotals(contributors);
  const source = root.source === 'live' || root.source === 'cache'
    ? root.source
    : 'fallback';
  return {
    contributors,
    totals: {
      commits: count(totalsRaw.commits) ?? computed.commits,
      mergedPullRequests: count(totalsRaw.mergedPullRequests)
        ?? computed.mergedPullRequests,
      linesAdded: count(totalsRaw.linesAdded) ?? computed.linesAdded,
      linesDeleted: count(totalsRaw.linesDeleted) ?? computed.linesDeleted,
    },
    updatedAt: typeof root.updatedAt === 'string' && root.updatedAt
      ? root.updatedAt
      : CONTRIBUTORS_SNAPSHOT_UPDATED_AT,
    source,
    stale: root.stale === true || source === 'fallback',
  };
}

export async function fetchContributors(): Promise<ContributorsData> {
  try {
    const data = normalizeContributors(
      await apiRequest<unknown>('/api/contributors', { timeoutMs: 15_000 }),
    );
    return data ?? CONTRIBUTORS_FALLBACK;
  } catch {
    return CONTRIBUTORS_FALLBACK;
  }
}

export function contributorsUpdatedLabel(data: ContributorsData): string {
  const date = new Date(data.updatedAt);
  const formatted = Number.isNaN(date.getTime())
    ? CONTRIBUTORS_SNAPSHOT_DATE
    : new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: 'long', year: 'numeric',
    }).format(date);
  return data.source === 'fallback'
    ? `снимок на ${formatted}`
    : `обновлено ${formatted}${data.stale ? ', показаны последние успешные данные' : ''}`;
}
