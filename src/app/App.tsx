import { useEffect, useState } from 'preact/hooks';
import { ChakraProvider } from '@chakra-ui/react';
import { system } from '../theme/system';
import { applyTheme, loadThemeChoice, type ThemeChoice } from '../theme/theme';
import { setThemeChoice, subscribeThemeChoice } from './settings';
import { APP_VERSION_LABEL } from './version';
import { handleLinkClick, matchRoute, navigate, parseAnimeId, parseMemberId, titleFor, type RoutePath } from './router';
import { SESSION_EVENT, SESSION_KEY, getSession, logout, me, type User } from './api';
import { adminHomePath } from './admin-home';
import { AppMenu } from '../ui/overlays/Menu';
import { AppDrawer } from '../ui/overlays/Drawer';
import { CatalogPage } from '../pages/Catalog';
import { SchedulePage } from '../pages/Schedule';
import { TitlePage } from '../pages/Title';
import { NotFoundPage } from '../pages/Empty';
// Тяжёлые разделы — ленивыми чанками (бюджет главного чанка), см. lazy-pages.
import {
  AboutPage, AdminCatalogPage, AdminMatchingPage, AdminOverviewPage,
  AdminPeoplePage, AdminReportsPage, AdminSystemPage, AdminVersionsPage, ChangelogPage, DiscordCallbackPage,
  FeedPage, InventoryPage, LoginPage, MarketPage, MemberProfilePage, MembersPage,
  ProfilePage, RecommendationsPage, RegisterPage, ShopPage, ShikimoriCallbackPage,
} from './lazy-pages';
import {
  CARD_DROP_EVENT, ECONOMY_EVENT, fetchEconomyMe, formatPoints, rarityLabel,
  type DroppedCard,
} from './economy-header';
import { displayNameOf } from './display-name';
import { OfflineBanner } from '../ui/OfflineBanner';
import type { ComponentType } from 'preact';
import { MobileNav } from '../ui/MobileNav';

const nav = [
  { path: '/', label: 'Каталог' },
  { path: '/recommendations', label: 'Рекомендации' },
  { path: '/schedule', label: 'Расписание' },
  { path: '/members', label: 'Участники' },
  { path: '/feed', label: 'Лента' },
  { path: '/shop', label: 'Магазин' },
  { path: '/profile', label: 'Профиль' },
] as const;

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

interface RouteState { path: RoutePath | null; animeId: number | null; memberId: string | null; location: string }

function currentRoute(): RouteState {
  return {
    path: matchRoute(window.location.pathname),
    animeId: parseAnimeId(window.location.pathname),
    memberId: parseMemberId(window.location.pathname),
    location: window.location.pathname + window.location.search,
  };
}

function useRoute(): RouteState {
  const [route, setRoute] = useState<RouteState>(currentRoute);
  useEffect(() => {
    const onPop = () => {
      const next = currentRoute();
      setRoute((prev) => {
        if (prev.location.split('?')[0] !== next.location.split('?')[0]) window.scrollTo(0, 0);
        return next;
      });
      document.title = titleFor(next.path);
      // SPA-навигация: фокус в содержимое, иначе он падает в body (WCAG 2.4.3).
      requestAnimationFrame(() => document.getElementById('content')?.focus({ preventScroll: true }));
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
      if (event.key === SESSION_KEY || event.key === null) sync();
    };
    window.addEventListener('storage', onStorage);
    // Проверяем сессию на Gateway: истёкшая (401) очистится в me().
    me().then((fresh) => setUser(fresh)).catch(() => { /* офлайн: показываем кэш сессии */ });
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
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M15 9.2c-.7-.8-1.8-1.2-3-1.2-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4 0 1.3-1.3 2.2-3 2.2-1.2 0-2.3-.5-3-1.3" />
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
    return () => {
      alive = false;
      window.removeEventListener(ECONOMY_EVENT, load);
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
    if (value === 'logout') { await logout(); navigate('/'); }
  };
  const navPath = path === '/anime/:shikimoriId' ? '/'
    : path === '/members/:id' ? '/members'
      : path === '/inventory' || path === '/market' ? '/shop' : path;
  return (
    <header className="header">
      <div className="container header-inner">
        <div className="mobile-only">
          <AppDrawer trigger="☰" ariaLabel="Открыть меню навигации" title="AnHub" testId="nav-drawer-trigger">
            <nav className="drawer-nav" aria-label="Основная навигация">
              {nav.map((item) => (
                <a key={item.path} href={item.path} aria-current={navPath === item.path ? 'page' : undefined}>
                  {item.label}
                </a>
              ))}
              <a href="/inventory" aria-current={path === '/inventory' ? 'page' : undefined}>Инвентарь</a>
              <a href="/market" aria-current={path === '/market' ? 'page' : undefined}>Торговая площадка</a>
              <a href="/about" aria-current={path === '/about' ? 'page' : undefined}>О проекте</a>
              <a href="/changelog" aria-current={path === '/changelog' ? 'page' : undefined}>Что нового</a>
              {adminHome ? (
                <a href={adminHome}
                  aria-current={path?.startsWith('/admin') ? 'page' : undefined}>
                  Админка
                </a>
              ) : null}
              {user
                ? <a href="/profile" aria-current={path === '/profile' ? 'page' : undefined}>{displayNameOf(user)}</a>
                : <a href="/login" aria-current={path === '/login' ? 'page' : undefined}>Вход</a>}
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
                <span className="theme-trigger-text">{themeLabel[theme].text}</span>
              </span>
            )}
            ariaLabel="Выбрать тему оформления"
            items={themeItems}
            value={theme}
            onSelect={(v) => onTheme(v as ThemeChoice)}
            testId="theme-menu-trigger"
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
        <span className="muted">Зеркала:</span>
        <a href="https://0n26.pages.dev">0n26.pages.dev</a>
        <a href="https://0n26.github.io">0n26.github.io</a>
      </div>
    </footer>
  );
}

