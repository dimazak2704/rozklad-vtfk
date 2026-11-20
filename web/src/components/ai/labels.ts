/**
 * Тексти допомоги ШІ: позначки режиму, назви цілей в обліку витрат і зрозумілі пояснення відмов core `assist`
 * (ROADMAP §5.7). Одне місце, щоб те саме звучало однаково в панелі пропозиції, на сторінці «ШІ» і в тостах.
 */
import type { AiMode, AiProvider, AiUsagePurpose } from '@/api/assist';
import { isApiError } from '@/api/errors';

/** Позначка біля кожної пропозиції ШІ. Для `OFF` позначки немає: ШІ нічого не пропонує. */
export const AI_BADGE_TEXT: Record<Exclude<AiMode, 'OFF'>, { full: string; short: string }> = {
  LIVE: { full: 'ШІ-пропозиція · імена студентів не передаються', short: 'ШІ' },
  DEMO: { full: 'Демо-ШІ: відповіді-зразки, ключ не налаштовано', short: 'Демо-ШІ' },
};

/** Речення про стан ШІ загалом (заголовок сторінки «ШІ»). */
export const AI_MODE_SENTENCE: Record<AiMode, string> = {
  LIVE: 'ШІ працює. Імена студентів до нього не потрапляють: система замінює їх позначками.',
  DEMO: 'Демо-ШІ: відповіді-зразки, ключ не налаштовано. Справжні дані до ШІ не йдуть.',
  OFF: 'ШІ вимкнено: ключ не налаштовано. Імпорт, звіти й журнал працюють за звичайними правилами.',
};

/** Хто відповів у рядку обліку. */
export const PROVIDER_LABEL: Record<AiProvider, string> = {
  anthropic: 'Справжній ШІ',
  demo: 'Демо-ШІ',
  fake: 'Тестові відповіді',
  disabled: 'Вимкнено',
};

/** Назви цілей обліку витрат importer (цілі допомоги core називає сам, тут — запасний варіант). */
export const USAGE_PURPOSE_LABEL: Record<AiUsagePurpose, string> = {
  ORDER_DOCUMENT: 'Розпізнавання розпоряджень зі сканів і фото',
  CURRICULUM: 'Навчальні плани зі сканів',
  PROGRAM_HOURS: 'Години з робочих програм',
  ABSENCE_TEXT: 'Відсутності з повідомлень у боті',
  STUDENT_LIST_LAYOUT: 'Розпізнавання структури списку групи',
  PROGRAM_TOPICS: 'Теми з робочої програми',
  SHEETS_COLUMN_ALIGN: 'Зіставлення стовпців журналу з Google Sheets',
  REPORT_INTENT: 'Пошук потрібного документа',
  NL_QUERY: 'Питання звичайною мовою',
  GROUP_SUMMARY: 'Тижневий огляд групи для куратора',
  TEXT_DRAFT: 'Чернетки коментарів і повідомлень',
  PED_COUNCIL_NARRATIVE: 'Текст звіту для педради',
};

export interface AiErrorText {
  /** Що сталося і що робити — одним-двома реченнями. */
  message: string;
  /** Чи має сенс «Спробувати ще раз» зараз. */
  retry: boolean;
}

const UNAVAILABLE: AiErrorText = { message: 'ШІ зараз не відповідає. Спробуйте за хвилину або продовжуйте вручну.', retry: true };

/** Відмови core `assist` за кодом ProblemDetail (0b-5b). */
const AI_ERRORS: Readonly<Record<string, AiErrorText>> = {
  AI_DISABLED: { message: 'ШІ для цього вимкнено. Продовжуйте вручну: усе працює й без нього.', retry: false },
  AI_BUDGET_EXCEEDED: { message: 'Ліміт ШІ на сьогодні вичерпано. Продовжуйте вручну або спробуйте завтра.', retry: false },
  AI_PAYLOAD_REJECTED: {
    message: 'Запит до ШІ не надіслано: система знайшла в ньому персональні дані й зупинила його. Продовжуйте вручну.',
    retry: false,
  },
  AI_ANSWER_INVALID: { message: 'ШІ відповів не за форматом, тож пропозиції немає. Спробуйте ще раз.', retry: true },
  AI_UNAVAILABLE: UNAVAILABLE,
};

/** Пояснення будь-якої помилки запиту до ШІ: відомий код, мережа чи збій сервера. */
export function aiErrorText(error: unknown): AiErrorText {
  if (isApiError(error)) {
    const known = error.code ? AI_ERRORS[error.code] : undefined;
    if (known) return known;
    if (error.kind === 'network') return { message: 'Немає звʼязку із сервером. Перевірте зʼєднання і спробуйте ще раз.', retry: true };
    if (error.kind === 'timeout') return UNAVAILABLE;
    return { message: error.message, retry: error.isRetryable || error.status >= 500 };
  }
  return { message: 'Не вдалося отримати пропозицію ШІ. Спробуйте ще раз.', retry: true };
}
