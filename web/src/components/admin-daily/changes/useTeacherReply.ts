import type { ReactNode } from 'react';
import { useTeacherMailReach, useTeachersMailReach } from '@/api/email';
import { useTelegramStatus } from '@/api/meta';
import { useBindings, useBotStatus } from '@/api/telegram';
import type { BotStatusDto, ChangeDto, ChatBindingDto, IsoTime, MailObstacle, TeacherMailReachDto, TeacherRef, Uuid } from '@/api/types';
import { useNow } from '@/hooks/useNow';
import { lessonIsOver, noticeAnswer, pendingInfo, removesLesson, type LessonState } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';

/** Як звістка доходить до замінника: ботом, листом (і в кабінет) — або чому не доходить. */
type RequestDelivery = 'telegram' | 'mail' | 'noTelegram' | 'botOff' | MailObstacle | 'unknown';

/**
 * Чи доходить запит (`CONFIRM`) чи звістка про заміну (`NOTIFY`) до замінника. Без бота (курсова) вона лежить у
 * кабінеті викладача й іде листом, якщо є кому: сервер каже, чи дійде лист. З ботом notification пише лише
 * викладачеві з привʼязаним Telegram і лише коли бот працює (інакше — тільки в чат диспетчерів). `unknown` — дані
 * ще вантажаться або недоступні: тоді показуємо звичайне очікування й нічого не обіцяємо.
 */
function useRequestDelivery(teacherId: Uuid | undefined, mode: 'NOTIFY' | 'CONFIRM', enabled: boolean): RequestDelivery {
  const telegram = useTelegramStatus();
  const bindings = useBindings({ enabled: enabled && telegram === true });
  const bot = useBotStatus({ enabled: enabled && telegram === true });
  const mail = useTeacherMailReach(teacherId, mode, { enabled: enabled && telegram === false });
  return enabled ? deliveryTo(teacherId, { telegram, bot: bot.data, bindings: bindings.data, mail: mail.data }) : 'unknown';
}

interface Channels {
  telegram: boolean | undefined;
  bot: BotStatusDto | undefined;
  bindings: readonly ChatBindingDto[] | undefined;
  /** Відповідь пошти саме про цього викладача. */
  mail: TeacherMailReachDto | undefined;
}

function deliveryTo(teacherId: Uuid | undefined, { telegram, bot, bindings, mail }: Channels): RequestDelivery {
  if (!teacherId || telegram === undefined) return 'unknown';
  if (!telegram) return mail ? (mail.obstacle ?? 'mail') : 'unknown';
  if (bot && !bot.connected) return 'botOff';
  if (!bindings) return 'unknown';
  return bindings.some((binding) => binding.type === 'TEACHER' && binding.teacherId === teacherId) ? 'telegram' : 'noTelegram';
}

/** Викладач сам про заміну не дізнається: що сказати диспетчерові до прохання, після нього і про вже призначену заміну. */
interface Unreached {
  ahead: (who: string) => string;
  request: (who: string) => string;
  notice: (who: string) => string;
}

/** Обліковий запис є, а лист не дійде: заміна видна лише в кабінеті, куди ще треба зайти. */
const cabinetOnly = (why: string): Unreached => ({
  ahead: (who) => `${who} побачить прохання лише в кабінеті: ${why}. Зателефонуйте й підтвердьте за викладача.`,
  request: (who) => `${who} бачить прохання лише в кабінеті: ${why}. Домовтеся телефоном і підтвердьте за викладача.`,
  notice: (who) => `${who} бачить заміну лише в кабінеті: ${why}. Повідомте про неї самі.`,
});

