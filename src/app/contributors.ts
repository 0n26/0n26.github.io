// Contributors AnHub: только реальные люди, без ботов и служебных аккаунтов.
// Цифры — снимок на 21 декабря 2026 года по веткам main обоих репозиториев
// проекта (сайт и backend): коммиты в main, слитые pull request и строки
// добавлено/удалено по этим коммитам. Автоматические коммиты релизов и CI
// в список не входят, поэтому сумма здесь меньше общей истории репозиториев.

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

export const CONTRIBUTORS_SNAPSHOT_DATE = '21 декабря 2026';

export const CONTRIBUTORS: readonly Contributor[] = [
  {
    login: '0n26',
    profileUrl: 'https://github.com/0n26',
    avatarUrl: 'https://avatars.githubusercontent.com/u/24767863?v=4&s=128',
    commits: 159,
    mergedPullRequests: 131,
    linesAdded: 127015,
    linesDeleted: 23842,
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
