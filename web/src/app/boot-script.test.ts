import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { resolveScheduleDate, studyWeek } from '@/components/public/schedule/schedule-params';
import { nearestStudyDay } from '@/lib/date';
import indexHtml from '../../index.html?raw';
import { BOOT_DATA_ID, type BootData } from './boot';

/**
 * Вбудований скрипт старту з index.html (другий `<script>` без атрибутів): виконуємо саме той текст, що
 * йде в браузер, і звіряємо адреси запитів наперед із тим, що потім питає застосунок.
 */
const BOOT_SCRIPT = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)][1]?.[1] ?? '';

/** Виконує вбудований скрипт так, як браузер: глобальні window, document, location, fetch. */
function execBoot() {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- саме текст скрипту з index.html і перевіряємо
  (new Function(BOOT_SCRIPT) as () => void)();
}

const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

const DATA: BootData = {
  api: '/api',
  entry: '/assets/index-A.js',
  modules: ['/assets/framework-B.js'],
  styles: '/assets/index-C.css',
  routes: [{ match: '^/g/[^/]+/?$', modules: ['/assets/GroupSchedulePage-D.js'], styles: ['/assets/WeekNav-E.css'] }],
};

interface Meta {
  today: string;
  studyDay: boolean;
  nextStudyDay?: { date: string };
}

const META: Meta = { today: '2026-11-19', studyDay: true };
const GROUPS = [
  { id: 'g-1', code: '3КІ1' },
  { id: 'g-2', code: '4КІ1' },
];

const fetchMock = vi.fn<typeof fetch>();
const requested = () => fetchMock.mock.calls.map(([input]) => urlOf(input));

function respond(url: string, meta: Meta = META): Response {
  const body = url.startsWith('/api/public/meta') ? meta : url === '/api/public/groups' ? GROUPS : [];
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function addBootData(data: BootData) {
  const element = document.createElement('script');
  element.type = 'application/json';
  element.id = BOOT_DATA_ID;
  element.textContent = JSON.stringify(data);
  document.body.append(element);
}

function runBoot(path: string, { data = DATA, meta = META }: { data?: BootData | null; meta?: Meta } = {}) {
  window.history.replaceState(null, '', path);
  fetchMock.mockImplementation((input) => Promise.resolve(respond(urlOf(input), meta)));
  if (data) addBootData(data);
  execBoot();
}

function clearHead() {
  document.head.querySelectorAll('link, script').forEach((node) => node.remove());
}

/**
 * Запасні таймери скрипту (500 мс) переживають тест: без прибирання вони спрацьовують, коли середовище jsdom
 * уже закрите («location is not defined» наприкінці прогону). Тож усі таймери тесту запам'ятовуємо й гасимо.
 */
const realSetTimeout = globalThis.setTimeout;
const pendingTimers: ReturnType<typeof setTimeout>[] = [];

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('setTimeout', ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    const id = realSetTimeout(handler, timeout, ...args);
    pendingTimers.push(id);
    return id;
  }));
});

afterEach(() => {
  pendingTimers.splice(0).forEach((id) => clearTimeout(id));
  fetchMock.mockReset();
  document.getElementById(BOOT_DATA_ID)?.remove();
  clearHead();
  delete window.__rozkladPrefetch;
  window.history.replaceState(null, '', '/');
  vi.useRealTimers();
});

describe('вбудований скрипт старту: код після першого малювання', () => {
  it('без списку (dev) нічого не робить: код підключає Vite', () => {
    runBoot('/', { data: null });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.__rozkladPrefetch).toBeUndefined();
  });

  it('видима вкладка: код і стилі — лише через кадр; спершу вхідний модуль, далі стилі й код сторінки', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    runBoot('/g/3%D0%9A%D0%861');

    expect(document.head.querySelector('script')).toBeNull();
    frames.shift()?.(0);
    expect(document.head.querySelector('script')).toBeNull();
    frames.shift()?.(16);

    const added = [...document.head.children].map((node) =>
      node instanceof HTMLScriptElement ? `script ${node.getAttribute('src')}` : `${node.getAttribute('rel')} ${node.getAttribute('href')}`,
    );
    expect(added).toEqual([
      'script /assets/index-A.js',
      'preload /assets/index-C.css',
      'preload /assets/WeekNav-E.css',
      'stylesheet /assets/index-C.css',
      'modulepreload /assets/framework-B.js',
      'modulepreload /assets/GroupSchedulePage-D.js',
    ]);
    expect(document.head.querySelector<HTMLLinkElement>('link[data-app-styles]')?.media).toBe('print');
    expect(document.head.querySelector('script')?.type).toBe('module');
  });

  it('є Paint Timing: стартує, щойно оболонку справді показано (first-contentful-paint), і лише раз', () => {
    let notify: ((list: { getEntries: () => Array<{ name: string }> }, observer: { disconnect: () => void }) => void) | null = null;
    const disconnect = vi.fn();
    const observe = vi.fn();
    class FakeObserver {
      static supportedEntryTypes = ['paint', 'largest-contentful-paint'];
      constructor(callback: typeof notify) {
        notify = callback;
      }
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal('PerformanceObserver', FakeObserver);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    runBoot('/');

    expect(observe).toHaveBeenCalledWith({ type: 'paint', buffered: true });
    notify!({ getEntries: () => [{ name: 'first-paint' }] }, { disconnect });
    expect(document.head.querySelector('script')).toBeNull();
    notify!({ getEntries: () => [{ name: 'first-contentful-paint' }] }, { disconnect });
    expect(document.head.querySelectorAll('script')).toHaveLength(1);
    expect(disconnect).toHaveBeenCalled();
  });

  it('кадр не настав за пів секунди — стартує однаково, і лише один раз', () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    runBoot('/');
    expect(document.head.querySelector('script')).toBeNull();
    vi.advanceTimersByTime(500);
    expect(document.head.querySelectorAll('script')).toHaveLength(1);
    frames.shift()?.(0);
    frames.shift()?.(16);
    expect(document.head.querySelectorAll('script')).toHaveLength(1);
  });

  it('прихована вкладка кадрів не малює — стартує одразу', () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    runBoot('/');
    expect(document.head.querySelectorAll('script')).toHaveLength(1);
  });
});

