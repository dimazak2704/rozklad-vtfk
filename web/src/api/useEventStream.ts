import { useEffect, useEffectEvent, useState } from 'react';
import { getAccessToken } from '@/auth/session';
import { buildUrl } from './client';
import { errorFromResponse } from './errors';
import { whenAnotherTabIsViewed } from './live-tabs';
import { backoffDelay, createSseParser, type SseMessage } from './sse';
import type { ServerEvent, ServerEventType } from './types';

export type EventStreamStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface UseEventStreamOptions {
  /** Шлях відносно /api. */
  path?: string;
  /** Підключатися лише коли користувач увійшов. */
  enabled?: boolean;
  onEvent: (event: ServerEvent) => void;
  /**
   * Потік відкрився. `resumed` — це не перша спроба: між попереднім потоком (чи завантаженням сторінки)
   * і цим події могли загубитися, бо сервер їх не повторює.
   */
  onOpen?: (info: { resumed: boolean }) => void;
  /** Без жодних байтів довше за цей час вважаємо зʼєднання завислим (сервер шле ping кожні 25 с). */
  stallTimeoutMs?: number;
}

export interface EventStreamState {
  status: EventStreamStatus;
  /** Коли прийшла остання подія (не ping). */
  lastEventAt: number | null;
  /** Скільки поспіль невдалих спроб. */
  failures: number;
  /** Сервер відмовив, бо в цієї людини забагато відкритих вкладок (429): його пояснення. */
  tooManyTabs?: string | null;
}

const TOO_MANY_TABS = 'Закрийте зайві вкладки, і ця підключиться сама.';
/** Довше за це не чекаємо, навіть якщо сервер просить. */
const MAX_RETRY_AFTER_MS = 60_000;

/** `Retry-After` у секундах → мілісекунди; немає чи дата замість числа — 0. */
function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get('Retry-After') ?? 0);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) : 0;
}

const KNOWN_EVENTS: ReadonlySet<string> = new Set<ServerEventType>([
  'change.updated',
  'absence.created',
  'absence.updated',
  'generation.progress',
  'generation.completed',
  'order.published',
  'schedule.changed',
  'ping',
]);

/** Ключ у sessionStorage: він переживає перезавантаження вкладки, але не переходить в інші вкладки. */
export const TAB_ID_KEY = 'rozklad.sse-tab';
/** Подія сервера: цей потік замінено новішим потоком тієї самої вкладки, далі він закриється. */
const STREAM_REPLACED = 'stream.replaced';

function newTabId(): string | null {
  const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : null;
  try {
    if (id) sessionStorage.setItem(TAB_ID_KEY, id);
  } catch {
    // без sessionStorage вкладка просто не матиме сталого номера
  }
  return id;
}

/**
 * Номер вкладки для заголовка X-Tab-Id. Сервер за ним замінює старий потік цієї вкладки новим, тож часті
 * перезавантаження не впираються в ліміт потоків (раніше — 429 «Забагато вкладок»).
 */
export function tabId(): string | null {
  try {
    const stored = sessionStorage.getItem(TAB_ID_KEY);
    if (stored) return stored;
  } catch {
    return null;
  }
  return newTabId();
}

function toServerEvent(message: SseMessage): ServerEvent | null {
  if (!KNOWN_EVENTS.has(message.event)) return null;
  let data: unknown = message.data;
  try {
    data = JSON.parse(message.data);
  } catch {
    // ping може бути порожнім або текстовим
  }
  return { type: message.event, data, id: message.id } as ServerEvent;
}

/**
 * Підписка на GET /api/events/stream через fetch (щоб передати Bearer-токен).
 * Перепідключається з експоненційною затримкою, надсилає Last-Event-ID, рве завислі зʼєднання,
 * одразу пробує знову, коли вкладка повертається або зʼявляється мережа.
 *
 * Прихована вкладка віддає потік тій, на яку дивляться, а відкрита у фоні чекає, доки на неї глянуть: див. live-tabs.
 * Після повернення потік відкривається як відновлений, тож сторінка перечитує пропущене.
 *
 * Потік завжди один: кожне підключення має свій номер, і все, що належить старому (перерване читання,
 * його помилка, його повтор), мовчки завершується. Розмонтування рве потік і скасовує таймери.
 */
