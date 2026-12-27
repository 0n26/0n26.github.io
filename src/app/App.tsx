import { useEffect, useState } from 'preact/hooks';
import { ChakraProvider } from '@chakra-ui/react';
import { system } from '../theme/system';
import { applyTheme, loadThemeChoice, type ThemeChoice } from '../theme/theme';
import { setThemeChoice, subscribeThemeChoice } from './settings';
import { APP_VERSION_LABEL } from './version';
import { handleLinkClick, matchRoute, navigate, parseAnimeId, parseMemberId, titleFor, type RoutePath } from './router';
import { navigationScrollAction, parseCatalogReturnState } from './catalog-return';
import { CATALOG_PAGE_SIZE } from './catalog-pagination';
import { SESSION_EVENT, SESSION_KEY, getSession, logout, me, type User } from './api';
import { handleSessionStorageEvent } from './schemas';
import { adminHomePath } from './admin-home';
import { AppMenu } from '../ui/overlays/Menu';
import { AppDrawer } from '../ui/overlays/Drawer';
import { CatalogPage } from '../pages/Catalog';
// Тяжёлые разделы — ленивыми чанками (бюджет главного чанка), см. lazy-pages.
import {
  AboutPage, AdminCatalogPage, AdminMatchingPage, AdminOverviewPage,
  AdminPeoplePage, AdminReportsPage, AdminSystemPage, AdminVersionsPage, ChangelogPage, DiscordCallbackPage, RoadmapPage,
  FeedPage, InventoryPage, LoginPage, MarketPage, MemberProfilePage, MembersPage,
  NotFoundPage,
  ProfilePage, RecommendationsPage, RegisterPage, SchedulePage, ShopPage,
  ShikimoriCallbackPage, TitlePage,
} from './lazy-pages';
import {
  CARD_DROP_EVENT, ECONOMY_EVENT, fetchEconomyMe, formatPoints, rarityLabel,
  type DroppedCard,
} from './economy-header';
import { displayNameOf } from './display-name';
import type { ComponentType } from 'preact';
import { MobileNav } from '../ui/MobileNav';
import { onDataWake } from './data-events';
import { DRAWER_NAV_ITEMS } from './mobile-nav';

const nav = [
  { path: '/', label: 'Каталог' },
  { path: '/recommendations', label: 'Рекомендации' },
  { path: '/schedule', label: 'Расписание' },
] as const;

// Верхняя панель по концепту владельца: разделы сообщества и экономики
// сгруппированы меню с шевроном, прямые пункты остаются ссылками.
const communityNav = [
  { value: '/members', label: 'Участники' },
  { value: '/feed', label: 'Лента' },
  { value: '/profile', label: 'Профиль' },
];
const economyNav = [
  { value: '/shop', label: 'Магазин очков' },
  { value: '/inventory', label: 'Инвентарь' },
  { value: '/market', label: 'Торговая площадка' },
];

const themeItems = [
  { value: 'light', label: 'Светлая тема' },
  { value: 'dark', label: 'Тёмная тема' },
  { value: 'system', label: 'Системная тема' },
];
const themeLabel: Record<ThemeChoice, { icon: string; text: string }> = {
  light: { icon: '☀', text: 'Светлая' },
  dark: { icon: '☾', text: 'Тёмная' },
  system: { icon: '◐', text: 'Системная' },
};

interface RouteState {
  path: RoutePath | null; animeId: number | null; memberId: string | null;
  location: string; seq: number; restoreCatalog: boolean;
}

function currentRoute(): RouteState {
  return {
    path: matchRoute(window.location.pathname),
    animeId: parseAnimeId(window.location.pathname),
    memberId: parseMemberId(window.location.pathname),
    location: window.location.pathname + window.location.search,
    seq: 0,
    // Перезагрузка записи каталога с состоянием: место восстанавливаем,
    // как при Back. Свежая запись состояния не несёт.
    restoreCatalog: window.location.pathname === '/'
      && parseCatalogReturnState(window.history.state, CATALOG_PAGE_SIZE) !== null,
  };
}

function useRoute(): RouteState {
  const [route, setRoute] = useState<RouteState>(currentRoute);
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const next = currentRoute();
      let action: ReturnType<typeof navigationScrollAction> = 'top';
      setRoute((prev) => {
        action = navigationScrollAction(
          event.isTrusted,
          prev.location.split('?')[0],
          next.location.split('?')[0],
          window.location.hash,
          event.state ?? window.history.state,
          CATALOG_PAGE_SIZE,
        );
        if (action === 'top') window.scrollTo(0, 0);
        return { ...next, seq: prev.seq + 1, restoreCatalog: action === 'restore' };
      });
      document.title = titleFor(next.path);
      // Back в каталог и к якорю тайтла место восстанавливают сами
      // (каталог ставит фокус на карточку): фокус в содержимое там
      // уводил бы от места. Остальная SPA-навигация: фокус в
      // содержимое, иначе он падает в body (WCAG 2.4.3).
      if (action === 'top') {
        requestAnimationFrame(() => document.getElementById('content')?.focus({ preventScroll: true }));
      }
    };
    document.title = titleFor(matchRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    document.addEventListener('click', handleLinkClick);
    return () => {
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('click', handleLinkClick);
    };
  }, []);
  return route;
}

