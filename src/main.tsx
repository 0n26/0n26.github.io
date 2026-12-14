import '@mantine/core/styles.css';
import { MantineProvider } from '@mantine/core';
import { StrictMode, Suspense, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { restoreSession } from './api';
import { App } from './app/App';
import { SignInScreen } from './app/SignInScreen';
import { cssVariablesResolver, themeForSeason } from './app/theme';
import { SeasonThemeProvider, useSeasonTheme } from './app/seasonalTheme';
import './app/seasonal-theme.css';

window.addEventListener('pageshow', (event) => {
  if (event.persisted) window.location.reload();
});

const restoringSession = restoreSession();
const initialUrl = location.href;
const session = restoringSession.then((state) => {
  // Async OAuth callbacks replace the hash after HashRouter starts listening.
  if (location.href !== initialUrl) window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  return state;
});

function AppRoot({ session }: { session: Promise<Awaited<typeof restoringSession>> }) {
  const { season } = useSeasonTheme();
  const mantineTheme = useMemo(() => themeForSeason(season), [season]);
  return (
    <MantineProvider theme={mantineTheme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="dark">
      <HashRouter>
        <Suspense fallback={<SignInScreen status="checking" />}>
          <App initialSession={session} />
        </Suspense>
      </HashRouter>
    </MantineProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SeasonThemeProvider>
      <AppRoot session={session} />
    </SeasonThemeProvider>
  </StrictMode>,
);
