import { useEffect, useState } from 'preact/hooks';
import {
  CONTRIBUTORS_FALLBACK,
  commitSharePercent,
  contributorsUpdatedLabel,
  fetchContributors,
  formatCount,
  type ContributorsData,
} from '../app/contributors';
import { APP_VERSION_LABEL } from '../app/version';
import { LazyScene } from '../ui/LazyScene';

const CATALOG_TITLES = 24528;

export function AboutPage() {
  const [data, setData] = useState<ContributorsData>(CONTRIBUTORS_FALLBACK);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    void fetchContributors().then((fresh) => {
      if (alive) {
        setData(fresh);
        setLoading(false);
      }
    });
    return () => { alive = false; };
  }, []);
  const totals = data.totals;

  return (
    <main className="container page">
      <h1 className="display-title">О проекте AnHub</h1>
      <LazyScene />
      <div className="prose">
        <p>
          AnHub — закрытое приложение для поиска и просмотра аниме. Доступ только
          по одноразовым приглашениям, вход через Discord: это каталог для своих,
          а не публичный сервис. Сейчас работает {APP_VERSION_LABEL}, в каталоге{' '}
          {formatCount(CATALOG_TITLES)} тайтлов.
        </p>
        <h2>Что умеет</h2>
        <ul>
          <li>
            <strong>Каталог и поиск.</strong> Один тайтл — одна карточка: поиск
            понимает опечатки, транслит и ромадзи, фильтры и сортировки работают
            по локальной копии, каталог доступен офлайн.
          </li>
          <li>
            <strong>Плеер.</strong> Озвучки и серии выбираются внутри плеера,
            позиция просмотра запоминается, есть пропуск опенинга и эндинга,
            Anime4K и картинка в картинке.
          </li>
          <li>
            <strong>Профили и друзья.</strong> Списки просмотра, приватность по
            разделам, уровень и достижения, лента событий, отзывы и комментарии.
          </li>
          <li>
            <strong>Экономика.</strong> Очки за активность, магазин оформления
            профиля и карточки за просмотр.
          </li>
        </ul>
        <p>
          Откуда берутся серии и озвучки, участникам не показывается: в интерфейсе
          только готовый каталог и плеер, технические детали видны лишь в
          админском мониторинге.
        </p>
        <h2>Зеркала и preview</h2>
        <p>Одна сборка работает на двух зеркалах с общим backend:</p>
        <ul>
          <li><a href="https://0n26.pages.dev">0n26.pages.dev</a> — Cloudflare Pages;</li>
          <li><a href="https://0n26.github.io">0n26.github.io</a> — GitHub Pages.</li>
        </ul>
        <p>
          Обновления сначала проверяются на preview{' '}
          <a href="https://beta.0n26.pages.dev">beta.0n26.pages.dev</a>,
          и только потом попадают на оба зеркала.
        </p>
        <h2>Contributors</h2>
        <p>
          Проект делают люди ниже. Учтены только реальные участники без ботов:
          коммиты в основных ветках сайта и backend, слитые pull request и строки
          кода, {contributorsUpdatedLabel(data)}
          {loading ? ' · проверяем свежие данные…' : ''}. Всего {formatCount(totals.commits)}{' '}
          коммитов, {formatCount(totals.mergedPullRequests)} слитых pull request,{' '}
          +{formatCount(totals.linesAdded)} / −{formatCount(totals.linesDeleted)} строк.
        </p>
      </div>
      <ul className="contributor-grid">
        {data.contributors.map((contributor) => {
          const share = commitSharePercent(contributor, totals);
          return (
            <li key={contributor.login} className="contributor-card">
              <a
                className="contributor-head"
                href={contributor.profileUrl}
                target="_blank"
                rel="noreferrer"
              >
                <img
                  className="contributor-avatar"
                  src={contributor.avatarUrl}
                  alt=""
                  width="56"
                  height="56"
                  loading="lazy"
                />
                <span className="contributor-name">{contributor.login}</span>
              </a>
              <div
                className="contributor-share"
                role="img"
                aria-label={`Доля коммитов: ${String(share).replace('.', ',')}%`}
              >
                <span style={{ width: `${share}%` }} />
              </div>
              <dl className="contributor-stats">
                <div>
                  <dt>Коммиты</dt>
                  <dd>{formatCount(contributor.commits)}</dd>
                </div>
                <div>
                  <dt>Pull request</dt>
                  <dd>{formatCount(contributor.mergedPullRequests)}</dd>
                </div>
                <div>
                  <dt>Строки</dt>
                  <dd>
                    +{formatCount(contributor.linesAdded)} / −
                    {formatCount(contributor.linesDeleted)}
                  </dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
