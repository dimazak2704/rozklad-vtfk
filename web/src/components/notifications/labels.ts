/** Підписи листів на пошту: види листів одним простим реченням, стани журналу, стан адреси. */
import type { EmailDeliveryDto, EmailDeliveryStatus, EmailKind, EmailPreferencesDto } from '@/api/types';
import type { BadgeTone, SelectOption } from '@/components/ui';
import { formatInstant, formatInstantTime } from '@/lib/date';

export interface EmailKindText {
  label: string;
  /** Одне речення: коли приходить цей лист. */
  description: string;
}

export const EMAIL_KIND_TEXT: Record<EmailKind, EmailKindText> = {
  SUBSTITUTION_NOTICE: {
    label: 'Нова заміна',
    description: 'Коли вам ставлять заміну: дата, пара, група, аудиторія й посилання в кабінет.',
  },
  SUBSTITUTION_REQUEST: {
    label: 'Запит на підтвердження',
    description: 'Коли диспетчер просить підтвердити заміну до певного часу.',
  },
  SUBSTITUTION_CHANGED: {
    label: 'Заміну змінено',
    description: 'Коли в заміні, про яку вам уже писали, змінилися аудиторія, пара чи група.',
  },
  SUBSTITUTION_CANCELLED: {
    label: 'Заміну скасовано',
    description: 'Коли заміну, про яку вам писали, скасували або передали іншому викладачу.',
  },
  SUBSTITUTION_REMINDER: {
    label: 'Нагадування про відповідь',
    description: 'Коли ви не відповіли на запит до вказаного часу.',
  },
  ORDER_TEACHER: {
    label: 'Ваші рядки з розпорядження',
    description: 'Після кожного опублікованого розпорядження, де є ваші зміни: скасовані, перенесені пари чи заміни.',
  },
  SECURITY_TELEGRAM_RELINKED: {
    label: 'Telegram підключено в іншому чаті',
    description: 'Якщо ваш Telegram для розкладу підключили в іншому чаті. Цей лист приходить завжди.',
  },
  GENERATION_FINISHED: {
    label: 'Генерацію розкладу завершено',
    description: 'Коли генерація закінчилася, не вдалася чи її зупинили: з оцінкою й посиланням на результат.',
  },
  SUBSTITUTION_DECLINED: {
    label: 'Відмова від заміни',
    description: 'Коли викладач відмовився від заміни і треба обрати інший варіант.',
  },
  SUBSTITUTION_OBJECTION: {
    label: 'Потрібне виправлення',
    description: 'Коли викладач не може провести заміну, яка вже є в опублікованому розпорядженні.',
  },
  REQUEST_OVERDUE: {
    label: 'Немає відповіді на запит',
    description: 'Коли викладач не відповів на запит заміни до вказаного часу.',
  },
  ABSENCE_REPORTED: {
    label: 'Нова відсутність',
    description: 'Про кожну відсутність, яку повідомив викладач чи диспетчер (причини в листі немає).',
  },
  ABSENCE_CANCELLED: {
    label: 'Відсутність скасовано',
    description: 'Коли викладач сам скасував свою відсутність: що сталося з її замінами і що перевірити.',
  },
  TEACHER_UNREACHABLE: {
    label: 'Викладач без Telegram',
    description: 'Коли викладачу із заміною бот не може написати і його треба повідомити самому.',
  },
  TEACHER_NO_EMAIL: {
    label: 'Викладач не отримає листа',
    description: 'У викладача немає облікового запису чи підтвердженої пошти або листи вимкнено, тож про заміну треба сказати самим.',
  },
};

/** Вид, якого SPA ще не знає (сервер додав новий): текст сервера або загальний підпис, але не ховаємо. */
export function emailKindText(kind: string, server?: { label?: string | null; description?: string | null }): EmailKindText {
  return (
    (EMAIL_KIND_TEXT as Record<string, EmailKindText | undefined>)[kind] ?? {
      label: server?.label ?? 'Інші листи',
      description: server?.description ?? 'Інший вид сповіщень системи.',
    }
  );
}

/** Підпис виду в журналі листів. */
export function emailLogKind(kind: EmailDeliveryDto['kind']): string {
  return kind === 'TEST' ? 'Тестовий лист' : emailKindText(kind).label;
}