export function useEventStream({
  path = '/events/stream',
  enabled = true,
  onEvent,
  onOpen,
  stallTimeoutMs = 60_000,
}: UseEventStreamOptions): EventStreamState {
  const [state, setState] = useState<EventStreamState>({ status: 'idle', lastEventAt: null, failures: 0 });
  const emit = useEffectEvent((event: ServerEvent) => onEvent(event));
  const opened = useEffectEvent((resumed: boolean) => onOpen?.({ resumed }));

  useEffect(() => {
    if (!enabled) return undefined;

    let disposed = false;
    let attempt = 0;
    let retryBaseMs = 1000;
    let lastEventId: string | undefined;
    let controller: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    let open = false;
    /** Номер поточного підключення: старше підключення нічого не планує й не доставляє. */
    let generation = 0;

    const update = (patch: Partial<EventStreamState>) => {
      if (!disposed) setState((prev) => ({ ...prev, ...patch }));
    };

    const clearTimers = () => {
      if (retryTimer) clearTimeout(retryTimer);
      if (stallTimer) clearTimeout(stallTimer);
      retryTimer = null;
      stallTimer = null;
    };

    const scheduleReconnect = ({ fatal = false, waitMs = 0, tooManyTabs = null }: { fatal?: boolean; waitMs?: number; tooManyTabs?: string | null } = {}) => {
      open = false;
      if (disposed) return;
      clearTimers();
      attempt += 1;
      if (fatal) {
        update({ status: 'closed', failures: attempt, tooManyTabs });
        return;
      }
      update({ status: 'reconnecting', failures: attempt, tooManyTabs });
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void connect();
      }, Math.max(backoffDelay(attempt - 1, retryBaseMs), waitMs));
    };

    async function connect(): Promise<void> {
      if (disposed) return;
      const current = ++generation;
      const isCurrent = () => !disposed && current === generation;
      clearTimers();
      // попередній потік не переживає нового: рвемо його, а його catch побачить, що він уже не поточний
      controller?.abort();
      const own = new AbortController();
      controller = own;
      open = false;
      update({ status: attempt === 0 ? 'connecting' : 'reconnecting' });

      const headers: Record<string, string> = { Accept: 'text/event-stream', 'Cache-Control': 'no-cache' };
      const token = await getAccessToken();
      if (!isCurrent()) return;
      if (token) headers.Authorization = `Bearer ${token}`;
      if (lastEventId) headers['Last-Event-ID'] = lastEventId;
      const tab = tabId();
      if (tab) headers['X-Tab-Id'] = tab;

      const armStall = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => own.abort(), stallTimeoutMs);
      };

      try {
        const response = await fetch(buildUrl(path), { headers, signal: own.signal, cache: 'no-store' });
        if (!isCurrent()) {
          own.abort();
          return;
        }
        if (response.status === 401 || response.status === 403) {
          // без прав повтори нічого не дадуть; 401 ще раз спробуємо після оновлення токена
          scheduleReconnect({ fatal: response.status === 403 || attempt >= 3 });
          return;
        }
        if (!response.ok || !response.body) {
          // 429 (забагато вкладок) і 503 кажуть, коли пробувати знову: частіші спроби лише навантажили б сервер
          const tooManyTabs = response.status === 429 ? (await errorFromResponse(response)).detail || TOO_MANY_TABS : null;
          if (isCurrent()) scheduleReconnect({ waitMs: retryAfterMs(response), tooManyTabs });
          return;
        }

        const resumed = current > 1;
        attempt = 0;
        open = true;
        update({ status: 'open', failures: 0, tooManyTabs: null });
        armStall();
        opened(resumed);

        const parser = createSseParser({
          onMessage: (message) => {
            if (!isCurrent()) return;
            if (message.id) lastEventId = message.id;
            if (message.event === STREAM_REPLACED) {
              // браузер продублював вкладку разом із sessionStorage: беремо свій номер, і сервер далі
              // не замінятиме потоки двох вкладок одна одною; потік закриється, і ми підключимося знову
              newTabId();
              return;
            }
            const event = toServerEvent(message);
            if (!event) return;
            if (event.type !== 'ping') update({ lastEventAt: Date.now() });
            emit(event);
          },
          onRetry: (ms) => {
            retryBaseMs = ms;
          },
        });

        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (!isCurrent()) return;
          if (done) break;
          armStall();
          parser.push(value);
        }
        scheduleReconnect();
      } catch {
        // перервали ми самі (новий потік, розмонтування) — нічого не плануємо; завис чи впала мережа — повтор
        if (isCurrent()) scheduleReconnect();
      }
    }

    const reconnectNow = () => {
      if (disposed) return;
      if (document.visibilityState !== 'visible') return;
      attempt = 0;
      void connect();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !open) reconnectNow();
    };

    /** Інша вкладка вже на екрані: рвемо потік без повторів, `onVisibility` підключить знову. */
    const release = () => {
      if (disposed || !controller) return;
      generation += 1;
      clearTimers();
      controller.abort();
      controller = null;
      open = false;
      attempt = 0;
      update({ status: 'idle', failures: 0, tooManyTabs: null });
    };

    // відкрита у фоні: підключення відкладаємо, а перше тоді — вже «відновлення»: дані завантажено раніше за потік
    if (document.visibilityState === 'hidden') generation = 1;
    else void connect();
    const stopWatchingTabs = whenAnotherTabIsViewed(release);
    window.addEventListener('online', reconnectNow);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      generation += 1;
      clearTimers();
      controller?.abort();
      controller = null;
      stopWatchingTabs();
      window.removeEventListener('online', reconnectNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, path, stallTimeoutMs]);

  return state;
}
