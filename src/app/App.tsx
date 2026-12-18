import { useEffect, useState } from 'preact/hooks';
import { ChakraProvider } from '@chakra-ui/react';
import { system } from '../theme/system';
import {
  applyTheme, loadThemeChoice, saveThemeChoice, type ThemeChoice,
} from '../theme/theme';
import { handleLinkClick, matchRoute, navigate, titleFor, type RoutePath } from './router';
import { SESSION_EVENT, getSession, logout, me, type User } from './api';
import { AppMenu } from '../ui/overlays/Menu';
import { AppDrawer } from '../ui/overlays/Drawer';
import { CatalogPage } from '../pages/Catalog';
import { EmptyPage, NotFoundPage } from '../pages/Empty';
import { DiscordCallbackPage, LoginPage, RegisterPage, ShikimoriCallbackPage } from '../pages/Auth';
import { ProfilePage } from '../pages/Profile';
import { AboutPage } from '../pages/About';

const nav = [
  { path: '/', label: 'Каталог' },
  { path: '/schedule', label: 'Расписание' },
  { path: '/profile', label: 'Профиль' },
] as const;

const themeItems = [
  { value: 'light', label: 'Светлая тема' },
  { value: 'dark', label: 'Тёмная тема' },
  { value: 'system', label: 'Системная тема' },
];
const themeLabel: Record<ThemeChoice, string> = {
  light: '☀ Светлая', dark: '☾ Тёмная', system: '◐ Системная',
};

function useRoute(): RoutePath | null {
  const [path, setPath] = useState<RoutePath | null>(() => matchRoute(window.location.pathname));
  useEffect(() => {
    const onPop = () => {
      const next = matchRoute(window.location.pathname);
      setPath(next);
      document.title = titleFor(next);
      window.scrollTo(0, 0);
    };
    document.title = titleFor(matchRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    document.addEventListener('click', handleLinkClick);
    return () => {
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('click', handleLinkClick);
    };
  }, []);
  return path;
}

function useSessionUser(): User | null {
  const [user, setUser] = useState<User | null>(() => getSession()?.user ?? null);
  useEffect(() => {
    const sync = () => setUser(getSession()?.user ?? null);
    window.addEventListener(SESSION_EVENT, sync);
    // Проверяем сессию на Gateway: истёкшая (401) очистится в me().
    me().then((fresh) => setUser(fresh)).catch(() => { /* офлайн: показываем кэш сессии */ });
    return () => window.removeEventListener(SESSION_EVENT, sync);
  }, []);
  return user;
}

function Header({ path, theme, onTheme, user }: {
  path: RoutePath | null; theme: ThemeChoice; onTheme: (t: ThemeChoice) => void; user: User | null;
}) {
  const onUserMenu = async (value: string) => {
    if (value === 'profile') navigate('/profile');
    if (value === 'logout') { await logout(); navigate('/'); }
  };
  return (
    <header className="header">
      <div className="container header-inner">
        <div className="mobile-only">
          <AppDrawer trigger="☰" ariaLabel="Открыть меню навигации" title="AnHub" testId="nav-drawer-trigger">
            <nav className="drawer-nav" aria-label="Основная навигация">
              {nav.map((item) => (
                <a key={item.path} href={item.path} aria-current={path === item.path ? 'page' : undefined}>
                  {item.label}
                </a>
              ))}
              <a href="/about" aria-current={path === '/about' ? 'page' : undefined}>О проекте</a>
              {user
                ? <a href="/profile" aria-current={path === '/profile' ? 'page' : undefined}>{user.username}</a>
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
              className={path === item.path ? 'nav-link active' : 'nav-link'}
              aria-current={path === item.path ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="header-actions">
          <AppMenu
            trigger={themeLabel[theme]}
            ariaLabel="Выбрать тему оформления"
            items={themeItems}
            onSelect={(v) => onTheme(v as ThemeChoice)}
            testId="theme-menu-trigger"
          />
          {user ? (
            <AppMenu
              trigger={(
                <span className="user-chip">
                  {user.avatarUrl
                    ? <img className="avatar" src={user.avatarUrl} alt="" width={28} height={28} referrerPolicy="no-referrer" />
                    : <span className="avatar avatar-fallback" aria-hidden="true">{user.username.slice(0, 1).toUpperCase()}</span>}
                  <span className="user-chip-name">{user.username}</span>
                </span>
              )}
              ariaLabel={`Меню пользователя ${user.username}`}
              items={[
                { value: 'profile', label: 'Профиль' },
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

function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-inner">
        <span className="logo small">AnHub</span>
        <a href="/about">О проекте</a>
        <span className="muted">Зеркала:</span>
        <a href="https://0n26.pages.dev">0n26.pages.dev</a>
        <a href="https://0n26.github.io">0n26.github.io</a>
      </div>
    </footer>
  );
}

export function App() {
  const path = useRoute();
  const [theme, setTheme] = useState<ThemeChoice>(() => loadThemeChoice());
  const user = useSessionUser();

  useEffect(() => {
    applyTheme(theme);
    saveThemeChoice(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  return (
    <ChakraProvider value={system}>
      <a className="skip-link" href="#content">К содержимому</a>
      <Header path={path} theme={theme} onTheme={setTheme} user={user} />
      <div id="content">
        {path === '/' && <CatalogPage />}
        {path === '/schedule' && (
          <EmptyPage title="Расписание" stage="этап 3" text="Расписание выхода серий появится вместе с каталогом и плеером на этапе 3." />
        )}
        {path === '/profile' && <ProfilePage />}
        {path === '/login' && <LoginPage />}
        {path === '/register' && <RegisterPage />}
        {path === '/auth/callback' && <DiscordCallbackPage />}
        {path === '/auth/shikimori/callback' && <ShikimoriCallbackPage />}
        {path === '/about' && <AboutPage />}
        {path === null && <NotFoundPage />}
      </div>
      <Footer />
    </ChakraProvider>
  );
}
