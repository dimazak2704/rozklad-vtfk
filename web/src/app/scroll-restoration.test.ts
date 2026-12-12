import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import { createMemoryRouter, RouterProvider, ScrollRestoration } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetScrollOnFreshLoad, SCROLL_POSITIONS_KEY, scrollKey } from './scroll-restoration';

function loadedAs(type: NavigationTimingType | null, path = '/g/4КІ3', state: unknown = null) {
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
    type ? ([{ type, name: `http://localhost${path}` }] as unknown as PerformanceEntryList) : [],
  );
  window.history.replaceState(state, '', path);
}

function store(positions: Record<string, number>) {
  sessionStorage.setItem(SCROLL_POSITIONS_KEY, JSON.stringify(positions));
}

function saved(): Record<string, number> | null {
  const raw = sessionStorage.getItem(SCROLL_POSITIONS_KEY);
  return raw ? (JSON.parse(raw) as Record<string, number>) : null;
}

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('scrollKey', () => {
  it('gives the first entry of a document a key of its own address', () => {
    expect(scrollKey({ key: 'default', pathname: '/about', search: '' })).toBe('/about');
    expect(scrollKey({ key: 'default', pathname: '/g/4КІ3', search: '?week=2' })).toBe('/g/4КІ3?week=2');
  });

  it('keeps the history key of later entries', () => {
    expect(scrollKey({ key: 'abc', pathname: '/about', search: '' })).toBe('abc');
  });
});

describe('forgetScrollOnFreshLoad', () => {
  it('forgets the offset saved for the address of a freshly opened first entry', () => {
    store({ '/changes': 1500, '/about': 700, abc: 300 });
    loadedAs('navigate', '/changes');

    forgetScrollOnFreshLoad();

    expect(saved()).toEqual({ '/about': 700, abc: 300 });
  });

  it('forgets the offset of the current history entry when it has its own key', () => {
    store({ '/g/4КІ3': 1500, abc: 300 });
    loadedAs('navigate', '/g/4КІ3', { key: 'abc' });

    forgetScrollOnFreshLoad();

    expect(saved()).toEqual({ '/g/4КІ3': 1500 });
  });

  it('keeps offsets when the document is reached with back or forward', () => {
    store({ '/g/4КІ3': 1500, abc: 300 });
    loadedAs('back_forward');

    forgetScrollOnFreshLoad();

    expect(saved()).toEqual({ '/g/4КІ3': 1500, abc: 300 });
  });

  it('keeps the offset on a reload of an ordinary page', () => {
    store({ '/about': 1500, abc: 300 });
    loadedAs('reload', '/about');

    forgetScrollOnFreshLoad();

    expect(saved()).toEqual({ '/about': 1500, abc: 300 });
  });

  it('starts the home page at the top even after a reload', () => {
    store({ '/': 1500, abc: 300 });
    loadedAs('reload', '/');

    forgetScrollOnFreshLoad();

    expect(saved()).toEqual({ abc: 300 });
  });

  it('does nothing without navigation timing or saved offsets', () => {
    store({ '/g/4КІ3': 1500 });
    loadedAs(null);
    forgetScrollOnFreshLoad();
    expect(saved()).toEqual({ '/g/4КІ3': 1500 });

    sessionStorage.clear();
    loadedAs('navigate');
    forgetScrollOnFreshLoad();
    expect(saved()).toBeNull();
  });

  it('survives a damaged record', () => {
    sessionStorage.setItem(SCROLL_POSITIONS_KEY, '{not json');
    loadedAs('navigate');

    expect(() => forgetScrollOnFreshLoad()).not.toThrow();
    expect(sessionStorage.getItem(SCROLL_POSITIONS_KEY)).toBe('{not json');
  });
});

describe('scroll offsets across documents of one tab', () => {
  /** One document: the boot cleanup, then a router whose first entry (key `default`) is `path`. */
  function openDocument(type: NavigationTimingType, path: string) {
    loadedAs(type, path);
    forgetScrollOnFreshLoad();
    const router = createMemoryRouter(
      [{ path: '*', element: createElement(ScrollRestoration, { getKey: scrollKey }) }],
      { initialEntries: [path] },
    );
    return render(createElement(RouterProvider, { router }));
  }

  function leaveAt(y: number) {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: y });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
  }

  it('brings Back to the offset of the page itself, not of the document opened after it', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    const about = openDocument('navigate', '/about');
    leaveAt(1500);
    about.unmount();

    const changes = openDocument('navigate', '/changes');
    expect(scrollTo).not.toHaveBeenCalledWith(0, 1500);
    leaveAt(800);
    changes.unmount();

    scrollTo.mockClear();
    openDocument('back_forward', '/about');

    expect(scrollTo).toHaveBeenCalledWith(0, 1500);
    expect(scrollTo).not.toHaveBeenCalledWith(0, 800);
    expect(saved()).toEqual({ '/about': 1500, '/changes': 800 });
  });

  it('opens the same page again from the top when it is reached by a link', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    const about = openDocument('navigate', '/about');
    leaveAt(1500);
    about.unmount();

    scrollTo.mockClear();
    openDocument('navigate', '/about');

    expect(scrollTo).not.toHaveBeenCalledWith(0, 1500);
  });
});
