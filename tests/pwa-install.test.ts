import { describe, expect, it } from 'vitest';
import {
  INSTALL_REOFFER_MS,
  detectInstallEnvironment,
  installSteps,
  isBetaChannel,
  parseInstallDismissed,
  shouldOfferInstall,
  systemBrowserHref,
} from '../src/app/pwa-install';

const UA = {
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  desktopChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1',
  ipadSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  telegramAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36 Telegram-Android/10.14.0',
  telegramIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Telegram/10.14',
  instagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 338.0.0.42.101',
  androidWebView: 'Mozilla/5.0 (Linux; Android 13; SM-S918B Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36',
  iosWebView: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  desktopFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
};

describe('pwa-install: определение среды', () => {
  it('установленная PWA не предлагает повторно ни в какой среде', () => {
    expect(detectInstallEnvironment({
      userAgent: UA.androidChrome, standalone: true, hasPrompt: true,
    })).toBe('installed');
    expect(shouldOfferInstall({
      environment: 'installed', dismissedAt: null, now: 1, force: true,
    })).toBe(false);
  });

  it('Android/desktop с beforeinstallprompt — prompt, без него честно unsupported', () => {
    expect(detectInstallEnvironment({ userAgent: UA.androidChrome, hasPrompt: true })).toBe('prompt');
    expect(detectInstallEnvironment({ userAgent: UA.desktopChrome, hasPrompt: true })).toBe('prompt');
    expect(detectInstallEnvironment({ userAgent: UA.desktopFirefox })).toBe('unsupported');
    expect(shouldOfferInstall({
      environment: 'unsupported', dismissedAt: null, now: 1,
    })).toBe(false);
    // В профиле unsupported всё равно показываем честное объяснение.
    expect(shouldOfferInstall({
      environment: 'unsupported', dismissedAt: null, now: 1, force: true,
    })).toBe(true);
  });

  it('iOS Safari пошагово, iPadOS под macOS узнаётся по touch', () => {
    expect(detectInstallEnvironment({ userAgent: UA.iosSafari })).toBe('ios-safari');
    expect(detectInstallEnvironment({
      userAgent: UA.ipadSafari, maxTouchPoints: 5,
    })).toBe('ios-safari');
    expect(detectInstallEnvironment({
      userAgent: UA.ipadSafari, maxTouchPoints: 0,
    })).toBe('unsupported');
    const steps = installSteps('ios-safari');
    expect(steps).toHaveLength(3);
    expect(steps[0].title).toContain('Поделиться');
    expect(steps[1].title).toContain('Домой');
    expect(steps[2].title).toContain('Добавить');
  });

  it('Chrome на iOS ведём в Safari, а не в инструкцию Safari', () => {
    expect(detectInstallEnvironment({ userAgent: UA.iosChrome })).toBe('ios-browser');
    expect(installSteps('ios-browser')[0].title).toContain('Safari');
  });

  it('Telegram и in-app определяются раньше prompt и Safari', () => {
    expect(detectInstallEnvironment({
      userAgent: UA.telegramAndroid, hasPrompt: true,
    })).toBe('telegram');
    expect(detectInstallEnvironment({ userAgent: UA.telegramIos })).toBe('telegram');
    expect(detectInstallEnvironment({
      userAgent: UA.androidChrome, telegramWebView: true, hasPrompt: true,
    })).toBe('telegram');
    expect(detectInstallEnvironment({ userAgent: UA.instagram })).toBe('in-app');
    expect(detectInstallEnvironment({ userAgent: UA.androidWebView })).toBe('in-app');
    expect(detectInstallEnvironment({ userAgent: UA.iosWebView })).toBe('in-app');
    expect(installSteps('telegram')[0].title).toContain('системном браузере');
    expect(installSteps('in-app')[0].title).toContain('системном браузере');
  });
});

describe('pwa-install: повтор через 30 дней', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');

  it('отказ прячет предложение ровно на 30 дней, не навсегда', () => {
    const dismissedAt = now - INSTALL_REOFFER_MS + 1;
    expect(shouldOfferInstall({ environment: 'prompt', dismissedAt, now })).toBe(false);
    expect(shouldOfferInstall({
      environment: 'prompt', dismissedAt: now - INSTALL_REOFFER_MS, now,
    })).toBe(true);
    expect(shouldOfferInstall({ environment: 'ios-safari', dismissedAt: null, now })).toBe(true);
  });

  it('в профиле (force) отказ не прячет установку', () => {
    expect(shouldOfferInstall({
      environment: 'telegram', dismissedAt: now, now, force: true,
    })).toBe(true);
  });

  it('мусорный и будущий отказ не блокируют навсегда', () => {
    expect(parseInstallDismissed(null, now)).toBeNull();
    expect(parseInstallDismissed('мусор', now)).toBeNull();
    expect(parseInstallDismissed('-5', now)).toBeNull();
    expect(parseInstallDismissed(String(now + 10 * INSTALL_REOFFER_MS), now)).toBe(now);
  });
});

describe('pwa-install: переход в системный браузер и beta', () => {
  it('Android Telegram/in-app получают intent в Chrome с тем же путём', () => {
    expect(systemBrowserHref(
      'telegram', 'https://0n26.pages.dev/profile?x=1', UA.telegramAndroid,
    )).toBe('intent://0n26.pages.dev/profile?x=1#Intent;scheme=https;package=com.android.chrome;end');
    expect(systemBrowserHref(
      'in-app', 'https://0n26.github.io/', UA.androidWebView,
    )).toContain('intent://0n26.github.io/');
  });

  it('iOS и обычные браузеры intent не получают: копирование и инструкция', () => {
    expect(systemBrowserHref('telegram', 'https://0n26.pages.dev/', UA.telegramIos)).toBeNull();
    expect(systemBrowserHref('prompt', 'https://0n26.pages.dev/', UA.androidChrome)).toBeNull();
    expect(systemBrowserHref('in-app', 'не-url', UA.androidWebView)).toBeNull();
    expect(systemBrowserHref('in-app', 'javascript:alert(1)', UA.androidWebView)).toBeNull();
  });

  it('beta-канал явно по хосту preview и channel сборки', () => {
    expect(isBetaChannel('beta.0n26.pages.dev')).toBe(true);
    expect(isBetaChannel('0n26.pages.dev', 'beta')).toBe(true);
    expect(isBetaChannel('0n26.pages.dev', 'stable')).toBe(false);
    expect(isBetaChannel('0n26.github.io')).toBe(false);
  });
});
