import { AppShell, Burger, Button, Container, Drawer, Group, Stack, Text, Title } from '@mantine/core';
import { lazy, Suspense, use, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useMatch } from 'react-router';
import { version } from '../../package.json';
import { logout } from '../api';
import type { SessionState } from '../api';
import { CatalogPage } from '../pages/catalog';

import { SignInScreen } from './SignInScreen';
import type { SignInStatus } from './SignInScreen';
import { ThemeMenu } from './ThemeMenu';
import { UpdateNotice } from './UpdateNotice';
import styles from './App.module.css';

import { titleHref } from '../routes/titleLinks';
import { TitleRoute } from './TitleRoute';
const SchedulePage = lazy(() => import('../pages/schedule').then(m => ({ default: m.SchedulePage })));
const ChangelogPage = lazy(() => import('../pages/changelog').then(m => ({ default: m.ChangelogPage })));
const AboutPage = lazy(() => import('../pages/about').then(m => ({ default: m.AboutPage })));
const ProfilePage = lazy(() => import('../pages/profile').then(m => ({ default: m.ProfilePage })));
const InvitationsPage = lazy(() => import('../pages/invitations').then(m => ({ default: m.InvitationsPage })));
const ReaderPage = lazy(() => import('../pages/reader').then(m => ({ default: m.ReaderPage })));

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

export function App({ initialSession }: { initialSession: Promise<SessionState> }) {
  const restoredSession = use(initialSession);
  const [logoutStatus, setLogoutStatus] = useState<SignInStatus>();
  const session = logoutStatus ?? restoredSession;
  const signOut = () => {
    setLogoutStatus('signing-out');
    void logout().then(() => setLogoutStatus('guest'), () => setLogoutStatus('logout-failed'));
  };
  const watch = useMatch('/anime/:source/:alias');
  const read = useMatch('/read/:source/:alias');

  const catalog = useMatch('/');
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent>();
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    const rememberPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const clearPrompt = () => setInstallPrompt(undefined);

    window.addEventListener('beforeinstallprompt', rememberPrompt);
    window.addEventListener('appinstalled', clearPrompt);
    return () => {
      window.removeEventListener('beforeinstallprompt', rememberPrompt);
      window.removeEventListener('appinstalled', clearPrompt);
    };
  }, []);

  const install = () => {
    if (!installPrompt) return;
    setInstallPrompt(undefined);
    void installPrompt.prompt().catch(error => console.warn('Не удалось открыть окно установки', error));
  };

  if (session !== 'signed-in') return <SignInScreen status={session} />;

  return (
    <AppShell header={{ height: catalog ? { base: 64, xs: 76 } : 76 }} className={styles.shell}>
      <AppShell.Header className={`${styles.header} ${catalog ? styles.catalogHeader : ''}`}>
        <Container size="xl" h="100%" className={styles.headerInner}>
          <Group h="100%" justify="space-between" wrap="nowrap" gap="md">
            <Link className={styles.brand} to="/" aria-label="Ночной сеанс — каталог">
              <span className={styles.brandMark}><img src="/icon.svg" alt="" width={34} height={34} /></span>
              <span className={styles.brandText}>
                <Text span fw={800} size="sm">Ночной сеанс</Text>
                <Text span size="xs" c="dimmed" className={styles.brandCaption}>аниме после заката</Text>
              </span>
            </Link>
            {read && read.params.source && read.params.alias ? (
              <Link to={titleHref(read.params.source, read.params.alias)} className={`${styles.navLink} ${styles.backLink}`}>← К тайтлу</Link>
            ) : watch ? (
              <Link to="/" className={`${styles.navLink} ${styles.backLink}`}>← В каталог</Link>
            ) : (
              <Group component="nav" aria-label="Основная навигация" gap={4} wrap="nowrap" className={styles.desktopNav}>
                <NavLinks />
              </Group>
            )}
            <Group gap="xs" wrap="nowrap" className={styles.headerActions}>
            <ThemeMenu />
              <Burger className={styles.navToggle} opened={navOpen} onClick={() => setNavOpen((value) => !value)}
                size="sm" aria-label={navOpen ? 'Закрыть навигацию' : 'Открыть навигацию'}
                aria-controls="site-navigation" aria-expanded={navOpen} />
            </Group>
          </Group>
        </Container>
      </AppShell.Header>
      <Drawer id="site-navigation" opened={navOpen} onClose={() => setNavOpen(false)} title="Разделы"
        position="right" size="min(22rem, 88vw)" classNames={{ content: styles.navDrawer, header: styles.navDrawerHeader }}>
        <Stack component="nav" aria-label="Основная навигация" gap="xs" className={styles.mobileNav}>
          <NavLinks onNavigate={() => setNavOpen(false)} />
        </Stack>
      </Drawer>
      <AppShell.Main>
        <Container size="xl" className={styles.page}>
          <UpdateNotice />
          <Suspense fallback={<Text role="status">Загрузка страницы…</Text>}>
            <Routes>
              <Route index element={<CatalogPage />} />
              <Route path="anime/:source/:alias" element={<TitleRoute />} />
              <Route path="read/:source/:alias" element={<ReaderPage />} />
              <Route path="schedule" element={<SchedulePage />} />
              <Route path="changelog" element={<ChangelogPage />} />
              <Route path="about" element={<AboutPage onInstall={installPrompt ? install : undefined} />} />
              <Route path="profile/:id?" element={<ProfilePage onLogout={signOut} />} />
              <Route path="admin/invitations" element={<InvitationsPage />} />
              <Route path="*" element={
                <Stack align="flex-start">
                  <Title order={1}>Страница не найдена</Title>
                  <Button component={Link} to="/">Открыть каталог</Button>
                </Stack>
              } />
            </Routes>
          </Suspense>
          <footer className={styles.footer}>
            <Text size="sm" c="dimmed">Ночной сеанс</Text>
            <Link to="/about" className={styles.navLink}>О проекте</Link>
            <Link to="/changelog" className={styles.navLink}>Версия {version}</Link>
          </footer>
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <>
      <NavLink to="/" end className={styles.navLink} onClick={onNavigate}>Каталог</NavLink>
      <NavLink to="/schedule" className={styles.navLink} onClick={onNavigate}>Расписание</NavLink>
      <NavLink to="/changelog" className={styles.navLink} onClick={onNavigate}>Изменения</NavLink>
      <NavLink to="/profile" className={styles.navLink} onClick={onNavigate}>Профиль</NavLink>
    </>
  );
}
