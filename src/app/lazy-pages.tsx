// Ленивые маршруты: тяжёлые разделы (админка, профиль, участники, вход,
// changelog, about, расписание) не входят в главный чанк и подгружаются
// динамическим импортом при первом переходе. Каталог и тайтл остаются
// статичными: это основной сценарий, их код нужен сразу, а расписание
// ушло в ленивый чанк ради бюджета главного (150 KiB gzip).
//
// Фокус навигации не трогаем: useRoute в App.tsx переводит фокус в #content
// при popstate, а обёртка рендерится внутри #content и фокус не перехватывает —
// после догрузки чанка фокус остаётся там же, куда его поставила навигация.
import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';

/**
 * Обёртка ленивой страницы: честное состояние загрузки, ошибка с повтором,
 * кэш загруженного компонента (повторный переход — без вспышки загрузки).
 */
export function lazyPage<P extends object>(
  label: string,
  load: () => Promise<ComponentType<P>>,
): ComponentType<P> {
  let cached: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;

  function LazyPage(props: P) {
    const [Page, setPage] = useState<ComponentType<P> | null>(() => cached);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
      if (cached) {
        setPage(() => cached);
        return;
      }
      let alive = true;
      setFailed(false);
      pending ??= load().then((component) => {
        cached = component;
        return component;
      });
      pending.then(
        (component) => { if (alive) setPage(() => component); },
        () => {
          // Сбрасываем кэш промиса: «Повторить» должен честно переимпортировать,
          // а не вернуть ту же отклонённую загрузку.
          pending = null;
          if (alive) setFailed(true);
        },
      );
      return () => { alive = false; };
    }, [attempt]);

    if (Page) return <Page {...props} />;
    if (failed) {
      return (
        <main className="container page">
          <div className="empty-state tall" role="alert" data-testid="route-load-error">
            <strong>Не удалось загрузить раздел.</strong>
            <span>Проверьте соединение и попробуйте ещё раз.</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAttempt((n) => n + 1)}
            >
              Повторить
            </button>
          </div>
        </main>
      );
    }
    return (
      <main className="container page" aria-busy="true">
        <div className="empty-state tall" role="status" data-testid="route-loading">
          <strong>Загружаем {label}…</strong>
        </div>
      </main>
    );
  }
  return LazyPage;
}

export const AdminOverviewPage = lazyPage('админку', () =>
  import('../pages/Admin').then((m) => m.AdminOverviewPage));
export const AdminCatalogPage = lazyPage('админку', () =>
  import('../pages/Admin').then((m) => m.AdminCatalogPage));
export const AdminPeoplePage = lazyPage('админку', () =>
  import('../pages/Admin').then((m) => m.AdminPeoplePage));
export const AdminSystemPage = lazyPage('админку', () =>
  import('../pages/Admin').then((m) => m.AdminSystemPage));
export const AdminMatchingPage = lazyPage('очередь матчинга', () =>
  import('../pages/AdminMatching').then((m) => m.AdminMatchingPage));

export const ProfilePage = lazyPage('профиль', () =>
  import('../pages/Profile').then((m) => m.ProfilePage));
export const MembersPage = lazyPage('участников', () =>
  import('../pages/Members').then((m) => m.MembersPage));
export const MemberProfilePage = lazyPage('профиль участника', () =>
  import('../pages/Members').then((m) => m.MemberProfilePage));

export const LoginPage = lazyPage('вход', () =>
  import('../pages/Auth').then((m) => m.LoginPage));
export const RegisterPage = lazyPage('регистрацию', () =>
  import('../pages/Auth').then((m) => m.RegisterPage));
export const DiscordCallbackPage = lazyPage('вход', () =>
  import('../pages/Auth').then((m) => m.DiscordCallbackPage));
export const ShikimoriCallbackPage = lazyPage('привязку Shikimori', () =>
  import('../pages/Auth').then((m) => m.ShikimoriCallbackPage));

export const ShopPage = lazyPage('магазин очков', () =>
  import('../pages/Shop').then((m) => m.ShopPage));
export const InventoryPage = lazyPage('инвентарь', () =>
  import('../pages/Inventory').then((m) => m.InventoryPage));
export const MarketPage = lazyPage('торговую площадку', () =>
  import('../pages/Market').then((m) => m.MarketPage));

export const AboutPage = lazyPage('страницу о проекте', () =>
  import('../pages/About').then((m) => m.AboutPage));
export const ChangelogPage = lazyPage('список изменений', () =>
  import('../pages/Changelog').then((m) => m.ChangelogPage));

export const RoadmapPage = lazyPage('roadmap', () =>
  import('../pages/Roadmap').then((m) => m.RoadmapPage));

export const FeedPage = lazyPage('ленту', () =>
  import('../pages/Feed').then((m) => m.FeedPage));
export const RecommendationsPage = lazyPage('рекомендации', () =>
  import('../pages/Recommendations').then((m) => m.RecommendationsPage));
export const AdminReportsPage = lazyPage('жалобы', () =>
  import('../pages/AdminReports').then((m) => m.AdminReportsPage));
export const AdminVersionsPage = lazyPage('версии', () =>
  import('../pages/AdminVersions').then((m) => m.AdminVersionsPage));
export const SchedulePage = lazyPage('расписание', () =>
  import('../pages/Schedule').then((m) => m.SchedulePage));
export const NotFoundPage = lazyPage('страницу', () =>
  import('../pages/Empty').then((m) => m.NotFoundPage));

// Тайтл ленивый с волны 4: главный чанк был в 504 байтах от бюджета,
// а каталог (первый экран) код тайтла не использует. Чанк в routes
// precache, переход из каталога его уже имеет локально.
export const TitlePage = lazyPage('тайтл', () =>
  import('../pages/Title').then((m) => m.TitlePage));
