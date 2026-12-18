import { render } from 'preact';
import '@fontsource-variable/inter';
import '@fontsource/unbounded/600.css';
import { App } from './app/App';
import './styles.css';

render(<App />, document.getElementById('app')!);

// Service worker только в production: кэширует статическую оболочку.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* оболочка работает и без SW */ });
  });
}
