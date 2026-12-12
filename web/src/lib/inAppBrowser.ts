/**
 * In-app browsers (ROADMAP §5.6). A link from the Telegram bot opens in Telegram's own window, and Google refuses
 * OAuth there (`disallowed_useragent`). Instagram and Facebook do the same; so does any Android WebView. The sign-in
 * and claim pages detect such a window and offer «Відкрийте в браузері» before the person tries to sign in.
 *
 * Detection is best effort: `TelegramWebviewProxy` / `TelegramWebview` (Telegram's in-app browser on Android and
 * iOS), user-agent markers (`Telegram`, `Instagram`, `FBAN`/`FBAV`/`FB_IAB`/`FBIOS`) and the Android WebView marker
 * `; wv)`. Links sent by the bot carry `?from=tg`, so the page can show the hint even when nothing is detected.
 */

export type InAppBrowserKind = 'telegram' | 'instagram' | 'facebook' | 'webview';
export type MobileOs = 'android' | 'ios' | 'other';

export interface InAppBrowserInfo {
  /** The in-app browser, or `null` in a regular browser. */
  kind: InAppBrowserKind | null;
  os: MobileOs;
}

/** What detection reads; tests pass their own. */
export interface BrowserEnvironment {
  userAgent: string;
  /** `navigator.maxTouchPoints`: iPadOS reports a Mac user agent. */
  maxTouchPoints?: number;
  /** The window object (or a stand-in) for the Telegram bridges. */
  globals?: object;
}

/** The query parameter the bot adds to its links. */
export const FROM_PARAM = 'from';
export const FROM_TELEGRAM = 'tg';

/** Shown in the hint: «Telegram відкрив сторінку у своєму вікні». */
export const IN_APP_NAME: Readonly<Record<InAppBrowserKind, string>> = {
  telegram: 'Telegram',
  instagram: 'Instagram',
  facebook: 'Facebook',
  webview: 'Застосунок',
};

function currentEnvironment(): BrowserEnvironment {
  if (typeof navigator === 'undefined') return { userAgent: '' };
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    globals: typeof window === 'undefined' ? undefined : window,
  };
}

function hasBridge(globals: object | undefined, name: string): boolean {
  if (!globals) return false;
  const value = (globals as Record<string, unknown>)[name];
  return value !== undefined && value !== null;
}

function osOf({ userAgent, maxTouchPoints = 0 }: BrowserEnvironment): MobileOs {
  if (/Android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  // iPadOS 13+ says «Macintosh»; only a touch screen tells it apart
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios';
  return 'other';
}

/** Detects an in-app browser in the current window (or in the given environment). */
export function detectInAppBrowser(env: BrowserEnvironment = currentEnvironment()): InAppBrowserInfo {
  const { userAgent, globals } = env;
  const os = osOf(env);
  let kind: InAppBrowserKind | null = null;
  if (hasBridge(globals, 'TelegramWebviewProxy') || hasBridge(globals, 'TelegramWebview') || /Telegram/i.test(userAgent)) {
    kind = 'telegram';
  } else if (/Instagram/i.test(userAgent)) {
    kind = 'instagram';
  } else if (/FBAN|FBAV|FB_IAB|FBIOS/.test(userAgent)) {
    kind = 'facebook';
  } else if (os === 'android' && /; wv\)/.test(userAgent)) {
    kind = 'webview';
  }
  return { kind, os };
}

function hasTelegramMark(params: URLSearchParams): boolean {
  return params.get(FROM_PARAM) === FROM_TELEGRAM;
}

/** The return path (`returnTo`) with `from=tg` dropped; other paths unchanged. */
function withoutMark(path: string): string {
  const [beforeHash, ...hash] = path.split('#');
  const [pathname, query = ''] = (beforeHash ?? '').split('?');
  const params = new URLSearchParams(query);
  if (!hasTelegramMark(params)) return path;
  params.delete(FROM_PARAM);
  const rest = params.toString();
  return `${pathname}${rest ? `?${rest}` : ''}${hash.length > 0 ? `#${hash.join('#')}` : ''}`;
}

/**
 * Whether the page was opened from a bot link: `?from=tg` on the page itself or inside its `returnTo` (the cabinet
 * sends a guest to `/login?returnTo=/s?from=tg`).
 */
export function cameFromTelegram(search: string): boolean {
  const params = new URLSearchParams(search);
  if (hasTelegramMark(params)) return true;
  const returnTo = params.get('returnTo');
  if (!returnTo?.includes('?')) return false;
  return hasTelegramMark(new URLSearchParams(returnTo.slice(returnTo.indexOf('?') + 1).split('#')[0]));
}

/**
 * The address to open in the real browser: the same page without the bot mark (there the page signs in at once
 * instead of showing the hint again). The fragment is kept.
 */
export function externalBrowserUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(FROM_PARAM);
  const returnTo = url.searchParams.get('returnTo');
  if (returnTo) url.searchParams.set('returnTo', withoutMark(returnTo));
  return url.toString();
}

/**
 * Android: an `intent://` link makes the system open the address in the default browser instead of the WebView
 * (`intent://host/path?query#Intent;scheme=https;end`). The intent syntax takes the fragment, so a fragment of the
 * address is dropped: a page that keeps data there (the claim code) must keep it elsewhere before using this.
 */
export function androidIntentUrl(href: string): string {
  const url = new URL(externalBrowserUrl(href));
  const scheme = url.protocol.replace(/:$/, '');
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${scheme};end`;
}
