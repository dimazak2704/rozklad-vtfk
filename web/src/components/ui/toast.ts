import type { ExternalToast, toast as sonnerToast } from 'sonner';
import { isApiError } from '@/api/errors';

type Options = Pick<ExternalToast, 'description' | 'duration' | 'id'> & { action?: FallbackToast['action'] };
type ToastId = string | number;
type SonnerToast = typeof sonnerToast;

export interface UndoOptions extends Options {
  onUndo: () => void;
  /** Підпис кнопки, за замовчуванням «Скасувати». */
  undoLabel?: string;
}

/**
 * Сповіщення без sonner на старті. Бібліотека сповіщень (≈30 КБ) потрібна лише тоді, коли є що показати,
 * тож `notify` складає виклики в чергу, ToasterHost (у корені застосунку) на перший виклик довантажує
 * Toaster, а той, щойно змонтувався, віддає `toast` бібліотеки (`attachToaster`) — і черга показується по
 * порядку. Жодне раннє сповіщення не губиться. Не завантажився Toaster (немає мережі, сайт оновили) —
 * ToasterHost показує ті самі сповіщення простим текстом (`fallbackToasts`).
 */

/** Сповіщення простим текстом, коли бібліотека сповіщень не завантажилась. */
export interface FallbackToast {
  id: ToastId;
  tone: 'success' | 'info' | 'warning' | 'error' | 'neutral' | 'loading';
  message: string;
  description?: string;
  duration: number;
  action?: { label: string; onClick: () => void };
}

const DEFAULT_DURATION = 4000;

