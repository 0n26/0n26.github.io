// Чистая логика онбординга установки PWA (ADR 0024, этап 4): определение
// среды (Android/desktop prompt, iOS Safari, iOS не-Safari, Telegram,
// in-app браузеры), повтор предложения через 30 дней после отказа и
// переход в системный браузер там, где установить из текущего нельзя.
// Компонент — src/ui/InstallPrompt.tsx (ленивый чанк, главный не несёт).

import { STORAGE_KEYS } from './schemas';

/** Ключ отказа от предложения установки (localStorage, epoch ms). */
export const INSTALL_DISMISSED_KEY = STORAGE_KEYS.installDismissed;
/** Повторное предложение не раньше чем через 30 дней после отказа. */
export const INSTALL_REOFFER_MS = 30 * 24 * 60 * 60 * 1000;

export type InstallEnvironment =
  | 'installed'
  | 'prompt' // Chromium: есть beforeinstallprompt (Android/desktop)
  | 'ios-safari' // пошагово «Поделиться → На экран „Домой"»
  | 'ios-browser' // Chrome/Firefox на iOS: сначала открыть в Safari
  | 'telegram' // встроенный браузер Telegram
  | 'in-app' // прочие in-app браузеры и webview
  | 'unsupported'; // устанавливать нечем (нет prompt, не iOS)

export interface InstallSignals {
  userAgent: string;
  maxTouchPoints?: number;
  /** display-mode standalone/minimal-ui/fullscreen или iOS navigator.standalone. */
  standalone?: boolean;
  /** Событие beforeinstallprompt уже перехвачено страницей. */
  hasPrompt?: boolean;
  /** window.TelegramWebviewProxy / TelegramWebApp, если инжектятся. */
  telegramWebView?: boolean;
}

const IN_APP_PATTERNS: readonly RegExp[] = [
  /FBAN|FBAV|FB_IAB/i, // Facebook
  /Instagram/i,
  /MicroMessenger/i, // WeChat
  /\bLine\//i,
  /VKAndroidApp|VKClient|vk\.com/i,
  /OKApp|Odnoklassniki/i,
  /Snapchat/i,
  /Twitter/i,
  /WhatsApp/i,
  /Discord/i,
  /; wv\)/i, // Android WebView
];

export function isIosDevice(userAgent: string, maxTouchPoints = 0): boolean {
  return /iphone|ipad|ipod/i.test(userAgent)
    // iPadOS 13+ маскируется под macOS, выдаёт его только touch.
    || (/macintosh/i.test(userAgent) && maxTouchPoints > 1);
}

export function isTelegramEnvironment(signals: InstallSignals): boolean {
  return signals.telegramWebView === true || /telegram/i.test(signals.userAgent);
}

export function isInAppBrowser(userAgent: string): boolean {
  if (IN_APP_PATTERNS.some((pattern) => pattern.test(userAgent))) return true;
  // iOS WKWebView: AppleWebKit есть, токена Safari нет (у настоящего
  // Safari он всегда есть); CriOS/FxiOS/EdgiOS — отдельные браузеры,
  // не in-app, у них свой сценарий ios-browser.
  if (/iphone|ipad|ipod/i.test(userAgent)
    && /applewebkit/i.test(userAgent)
    && !/safari/i.test(userAgent)
    && !/crios|fxios|edgios|opios/i.test(userAgent)) return true;
  return false;
}

/**
 * Среда установки. Порядок важен: установленная PWA не предлагает ничего,
 * Telegram/in-app не умеют установку даже при живом prompt-совместимом UA,
 * iOS не-Safari ведём в Safari, а не в пошаговую инструкцию Safari.
 */
export function detectInstallEnvironment(signals: InstallSignals): InstallEnvironment {
  if (signals.standalone) return 'installed';
  const ua = signals.userAgent;
  if (isTelegramEnvironment(signals)) return 'telegram';
  if (isInAppBrowser(ua)) return 'in-app';
  if (isIosDevice(ua, signals.maxTouchPoints ?? 0)) {
    if (/crios|fxios|edgios|opios/i.test(ua)) return 'ios-browser';
    return /safari/i.test(ua) ? 'ios-safari' : 'in-app';
  }
  if (signals.hasPrompt) return 'prompt';
  return 'unsupported';
}

/** Отказ из localStorage: мусор и будущее время не блокируют навсегда. */
export function parseInstallDismissed(raw: string | null, now: number): number | null {
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(value, now);
}

