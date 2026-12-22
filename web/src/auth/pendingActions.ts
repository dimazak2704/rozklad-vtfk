/**
 * Дії, про які сповіщення вже сказало «зроблено», а запит ще чекає вікна «Скасувати» (відповідь на заміну,
 * видалення відсутності). Перед виходом і перед дією, що від них залежить, їх надсилаємо й чекаємо відповіді:
 * після виходу токена вже немає, і сервер відхилив би такий запит (401).
 */
interface SentAction {
  /** Що це, для людини: «Відповідь на заміну: 4КІ2, завтра 1 пара». */
  label: string;
  done: Promise<unknown>;
  /** Вихід уже сказав людині, що відповіді немає: удруге він на цей запит не чекає. */
  told?: boolean;
}

/** Скільки чекаємо відповідей: довше тримати людину на «Виходимо…» не можна. */
const SEND_WAIT_MS = 5_000;

const queues = new Set<() => void>();
const sending = new Set<SentAction>();

/** Черга відкладених дій: `flush` надсилає все, що в ній чекає. Повертає функцію зняття. */
export function registerPendingActions(flush: () => void): () => void {
  queues.add(flush);
  return () => {
    queues.delete(flush);
  };
}

/** Запит відкладеної дії пішов: доки відповіді немає, вихід чекає і на нього, навіть якщо сторінку вже закрито. */
export function trackSending(label: string, done: Promise<unknown>): void {
  const action: SentAction = { label, done };
  sending.add(action);
  const settled = () => sending.delete(action);
  done.then(settled, settled);
}

/** Сервер відмовив або не встиг відповісти; `labels` — які саме дії не збережено. */
export class UnsentActionsError extends Error {
  readonly labels: readonly string[];

  constructor(labels: readonly string[]) {
    super(`Не збережено: ${labels.join('; ')}`);
    this.name = 'UnsentActionsError';
    this.labels = labels;
  }
}

/**
 * Надсилає всі відкладені дії зараз і чекає відповідей; хоч одна не збереглася — `UnsentActionsError`. Дію, зроблену
 * під час чекання, теж надсилає. `leaving` — вихід: про запит без відповіді попереджає раз, а повторне «Вийти» вже не
 * тримає (запит має токен і keepalive, тож дійде й сам).
 */
export async function sendPendingActions({ leaving = false }: { leaving?: boolean } = {}): Promise<void> {
  for (;;) {
    for (const flush of queues) flush();
    const waiting = [...sending].filter((action) => !(leaving && action.told));
    if (waiting.length === 0) return;
    const unsent = await unsentAfterWait(waiting);
    if (unsent.length === 0) continue;
    if (leaving) for (const action of unsent) action.told = true;
    throw new UnsentActionsError(unsent.map((action) => action.label));
  }
}

/** Чекає відповідей, але не довше за `SEND_WAIT_MS`; повертає дії, які не збережено. */
async function unsentAfterWait(actions: readonly SentAction[]): Promise<SentAction[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), SEND_WAIT_MS);
  });
  const saved = await Promise.all(actions.map(({ done }) => Promise.race([done.then(() => true, () => false), late])));
  clearTimeout(timer);
  return actions.filter((_action, index) => !saved[index]);
}