describe('вбудований скрипт старту: дані першої сторінки наперед', () => {
  it('головна: meta, довідники пошуку, дзвінки й заміни на сьогодні і на наступний навчальний день', async () => {
    runBoot('/', { meta: { ...META, nextStudyDay: { date: '2026-11-20' } } });
    await vi.waitFor(() => expect(requested()).toContain('/api/public/changes?date=2026-11-20'));
    expect(requested().sort()).toEqual(
      [
        '/api/public/meta',
        '/api/public/groups',
        '/api/public/teachers',
        '/api/public/rooms',
        '/api/public/bells?date=2026-11-19',
        '/api/public/changes?date=2026-11-19',
        '/api/public/changes?date=2026-11-20',
      ].sort(),
    );
  });

  it('головна у вихідний: лише заміни на наступний навчальний день, дзвінків на сьогодні немає', async () => {
    runBoot('/', { meta: { today: '2026-11-21', studyDay: false, nextStudyDay: { date: '2026-11-23' } } });
    await vi.waitFor(() => expect(requested()).toContain('/api/public/changes?date=2026-11-23'));
    expect(requested().some((url) => url.includes('date=2026-11-21'))).toBe(false);
  });

  it.each([
    ['', '2026-11-19'],
    ['?date=2026-11-24&view=week', '2026-11-19'],
    ['?date=2026-11-28', '2026-11-19'],
    ['?date=2026-02-31', '2026-11-21'],
  ])('група «%s»: тиждень той самий, що попросить сторінка', async (search, today) => {
    runBoot(`/g/3%D0%9A%D0%861${search}`, { meta: { today, studyDay: true } });
    const day = resolveScheduleDate(new URLSearchParams(search).get('date'), today);
    const { from, to } = studyWeek(day);
    await vi.waitFor(() => expect(requested()).toContain(`/api/public/schedule/group/g-1?from=${from}&to=${to}`));
    expect(requested()).toContain(`/api/public/bells?date=${day}`);
    expect(requested()).toContain('/api/public/bells');
    expect(requested()).toContain('/api/public/teachers');
  });

  it('групи немає в довіднику — розклад не запитує', async () => {
    runBoot('/g/9XX9');
    await vi.waitFor(() => expect(requested()).toContain('/api/public/bells?date=2026-11-19'));
    expect(requested().some((url) => url.includes('/schedule/'))).toBe(false);
  });

  it('викладач і аудиторія: розклад за id з адреси', async () => {
    runBoot('/t/t-7');
    await vi.waitFor(() => expect(requested()).toContain('/api/public/schedule/teacher/t-7?from=2026-11-16&to=2026-11-20'));
    fetchMock.mockClear();
    delete window.__rozkladPrefetch;
    runBoot('/r/r%2012');
    await vi.waitFor(() => expect(requested()).toContain('/api/public/schedule/room/r%2012?from=2026-11-16&to=2026-11-20'));
    expect(requested()).toContain('/api/public/rooms');
  });

  it.each([
    ['', '2026-11-21'],
    ['?date=2026-11-17', '2026-11-19'],
  ])('заміни «%s»: дата та сама, що на сторінці (вихідні → понеділок)', async (search, today) => {
    runBoot(`/changes${search}`, { meta: { today, studyDay: false } });
    const raw = new URLSearchParams(search).get('date');
    await vi.waitFor(() => expect(requested().some((url) => url.startsWith('/api/public/changes'))).toBe(true));
    expect(requested()).toContain(`/api/public/changes?date=${nearestStudyDay(raw ?? today)}`);
    expect(requested()).toContain('/api/public/groups');
  });

  it('є сесія входу (персонал): розклад і заміни не запитує — їх просять з токеном', async () => {
    window.sessionStorage.setItem('oidc.user:http://localhost/auth:rozklad-web', '{}');
    runBoot('/changes');
    await vi.waitFor(() => expect(requested()).toContain('/api/public/groups'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(requested().some((url) => url.startsWith('/api/public/changes'))).toBe(false);
  });

  it('meta не прийшла — залежних запитів немає, і помилка не лишається неперехопленою', async () => {
    window.history.replaceState(null, '', '/changes');
    fetchMock.mockImplementation((input) =>
      urlOf(input).includes('meta') ? Promise.reject(new TypeError('offline')) : Promise.resolve(respond(urlOf(input))),
    );
    addBootData(DATA);
    execBoot();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(requested()).toEqual(['/api/public/meta', '/api/public/groups']);
  });

  it('застосунок бере відповідь запиту наперед замість власного запиту — один раз', async () => {
    runBoot('/changes');
    await vi.waitFor(() => expect(requested()).toContain('/api/public/changes?date=2026-11-19'));
    expect(await api.get('/public/groups', undefined, { auth: false })).toEqual(GROUPS);
    expect(requested().filter((url) => url === '/api/public/groups')).toHaveLength(1);

    await api.get('/public/groups', undefined, { auth: false });
    expect(requested().filter((url) => url === '/api/public/groups')).toHaveLength(2);
  });
});