const UNREACHED: Partial<Record<RequestDelivery, Unreached>> = {
  noTelegram: {
    ahead: (who) => `${who} не підключив Telegram і прохання не отримає. Зателефонуйте й підтвердьте за викладача.`,
    request: (who) => `${who} не підключив Telegram, тож прохання не надіслано. Домовтеся телефоном і підтвердьте за викладача.`,
    notice: (who) => `${who} не підключив Telegram — повідомте про заміну самі.`,
  },
  botOff: {
    ahead: (who) => `Telegram-бот вимкнений, тож прохання ${who} не отримає. Зателефонуйте й підтвердьте за викладача.`,
    request: (who) => `Telegram-бот вимкнений, тож прохання ${who} не надіслано. Зателефонуйте й підтвердьте за викладача.`,
    notice: () => 'Telegram-бот зараз вимкнений — повідомте викладача про заміну самі.',
  },
  NO_ACCOUNT: {
    ahead: (who) => `${who} не має облікового запису й прохання не отримає. Зателефонуйте й підтвердьте за викладача.`,
    request: (who) => `${who} не має облікового запису, тож прохання не надіслано. Домовтеся телефоном і підтвердьте за викладача.`,
    notice: (who) => `${who} не має облікового запису й листа не отримає — повідомте про заміну самі.`,
  },
  NO_ADDRESS: cabinetOnly('в обліковому записі немає e-mail'),
  UNVERIFIED: cabinetOnly('адресу пошти не підтверджено'),
  OPTED_OUT: cabinetOnly('листи про заміни вимкнено'),
  UNDELIVERED: cabinetOnly('лист не вдалося доставити'),
  MAIL_OFF: cabinetOnly('сайт зараз не надсилає листів'),
};

/** Свій викладач про зняту пару чи іншу аудиторію сам не дізнається: чому. */
const OWNER_UNREACHED: Partial<Record<RequestDelivery, string>> = {
  noTelegram: 'не підключив Telegram',
  NO_ACCOUNT: 'не має облікового запису й листа не отримає',
};

/** Прохання до викладача не дійде: речення для диспетчера, доки він його ще не надіслав (null — дійде чи невідомо). */
export function useCallAhead(teacherId: Uuid | undefined, enabled: boolean): ((who: string) => string) | null {
  return UNREACHED[useRequestDelivery(teacherId, 'CONFIRM', enabled)]?.ahead ?? null;
}

/** Те саме, що `useRequestDelivery`, про викладачів цілого списку: один запит на всіх, а не на кожен рядок. */
function useDeliveries(teacherIds: readonly Uuid[], mode: 'NOTIFY' | 'CONFIRM'): (teacherId: Uuid | undefined) => RequestDelivery {
  const enabled = teacherIds.length > 0;
  const telegram = useTelegramStatus();
  const bindings = useBindings({ enabled: enabled && telegram === true });
  const bot = useBotStatus({ enabled: enabled && telegram === true });
  const mail = useTeachersMailReach(teacherIds, mode, { enabled: enabled && telegram === false });
  return (teacherId) => {
    const reach = mail.data?.find((teacher) => teacher.teacherId === teacherId);
    return deliveryTo(teacherId, { telegram, bot: bot.data, bindings: bindings.data, mail: reach });
  };
}

/**
 * Кому прохання не дійшло й треба дзвонити — для списку прохань («Сьогодні»), де рядок не питає про свого викладача сам.
 * Те саме правило, що й `needsCall` у `useTeacherReply`.
 */
export function useUnreachedTeachers(teacherIds: readonly Uuid[]): (teacherId: Uuid | undefined) => boolean {
  const deliveryOf = useDeliveries(teacherIds, 'CONFIRM');
  return (teacherId) => UNREACHED[deliveryOf(teacherId)] !== undefined;
}

/** Викладач, чию пару зміна знімає чи переносить в іншу аудиторію, нікого не ставлячи замість нього. */
function ownTeacher(change: ChangeDto): TeacherRef | null {
  return removesLesson(change) || change.kind === 'ROOM_CHANGE' ? change.original.teacher : null;
}

/**
 * Про кого диспетчеру нагадати «повідомте про зміну самі»: пару знято чи перенесено в іншу аудиторію, а її викладач
 * листа про розпорядження не отримає. Минулої пари це вже не стосується (`lessonEndsAt` — її кінець за дзвінками).
 */