/**
 * Предлагать ли установку сейчас: установленная PWA — никогда; force
 * (профиль) — всегда, кроме установленной; отказ — повтор через 30 дней.
 */
export function shouldOfferInstall(input: {
  environment: InstallEnvironment;
  dismissedAt: number | null;
  now: number;
  force?: boolean;
}): boolean {
  if (input.environment === 'installed') return false;
  if (input.force) return true;
  if (input.environment === 'unsupported') return false;
  if (input.dismissedAt === null) return true;
  return input.now - input.dismissedAt >= INSTALL_REOFFER_MS;
}

/** Когда предложение вернётся после отказа (для честной подписи). */
export function installReofferAt(dismissedAt: number): number {
  return dismissedAt + INSTALL_REOFFER_MS;
}

/**
 * Ссылка перехода в системный браузер. Android in-app/Telegram умеют
 * intent:// в Chrome; на iOS форсить внешний браузер нельзя — там
 * копирование ссылки и инструкция, поэтому null.
 */
export function systemBrowserHref(
  environment: InstallEnvironment,
  url: string,
  userAgent: string,
): string | null {
  if (environment !== 'telegram' && environment !== 'in-app') return null;
  if (!/android/i.test(userAgent)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const target = `${parsed.host}${parsed.pathname}${parsed.search}`;
  return `intent://${target}#Intent;scheme=${parsed.protocol.replace(':', '')};`
    + 'package=com.android.chrome;end';
}

/** Beta-канал явно: хост preview или channel сборки из identity/manifest. */
export function isBetaChannel(hostname: string, channel?: string | null): boolean {
  return channel === 'beta' || hostname === 'beta.0n26.pages.dev'
    || hostname.startsWith('beta.');
}

export interface InstallStep { title: string; text: string }

/** Пошаговые инструкции по средам; prompt-среда ставится одной кнопкой. */
export function installSteps(environment: InstallEnvironment): InstallStep[] {
  switch (environment) {
    case 'ios-safari':
      return [
        { title: 'Нажмите «Поделиться»', text: 'Кнопка со стрелкой вверх внизу Safari (на iPad — вверху).' },
        { title: 'Выберите «На экран „Домой"»', text: 'Прокрутите список действий вниз, если пункта не видно сразу.' },
        { title: 'Нажмите «Добавить»', text: 'Иконка AnHub появится на домашнем экране, каталог будет работать офлайн.' },
      ];
    case 'ios-browser':
      return [
        { title: 'Откройте AnHub в Safari', text: 'Этот браузер на iOS не умеет добавлять приложения на домашний экран — это умеет только Safari.' },
        { title: 'В Safari нажмите «Поделиться»', text: 'Кнопка со стрелкой вверх внизу экрана.' },
        { title: '«На экран „Домой"» → «Добавить»', text: 'Иконка AnHub появится на домашнем экране.' },
      ];
    case 'telegram':
      return [
        { title: 'Откройте AnHub в системном браузере', text: 'Внутри Telegram приложение не устанавливается. Меню «⋯» вверху → «Открыть в браузере», либо скопируйте ссылку ниже.' },
        { title: 'Установите из браузера', text: 'На Android браузер сам предложит установку, на iPhone в Safari: «Поделиться» → «На экран „Домой"».' },
      ];
    case 'in-app':
      return [
        { title: 'Откройте AnHub в системном браузере', text: 'Встроенный браузер этого приложения не умеет установку. Ищите в его меню «Открыть в браузере» или скопируйте ссылку ниже.' },
        { title: 'Установите из браузера', text: 'На Android браузер сам предложит установку, на iPhone в Safari: «Поделиться» → «На экран „Домой"».' },
      ];
    case 'prompt':
      return [
        { title: 'Нажмите «Установить AnHub»', text: 'Браузер покажет системное подтверждение установки.' },
        { title: 'Подтвердите установку', text: 'Иконка появится на домашнем экране или в списке приложений, каталог будет работать офлайн.' },
      ];
    default:
      return [];
  }
}

export function installEnvironmentLabel(environment: InstallEnvironment): string {
  switch (environment) {
    case 'installed': return 'Приложение уже установлено';
    case 'prompt': return 'Установка доступна в этом браузере';
    case 'ios-safari': return 'Установка через Safari';
    case 'ios-browser': return 'Сначала откройте в Safari';
    case 'telegram': return 'Сначала откройте в системном браузере';
    case 'in-app': return 'Сначала откройте в системном браузере';
    default: return 'Установка в этом браузере недоступна';
  }
}