/** Prompt обновления PWA: ленивый чанк менеджера версий после рендера. */
function LazyPwaUpdatePrompt() {
  const [Prompt, setPrompt] = useState<ComponentType | null>(null);
  useEffect(() => {
    let alive = true;
    import('./pwa-update')
      .then((mod) => { if (alive) setPrompt(() => mod.PwaUpdatePrompt); })
      .catch(() => { /* без менеджера приложение работает, SW обновится при запуске */ });
    return () => { alive = false; };
  }, []);
  return Prompt ? <Prompt /> : null;
}

/**
 * Онбординг установки PWA: ленивый чанк после рендера (главный чанк в
 * бюджете 150 KiB). Событие beforeinstallprompt main.tsx перехватывает
 * рано и прячет, компонент заберёт его при монтировании.
 */
function LazyInstallPrompt() {
  const [Prompt, setPrompt] = useState<ComponentType | null>(null);
  useEffect(() => {
    let alive = true;
    import('../ui/InstallPrompt')
      .then((mod) => { if (alive) setPrompt(() => mod.InstallPrompt); })
      .catch(() => { /* без онбординга приложение работает, установка — из профиля */ });
    return () => { alive = false; };
  }, []);
  return Prompt ? <Prompt /> : null;
}

export function App() {
  const { path, animeId, memberId } = useRoute();
  const [theme, setTheme] = useState<ThemeChoice>(() => loadThemeChoice());
  const user = useSessionUser();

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
      <Header path={path} theme={theme} onTheme={changeTheme} user={user} />
      <OfflineBanner />
      {user && path !== '/login' && path !== '/register'
        && path !== '/auth/callback' && path !== '/auth/shikimori/callback' ? (
          <div className="container">
            <LazyInstallPrompt />
          </div>
        ) : null}
      <div id="content" tabIndex={-1}>
        {path === '/' && <CatalogPage />}
        {path === '/recommendations' && <RecommendationsPage />}
        {path === '/schedule' && <SchedulePage />}
        {path === '/anime/:shikimoriId' && animeId !== null && <TitlePage shikimoriId={animeId} />}
        {path === '/admin/overview' && <AdminOverviewPage />}
        {path === '/admin/catalog' && <AdminCatalogPage />}
        {path === '/admin/matching' && <AdminMatchingPage />}
        {path === '/admin/people' && <AdminPeoplePage />}
        {path === '/admin/reports' && <AdminReportsPage />}
        {path === '/feed' && <FeedPage />}
        {path === '/admin/versions' && <AdminVersionsPage />}
        {path === '/admin/system' && <AdminSystemPage />}
        {path === '/members' && <MembersPage />}
        {path === '/members/:id' && memberId !== null && <MemberProfilePage memberId={memberId} />}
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
        {path === null && <NotFoundPage />}
      </div>
      <CardDropToast />
      <LazyPwaUpdatePrompt />
      <Footer />
      <MobileNav path={path} />
    </ChakraProvider>
  );
}