export function useOwnTeacherNotice(changes: readonly ChangeDto[]): (change: ChangeDto, lessonEndsAt: IsoTime | null) => string | null {
  const { now } = useNow();
  const name = useTeacherLabel();
  const ahead = changes.filter((change) => !lessonIsOver(change.date, null, now));
  const deliveryOf = useDeliveries(
    ahead.flatMap((change) => ownTeacher(change)?.id ?? []),
    'NOTIFY',
  );
  return (change, lessonEndsAt) => {
    const teacher = ownTeacher(change);
    if (!teacher || lessonIsOver(change.date, lessonEndsAt, now)) return null;
    const why = OWNER_UNREACHED[deliveryOf(teacher.id)];
    return why ? `${name(teacher)} ${why} — повідомте про зміну самі.` : null;
  };
}

/** Де чекаємо відповіді: канал називаємо лише тоді, коли знаємо його напевно. */
const CHANNEL: Partial<Record<RequestDelivery, string>> = { telegram: ' в Telegram', mail: ' в кабінеті' };

export type Sentence = { text: ReactNode; tone: 'plain' | 'warn' | 'alert' };

/**
 * Що з відповіддю призначеного викладача: чи дійшло до нього прохання або звістка, скільки ще чекати, чи можна
 * питати ще раз — і одне речення про це. Спільне для картки рішення, рядка пари й «Інших змін».
 * `lessonEndsAt` — кінець пари за дзвінками: минулу пару core не просить і не нагадує (422 CHANGE_LESSON_OVER).
 */
export function useTeacherReply(change: ChangeDto, state: LessonState, lessonEndsAt: IsoTime | null | undefined) {
  const { now } = useNow();
  const name = useTeacherLabel();
  const past = lessonIsOver(change.date, lessonEndsAt, now);
  const over = (state === 'pending' || state === 'declined') && past;
  // повідомляти про призначену заміну минулої пари теж уже пізно
  const noticed = noticeAnswer(change) === 'waiting' && (state === 'confirmed' || state === 'applied') && !past;
  const delivery = useRequestDelivery(change.new.teacher?.id, state === 'pending' ? 'CONFIRM' : 'NOTIFY', !past && (state === 'pending' || noticed));
  const unreached = UNREACHED[delivery];
  const pending = state === 'pending' && !unreached && !over ? pendingInfo(change.confirmDeadline, now.getTime()) : null;
  const who = change.new.teacher ? name(change.new.teacher) : 'Викладач';

  let sentence: Sentence | null = null;
  if (state === 'pending' && over) {
    sentence = { tone: 'warn', text: 'Пара минула без відповіді. Підтвердіть, лише якщо її провели.' };
  } else if (state === 'pending' && unreached) {
    sentence = { tone: 'warn', text: unreached.request(who) };
  } else if (pending) {
    sentence = pending.overdue
      ? { tone: 'alert', text: `Відповіді немає · ${pending.label}. Підтверджуйте лише за згодою викладача.` }
      : { tone: 'plain', text: `Чекаємо відповіді${CHANNEL[delivery] ?? ''} — ${pending.label}.` };
  } else if (noticed) {
    sentence = unreached
      ? { tone: 'warn', text: unreached.notice(who) }
      : {
          tone: 'plain',
          text:
            delivery === 'mail'
              ? `${who} бачить заміну в кабінеті.`
              : delivery === 'telegram'
                ? `${who} отримує повідомлення в Telegram.`
                : 'Відповіді від викладача ще немає.',
        };
  }
  return {
    /** Пара минула, а відповіді немає: питати вже пізно. */
    over,
    /** Прохання не дійшло: викладачеві треба дзвонити. */
    needsCall: state === 'pending' && !over && unreached !== undefined,
    canAsk: !over && (state === 'declined' || (state === 'pending' && !unreached)),
    viaTelegram: delivery === 'telegram',
    pending,
    sentence,
  };
}