export const EMAIL_STATUS: Record<EmailDeliveryStatus, { label: string; tone: BadgeTone }> = {
  SENT: { label: 'Надіслано', tone: 'success' },
  QUEUED: { label: 'У черзі', tone: 'neutral' },
  RETRYING: { label: 'Повтор', tone: 'warning' },
  FAILED: { label: 'Не надіслано', tone: 'danger' },
  SUPERSEDED: { label: 'Замінено новішим', tone: 'neutral' },
  NOT_NEEDED: { label: 'Не знадобився', tone: 'neutral' },
};

export function emailStatus(status: string): { label: string; tone: BadgeTone } {
  return (EMAIL_STATUS as Record<string, { label: string; tone: BadgeTone } | undefined>)[status] ?? { label: status, tone: 'neutral' };
}

/**
 * Коли лист справді пішов, якщо пізніше, ніж його створили (листи про заміни чекають, чи не зміниться рішення):
 * «Пішов о 10:04», іншого дня — з датою. Та сама хвилина — null, повторювати нічого.
 */
export function sentLater({ createdAt, sentAt }: Pick<EmailDeliveryDto, 'createdAt' | 'sentAt'>): string | null {
  if (!sentAt) return null;
  const created = formatInstant(createdAt);
  const sent = formatInstant(sentAt);
  if (sent === created) return null;
  return sent.split(',')[0] === created.split(',')[0] ? `Пішов о ${formatInstantTime(sentAt)}` : `Пішов ${sent}`;
}

/** Що людина бачить про свою адресу: одним рядком стан і, якщо листи не підуть, що зробити. */
export interface AddressNote {
  /** Листи на цю адресу підуть. */
  ok: boolean;
  text: string;
}

export function addressNote(prefs: Pick<EmailPreferencesDto, 'addressStatus' | 'verifiedBy'>): AddressNote {
  switch (prefs.addressStatus) {
    case 'VERIFIED':
      return {
        ok: true,
        text: prefs.verifiedBy === 'GOOGLE' ? 'Адресу підтверджено входом через Google.' : 'Корпоративна адреса коледжу.',
      };
    case 'UNVERIFIED':
      return {
        ok: false,
        text: 'Листи на цю адресу не надсилаються: її ще не підтверджено. Увійдіть один раз через Google з цією адресою — і листи почнуть приходити.',
      };
    case 'MISSING':
      return {
        ok: false,
        text: 'На вашому обліковому записі немає e-mail, тож листам нікуди йти. Попросіть навчальну частину додати вашу корпоративну адресу.',
      };
  }
}

/** Параметри адреси, якими живе журнал листів (`?tab=log&status=FAILED&kind=…&page=2`). */
export const EMAIL_LOG_PARAMS = ['status', 'kind', 'page'] as const;

/** Вид у фільтрі журналу листів (`?kind=…`): вид листа, тестовий лист або всі. */
export type KindFilter = EmailKind | 'TEST' | 'ALL';
export const KIND_FILTERS: ReadonlyArray<SelectOption<KindFilter>> = [
  { value: 'ALL', label: 'Усі види' },
  ...(Object.keys(EMAIL_KIND_TEXT) as EmailKind[]).map((kind) => ({ value: kind, label: EMAIL_KIND_TEXT[kind].label })),
  { value: 'TEST', label: emailLogKind('TEST') },
];

/** Листи, які бувають лише з Telegram-ботом: без бота у фільтрі «Вид листа» вони були б вибором нізвідки. */
const TELEGRAM_KINDS: ReadonlySet<KindFilter> = new Set<KindFilter>(['SECURITY_TELEGRAM_RELINKED', 'TEACHER_UNREACHABLE']);

/** Види для фільтра: без бота — без його листів (хіба що такий вид уже вибрано посиланням). */
export function kindFilterOptions(telegram: boolean, selected: KindFilter): ReadonlyArray<SelectOption<KindFilter>> {
  return telegram ? KIND_FILTERS : KIND_FILTERS.filter((option) => !TELEGRAM_KINDS.has(option.value) || option.value === selected);
}