let sonner: SonnerToast | null = null;
let wanted = false;
let failed = false;
let nextId = 0;
/** Виклики до завантаження Toaster; `id` — щоб сповіщення, яке прибрали ще в черзі, не показувати зовсім. */
const queue: Array<{ id?: ToastId; command: (toast: SonnerToast) => void }> = [];
let fallback: FallbackToast[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** Стан для ToasterHost: чи потрібен Toaster і чи не завантажився він. */
export interface ToasterState {
  wanted: boolean;
  failed: boolean;
  fallback: readonly FallbackToast[];
}

let snapshot: ToasterState = { wanted, failed, fallback };

function publish(): void {
  snapshot = { wanted, failed, fallback };
  emit();
}

export function subscribeToaster(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function toasterState(): ToasterState {
  return snapshot;
}

/** Toaster змонтувався: показуємо чергу і далі передаємо виклики бібліотеці одразу. */
export function attachToaster(toast: SonnerToast): () => void {
  sonner = toast;
  for (const { command } of queue.splice(0)) command(toast);
  if (fallback.length > 0) {
    fallback = [];
    publish();
  }
  return () => {
    if (sonner === toast) sonner = null;
  };
}

/** Toaster не завантажився: далі сповіщення — простим текстом. */
export function toasterFailed(): void {
  failed = true;
  queue.length = 0;
  publish();
}

/** Прибирає сповіщення простим текстом (минув час або натиснули дію). */
export function dismissFallback(id: ToastId): void {
  const next = fallback.filter((item) => item.id !== id);
  if (next.length === fallback.length) return;
  fallback = next;
  publish();
}

function run(command: (toast: SonnerToast) => void, plain?: FallbackToast): void {
  if (sonner) {
    command(sonner);
    return;
  }
  if (plain) {
    fallback = [...fallback.filter((item) => item.id !== plain.id), plain];
  }
  if (!failed) queue.push({ id: plain?.id, command });
  if (!wanted || plain) {
    wanted = true;
    publish();
  }
}

function show(
  tone: FallbackToast['tone'],
  message: string,
  options: Options | undefined,
  call: (toast: SonnerToast, data: ExternalToast) => ToastId,
): ToastId {
  const id = options?.id ?? `notify-${++nextId}`;
  const description = typeof options?.description === 'string' ? options.description : undefined;
  run((toast) => void call(toast, { ...options, id }), {
    id,
    tone,
    message,
    description,
    duration: options?.duration ?? DEFAULT_DURATION,
    action: options?.action,
  });
  return id;
}

/**
 * Сповіщення інтерфейсу. Текст — назва результату тими ж словами, що й дія:
 * кнопка «Опублікувати» → `notify.success('Розпорядження №35 опубліковано')`.
 */
export const notify = {
  success: (message: string, options?: Options) => show('success', message, options, (toast, data) => toast.success(message, data)),
  info: (message: string, options?: Options) => show('info', message, options, (toast, data) => toast.info(message, data)),
  warning: (message: string, options?: Options) => show('warning', message, options, (toast, data) => toast.warning(message, data)),

  /**
   * Помилка: заголовок — що не вдалося (`fallback`), опис — чому (текст сервера). Код запиту додаємо лише до збою
   * сервера: його є кому переказати, а у відмові з причиною («вже є рішення») він тільки шум.
   * Рядок замість помилки показується як є: `notify.error('Файл завеликий')`.
   */
  error: (error: unknown, fallbackTitle = 'Не вдалося виконати дію', options?: Options) => {
    if (typeof error === 'string') {
      return show('error', error, { duration: 8000, ...options }, (toast, data) => toast.error(error, data));
    }
    let description: string | undefined;
    if (isApiError(error)) {
      description = error.requestId && error.status >= 500 ? `${error.message} Код запиту: ${error.requestId}` : error.message;
    } else if (error instanceof Error && error.message) {
      description = error.message;
    }
    return show('error', fallbackTitle, { description, duration: 8000, ...options }, (toast, data) => toast.error(fallbackTitle, data));
  },

  /**
   * Оптимістична дія з можливістю скасувати (8 с): краще за діалог «Ви впевнені?», коли дію можна відкотити.
   */
  undo: (message: string, { onUndo, undoLabel = 'Скасувати', duration = 8000, ...options }: UndoOptions) => {
    const action = { label: undoLabel, onClick: onUndo };
    return show('neutral', message, { duration, ...options, action }, (toast, data) => toast(message, { ...data, action }));
  },

  /** Довга дія: «Публікуємо…» → «Опубліковано» / помилка. */
  promise: <T>(promise: Promise<T>, messages: { loading: string; success: string | ((value: T) => string); error?: string }) => {
    const id = `notify-${++nextId}`;
    const errorText = (error: unknown) => (isApiError(error) ? error.message : (messages.error ?? 'Не вдалося виконати дію'));
    const successText = (value: T) => (typeof messages.success === 'function' ? messages.success(value) : messages.success);
    run(
      (toast) => void toast.promise(promise, { id, loading: messages.loading, success: messages.success, error: errorText }),
      { id, tone: 'loading', message: messages.loading, duration: Number.POSITIVE_INFINITY },
    );
    // простим текстом (бібліотека не завантажилась) результат замінює «Публікуємо…»
    promise.then(
      (value) => replaceFallback(id, 'success', successText(value)),
      (error: unknown) => replaceFallback(id, 'error', errorText(error)),
    );
    return id;
  },

  dismiss: (id?: ToastId) => {
    if (id === undefined) {
      if (fallback.length > 0) {
        fallback = [];
        publish();
      }
    } else {
      dismissFallback(id);
    }
    if (sonner) {
      sonner.dismiss(id);
    } else {
      // ще в черзі — просто не показуємо
      const kept = queue.filter((entry) => id !== undefined && entry.id !== id);
      queue.splice(0, queue.length, ...kept);
    }
    return id;
  },
};

function replaceFallback(id: ToastId, tone: FallbackToast['tone'], message: string): void {
  if (!fallback.some((item) => item.id === id)) return;
  fallback = fallback.map((item) => (item.id === id ? { ...item, tone, message, duration: tone === 'error' ? 8000 : DEFAULT_DURATION } : item));
  publish();
}

/** Лише для тестів: порожня черга, Toaster ще не потрібен. */
export function resetToasts(): void {
  sonner = null;
  wanted = false;
  failed = false;
  queue.length = 0;
  fallback = [];
  publish();
}