function useSessionUser(): User | null {
  const [user, setUser] = useState<User | null>(() => getSession()?.user ?? null);
  useEffect(() => {
    const sync = () => setUser(getSession()?.user ?? null);
    window.addEventListener(SESSION_EVENT, sync);
    // Сессия в localStorage общая для вкладок: вход/выход в соседней вкладке
    // приходит событием storage (в своей вкладке его не бывает — там SESSION_EVENT).
    const onStorage = (event: StorageEvent) => {
      // Выход, 401 или смена аккаунта в соседней вкладке синхронно
      // чистят личные записи sessionStorage этой вкладки (черновики
      // обсуждения): sessionStorage между вкладками не делится, и
      // clearSession соседней вкладки сюда сам не дотягивается.
      handleSessionStorageEvent(event);
      if (event.key === SESSION_KEY || event.key === null) sync();
    };
    window.addEventListener('storage', onStorage);
    // Проверяем сессию на Gateway: истёкшая (401) очистится в me().
    me().then(sync).catch(() => { /* офлайн: показываем кэш сессии */ });
    return () => {
      window.removeEventListener(SESSION_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return user;
}

function PointsIcon() {
  return (
    <svg className="points-icon" width={18} height={18} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l7 9-7 9-7-9z" />
      <path d="M5 12h14M12 3l-3 9 3 9 3-9z" />
    </svg>
  );
}

/** Баланс очков в шапке; перечитывается по ECONOMY_EVENT. */
function useHeaderBalance(active: boolean): number | null {
  const [balance, setBalance] = useState<number | null>(null);
  useEffect(() => {
    if (!active) {
      setBalance(null);
      return;
    }
    let alive = true;
    const load = () => {
      fetchEconomyMe()
        .then((me) => { if (alive) setBalance(me.balance); })
        .catch(() => { /* экономика ещё не на сервере: баланс скрыт */ });
    };
    load();
    window.addEventListener(ECONOMY_EVENT, load);
    const offWake = onDataWake(load, 30_000);
    return () => {
      alive = false;
      window.removeEventListener(ECONOMY_EVENT, load);
      offWake();
    };
  }, [active]);
  return balance;
}

function Header({ path, theme, onTheme, user }: {
  path: RoutePath | null; theme: ThemeChoice; onTheme: (t: ThemeChoice) => void; user: User | null;
}) {
  const adminHome = user ? adminHomePath(user.role) : null;
  const balance = useHeaderBalance(Boolean(user));
  const onUserMenu = async (value: string) => {
    if (value === 'profile') navigate('/profile');
    if (value === 'shop') navigate('/shop');
    if (value === 'inventory') navigate('/inventory');
    if (value === 'market') navigate('/market');
    if (value === 'admin' && adminHome) navigate(adminHome);
    if (value === 'logout') { void logout(); navigate('/'); }
  };
  const navPath = path === '/anime/:shikimoriId' ? '/' : path;
  const communityActive = path === '/members' || path === '/members/:id'
    || path === '/feed' || path === '/profile';
  const economyActive = path === '/shop' || path === '/inventory' || path === '/market';
  return (
    <header className="header">
      <div className="container header-inner">
        <div className="mobile-only">
          <AppDrawer trigger="☰" ariaLabel="Открыть меню навигации" title="AnHub" testId="nav-drawer-trigger">
            <nav className="drawer-nav" aria-label="Ещё разделы">
              <span className="drawer-nav-label">Ещё разделы</span>
              {DRAWER_NAV_ITEMS.map((item) => (
                <a key={item.path} href={item.path}
                  aria-current={path === item.path ? 'page' : undefined}>
                  {item.label}
                </a>
              ))}
              {adminHome ? (
                <a href={adminHome}
                  aria-current={path?.startsWith('/admin') ? 'page' : undefined}>
                  Админка
                </a>
              ) : null}
              {!user ? (
                <a href="/login" aria-current={path === '/login' ? 'page' : undefined}>Вход</a>
              ) : null}
            </nav>
          </AppDrawer>
        </div>
        <a className="logo" href="/" aria-label="AnHub — на главную">AnHub</a>
        <nav className="main-nav" aria-label="Основная навигация">
          {nav.map((item) => (
            <a
              key={item.path}
              href={item.path}
              className={navPath === item.path ? 'nav-link active' : 'nav-link'}
              aria-current={navPath === item.path ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
          <AppMenu
            trigger={(
              <span className="nav-menu-label">
                Сообщество
                <span className="nav-chevron" aria-hidden="true">▾</span>
              </span>
            )}
            ariaLabel="Меню раздела Сообщество"
            items={communityNav}
            onSelect={(v) => navigate(v)}
            testId="nav-community-trigger"
            triggerClassName={communityActive ? 'nav-link nav-menu-trigger active' : 'nav-link nav-menu-trigger'}
            placement="bottom-start"
          />
          <AppMenu
            trigger={(
              <span className="nav-menu-label">
                Экономика
                <span className="nav-chevron" aria-hidden="true">▾</span>
              </span>
            )}
            ariaLabel="Меню раздела Экономика"
            items={economyNav}
            onSelect={(v) => navigate(v)}
            testId="nav-economy-trigger"
            triggerClassName={economyActive ? 'nav-link nav-menu-trigger active' : 'nav-link nav-menu-trigger'}
            placement="bottom-start"
          />
        </nav>
        <div className="header-actions">
          {user && balance !== null ? (
            <a
              className="header-balance" href="/shop" data-testid="header-balance"
              aria-label={`Ваши очки: ${formatPoints(balance)}. Открыть магазин очков`}
            >
              <PointsIcon />
              <span className="points-value">{formatPoints(balance)}</span>
            </a>
          ) : null}
          <AppMenu
            trigger={(
              <span className="theme-trigger-label">
                <span aria-hidden="true">{themeLabel[theme].icon}</span>
                <span className="theme-trigger-text">Тема</span>
              </span>
            )}
            ariaLabel="Выбрать тему оформления"
            items={themeItems}
            value={theme}
            onSelect={(v) => onTheme(v as ThemeChoice)}
            testId="theme-menu-trigger"
            triggerClassName="btn header-pill theme-pill"
          />
          {user ? (
            <AppMenu
              trigger={(
                <span className="user-chip">
                  {user.avatarUrl
                    ? <img className="avatar" src={user.avatarUrl} alt="" width={28} height={28} referrerPolicy="no-referrer" />
                    : <span className="avatar avatar-fallback" aria-hidden="true">{displayNameOf(user).slice(0, 1).toUpperCase()}</span>}
                  <span className="user-chip-name">{displayNameOf(user)}</span>
                </span>
              )}
              ariaLabel={`Меню пользователя ${displayNameOf(user)}`}
              items={[
                { value: 'profile', label: 'Профиль' },
                { value: 'shop', label: 'Магазин очков' },
                { value: 'inventory', label: 'Инвентарь' },
                { value: 'market', label: 'Торговая площадка' },
                ...(adminHome ? [{ value: 'admin', label: 'Админка' }] : []),
                { value: 'logout', label: 'Выйти' },
              ]}
              onSelect={onUserMenu}
              testId="user-menu-trigger"
              triggerClassName="btn header-pill user-pill"
            />
          ) : (
            <a className="btn btn-primary header-login" href="/login">Войти</a>
          )}
        </div>
      </div>
    </header>
  );
}

/** Тост выпавшей карточки: событие из economy.maybeDropCheck (плеер). */
function CardDropToast() {
  const [card, setCard] = useState<DroppedCard | null>(null);
  useEffect(() => {
    let timer = 0;
    const onDrop = (event: Event) => {
      setCard((event as CustomEvent<DroppedCard>).detail);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setCard(null), 8000);
    };
    window.addEventListener(CARD_DROP_EVENT, onDrop);
    return () => {
      window.removeEventListener(CARD_DROP_EVENT, onDrop);
      window.clearTimeout(timer);
    };
  }, []);
  if (!card) return null;
  return (
    <div className="card-drop-toast" role="status" data-testid="card-drop-toast">
      <span className="card-drop-text">
        <strong>Выпала карточка!</strong>
        <span>
          {card.name}
          {card.cardNo !== null ? ` · №${card.cardNo}` : ''}
          {' · '}{rarityLabel(card.rarity).toLowerCase()} редкость
        </span>
      </span>
      <a className="btn btn-primary btn-small" href="/inventory">В инвентарь</a>
      <button type="button" className="btn btn-ghost btn-small card-drop-close"
        aria-label="Закрыть уведомление о карточке" onClick={() => setCard(null)}>
        ✕
      </button>
    </div>
  );
}

function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-inner">
        <span className="logo small">AnHub</span>
        <span className="muted">{APP_VERSION_LABEL}</span>
        <a href="/about">О проекте</a>
        <a href="/changelog">Что нового</a>
        <a href="/roadmap">Roadmap</a>
        <span className="muted">Зеркала:</span>
        <a href="https://0n26.pages.dev">0n26.pages.dev</a>
        <a href="https://0n26.github.io">0n26.github.io</a>
      </div>
    </footer>
  );
}

/**
 * Ленивые куски оболочки после рендера (главный чанк в бюджете 150 KiB):
 * prompt обновления PWA, онбординг установки (beforeinstallprompt
 * main.tsx перехватывает рано и прячет, компонент заберёт его при
 * монтировании) и офлайн-баннер. Без них приложение работает: SW
 * обновится при запуске, установка доступна из профиля.
 */
function LazyShell({ load }: { load: () => Promise<ComponentType> }) {
  const [Shell, setShell] = useState<ComponentType | null>(null);
  useEffect(() => {
    let alive = true;
    load()
      .then((component) => { if (alive) setShell(() => component); })
      .catch(() => { /* ленивый кусок оболочки не критичен */ });
    return () => { alive = false; };
    // load задаётся один раз при монтировании оболочки.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return Shell ? <Shell /> : null;
}

export function App() {
  const { path, animeId, memberId, seq, restoreCatalog } = useRoute();
  const [theme, setTheme] = useState<ThemeChoice>(() => loadThemeChoice());
  const user = useSessionUser();
  const sessionKey = getSession()?.sessionToken ?? 'guest';

  // Алиасы админки: /admin и старый /admin/analytics — в домашний раздел
  // роли (moderator — очередь, member/гость — обзор с отказом/входом),
  // /admin/queue — в очередь матчинга.
  useEffect(() => {
    if (path === '/admin/queue') {
      navigate('/admin/matching', { replace: true });
    } else if (path === '/admin' || path === '/admin/analytics') {
      navigate((user && adminHomePath(user.role)) || '/admin/overview', { replace: true });
    }
  }, [path, user]);

  // Тема из профиля (и соседних вкладок): тот же ключ anhub-theme,
  // синхронизация событием из settings.ts, шапка перечитывает выбор.
  useEffect(() => subscribeThemeChoice(setTheme), []);

  const changeTheme = (choice: ThemeChoice) => {
    setTheme(choice);
    setThemeChoice(choice);
  };

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  return (
    <ChakraProvider value={system}>
      <a className="skip-link" href="#content">К содержимому</a>
      <Header key={sessionKey} path={path} theme={theme} onTheme={changeTheme} user={user} />
      <LazyShell load={() => import('../ui/OfflineBanner').then((m) => m.OfflineBanner)} />
      {user && path !== '/login' && path !== '/register'
        && path !== '/auth/callback' && path !== '/auth/shikimori/callback' ? (
          <div className="container">
            <LazyShell load={() => import('../ui/InstallPrompt').then((m) => m.InstallPromptShell)} />
          </div>
        ) : null}
      <div key={sessionKey} id="content" tabIndex={-1}>
        {path === '/' && <CatalogPage key={seq} restorePlace={restoreCatalog} />}
        {path === '/recommendations' && <RecommendationsPage />}
        {path === '/schedule' && <SchedulePage />}
        {path === '/anime/:shikimoriId' && animeId !== null && <TitlePage key={animeId} shikimoriId={animeId} />}
        {path === '/admin/overview' && <AdminOverviewPage />}
        {path === '/admin/catalog' && <AdminCatalogPage />}
        {path === '/admin/matching' && <AdminMatchingPage />}
        {path === '/admin/people' && <AdminPeoplePage />}
        {path === '/admin/reports' && <AdminReportsPage />}
        {path === '/feed' && <FeedPage />}
        {path === '/admin/versions' && <AdminVersionsPage />}
        {path === '/admin/system' && <AdminSystemPage />}
        {path === '/members' && <MembersPage />}
        {path === '/members/:id' && memberId !== null && <MemberProfilePage key={memberId} memberId={memberId} />}
        {path === '/shop' && <ShopPage />}
        {path === '/inventory' && <InventoryPage />}
        {path === '/market' && <MarketPage />}
        {path === '/profile' && <ProfilePage />}
        {path === '/login' && <LoginPage />}
        {path === '/register' && <RegisterPage />}
        {path === '/auth/callback' && <DiscordCallbackPage />}
        {path === '/auth/shikimori/callback' && <ShikimoriCallbackPage />}
        {path === '/about' && <AboutPage />}
        {path === '/changelog' && <ChangelogPage />}
        {path === '/roadmap' && <RoadmapPage />}
        {path === null && <NotFoundPage />}
      </div>
      <CardDropToast key={sessionKey} />
      <LazyShell load={() => import('./pwa-update').then((m) => m.PwaUpdatePrompt)} />
      <Footer />
      <MobileNav path={path} />
    </ChakraProvider>
  );
}
