import { describe, expect, it } from 'vitest';
import { androidIntentUrl, cameFromTelegram, detectInAppBrowser, externalBrowserUrl } from './inAppBrowser';

const UA = {
  telegramAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 Telegram-Android/11.5.3 (Google Pixel 7; Android 14; SDK 34; HIGH)',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  instagramIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101',
  facebookAndroid:
    'Mozilla/5.0 (Linux; Android 13; SM-A536B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.40.108;]',
  androidWebView: 'Mozilla/5.0 (Linux; Android 14; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  ipadSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  desktopChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
};

describe('detectInAppBrowser', () => {
  it('Telegram on Android by its user agent', () => {
    expect(detectInAppBrowser({ userAgent: UA.telegramAndroid })).toEqual({ kind: 'telegram', os: 'android' });
  });

  it('Telegram by its bridge object even with a plain Safari user agent (iOS in-app browser)', () => {
    expect(detectInAppBrowser({ userAgent: UA.iphoneSafari, globals: { TelegramWebviewProxy: { postEvent: () => undefined } } })).toEqual({
      kind: 'telegram',
      os: 'ios',
    });
    expect(detectInAppBrowser({ userAgent: UA.iphoneSafari, globals: { TelegramWebview: {} } }).kind).toBe('telegram');
  });

  it('Instagram, Facebook and a bare Android WebView', () => {
    expect(detectInAppBrowser({ userAgent: UA.instagramIos })).toEqual({ kind: 'instagram', os: 'ios' });
    expect(detectInAppBrowser({ userAgent: UA.facebookAndroid })).toEqual({ kind: 'facebook', os: 'android' });
    expect(detectInAppBrowser({ userAgent: UA.androidWebView })).toEqual({ kind: 'webview', os: 'android' });
  });

  it('regular browsers are not in-app; iPadOS with a Mac user agent counts as iOS', () => {
    expect(detectInAppBrowser({ userAgent: UA.androidChrome })).toEqual({ kind: null, os: 'android' });
    expect(detectInAppBrowser({ userAgent: UA.iphoneSafari, globals: { TelegramWebviewProxy: undefined } })).toEqual({ kind: null, os: 'ios' });
    expect(detectInAppBrowser({ userAgent: UA.ipadSafari, maxTouchPoints: 5 })).toEqual({ kind: null, os: 'ios' });
    expect(detectInAppBrowser({ userAgent: UA.ipadSafari, maxTouchPoints: 0 })).toEqual({ kind: null, os: 'other' });
    expect(detectInAppBrowser({ userAgent: UA.desktopChrome, globals: {} })).toEqual({ kind: null, os: 'other' });
  });

  it('reads the real navigator by default (jsdom is a regular browser)', () => {
    expect(detectInAppBrowser().kind).toBeNull();
  });
});

describe('cameFromTelegram', () => {
  it('the bot mark on the page itself or inside returnTo', () => {
    expect(cameFromTelegram('?from=tg')).toBe(true);
    expect(cameFromTelegram(`?returnTo=${encodeURIComponent('/s?from=tg')}`)).toBe(true);
    expect(cameFromTelegram(`?returnTo=${encodeURIComponent('/s/grades?week=2&from=tg#top')}`)).toBe(true);
  });

  it('no mark, another value or a lookalike parameter', () => {
    expect(cameFromTelegram('')).toBe(false);
    expect(cameFromTelegram('?from=mail')).toBe(false);
    expect(cameFromTelegram(`?returnTo=${encodeURIComponent('/s')}`)).toBe(false);
    expect(cameFromTelegram(`?returnTo=${encodeURIComponent('/s?xfrom=tg')}`)).toBe(false);
  });
});

describe('externalBrowserUrl', () => {
  it('drops the bot mark from the page and from returnTo, keeps the rest and the fragment', () => {
    const href = `https://rozklad.example/login?from=tg&returnTo=${encodeURIComponent('/s/grades?from=tg&week=2')}#x`;
    const url = new URL(externalBrowserUrl(href));
    expect(url.searchParams.get('from')).toBeNull();
    expect(url.searchParams.get('returnTo')).toBe('/s/grades?week=2');
    expect(url.hash).toBe('#x');
  });

  it('leaves an address without the mark unchanged', () => {
    expect(externalBrowserUrl('https://rozklad.example/login?returnTo=%2Fs')).toBe('https://rozklad.example/login?returnTo=%2Fs');
  });
});

describe('androidIntentUrl', () => {
  it('opens the same address in the default browser, without the bot mark', () => {
    expect(androidIntentUrl('https://rozklad.example/login?from=tg&returnTo=%2Fs')).toBe(
      'intent://rozklad.example/login?returnTo=%2Fs#Intent;scheme=https;end',
    );
  });

  it('keeps the port and the scheme of a local stand; the fragment cannot travel', () => {
    expect(androidIntentUrl('http://127.0.0.1:8088/login#secret')).toBe('intent://127.0.0.1:8088/login#Intent;scheme=http;end');
  });
});
