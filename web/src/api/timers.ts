import type { TimeoutCallback, TimeoutProvider } from '@tanstack/react-query';

/**
 * Коротші таймери (паузи між повторами запиту до 1 с) йдуть у браузер як є: їхній час не зсуваємо. Довші паузи
 * повторів ділять таймер, як і решта довгих.
 */
export const MIN_SHARED_DELAY_MS = 1000;
/** На скільки пізніше може спрацювати довгий таймер, щоб ділити таймер браузера із сусідом. */
export const SHARED_SLACK_MS = 250;

interface Slot {
  /** Коли спрацює таймер браузера (для інтервалу — коли його запустили: з ним ділять лише інтервали, запущені тієї ж мілісекунди). */
  at: number;
  /** Період інтервалу; `null` — одноразовий таймер. */
  period: number | null;
  /** Таймер браузера; ставиться одразу після створення слота. */
  handle?: ReturnType<typeof setTimeout>;
  callbacks: Map<number, TimeoutCallback>;
}

type Timer = { slot: Slot } | { handle: ReturnType<typeof setTimeout>; interval: boolean };

function report(error: unknown): void {
  // як і таймер браузера: помилка одного виклику не зупиняє решту і потрапляє в консоль
  queueMicrotask(() => {
    throw error;
  });
}

/**
 * Таймери TanStack Query (свіжість даних, прибирання кешу, періодичне оновлення) зі спільними таймерами
 * браузера. Коли перша сторінка підписується на десяток запитів, кожна підписка ставить і знімає по кілька
 * таймерів — у задачі коміту React це десятки викликів setTimeout/clearTimeout/setInterval, і на слабкому
 * телефоні вони помітно подовжують задачу перед першим малюванням. Довгі таймери з майже однаковим часом
 * (до {@link SHARED_SLACK_MS} мс пізніше) ділять один таймер браузера, а зняття таймера лише прибирає
 * виклик зі списку. Таймер ніколи не спрацьовує раніше, ніж просили, лише трохи пізніше — як і таймер
 * браузера, що теж не обіцяє точного часу. Інтервал ділить таймер лише з інтервалом того самого періоду,
 * запущеним тієї ж мілісекунди (одна задача коміту): пізніший приєднався б до чужих тактів і спрацьовував би раніше.
 */
export function createSharedTimeoutProvider(now: () => number = () => Date.now()): TimeoutProvider<number> {
  const timers = new Map<number, Timer>();
  const slots = new Set<Slot>();
  let nextId = 1;

  function fire(slot: Slot): void {
    if (slot.period === null) slots.delete(slot);
    for (const [id, callback] of [...slot.callbacks]) {
      if (!slot.callbacks.has(id)) continue; // попередній виклик зняв цей таймер
      if (slot.period === null) {
        slot.callbacks.delete(id);
        timers.delete(id);
      }
      try {
        callback();
      } catch (error) {
        report(error);
      }
    }
  }

  function add(callback: TimeoutCallback, delay: number, interval: boolean): number {
    const id = nextId++;
    const wait = Math.max(0, Number(delay) || 0);
    if (wait < MIN_SHARED_DELAY_MS) {
      const handle = interval ? setInterval(callback, wait) : setTimeout(callback, wait);
      timers.set(id, { handle, interval });
      return id;
    }
    const at = now();
    const due = at + wait;
    let slot: Slot | undefined;
    for (const candidate of slots) {
      const fits = interval
        ? candidate.period === wait && candidate.at === at
        : candidate.period === null && candidate.at >= due && candidate.at - due <= SHARED_SLACK_MS;
      if (fits) {
        slot = candidate;
        break;
      }
    }
    if (!slot) {
      const created: Slot = {
        at: interval ? at : due,
        period: interval ? wait : null,
        callbacks: new Map(),
      };
      created.handle = interval ? setInterval(() => fire(created), wait) : setTimeout(() => fire(created), wait);
      slots.add(created);
      slot = created;
    }
    slot.callbacks.set(id, callback);
    timers.set(id, { slot });
    return id;
  }

  function clear(id: number | undefined): void {
    if (id === undefined) return;
    const timer = timers.get(id);
    if (!timer) return;
    timers.delete(id);
    if (!('slot' in timer)) {
      if (timer.interval) clearInterval(timer.handle);
      else clearTimeout(timer.handle);
      return;
    }
    const { slot } = timer;
    slot.callbacks.delete(id);
    if (slot.callbacks.size > 0 || !slots.has(slot)) return;
    slots.delete(slot);
    // одноразовий таймер браузера просто спрацює вхолосту: зняття таймера під час підписки на запит не коштує
    // ще одного виклику браузера; інтервал зупиняємо, інакше він крутився б завжди
    if (slot.period !== null) clearInterval(slot.handle);
  }

  return {
    setTimeout: (callback, delay) => add(callback, delay, false),
    clearTimeout: clear,
    setInterval: (callback, delay) => add(callback, delay, true),
    clearInterval: clear,
  };
}
