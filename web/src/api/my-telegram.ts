/**
 * Власний Telegram людини, що увійшла (CONTRACTS §6, сервіс notification; студент — лейн 1-4a): стан привʼязки,
 * одноразовий код для особистого чату й відвʼязка. Викладач і студент питають ту саму адресу
 * `GET /api/notify/bindings/me`; хто саме людина, сервер бере з токена, а не з тіла запиту.
 *
 * Коди: викладач — `POST /notify/bindings/codes {type: TEACHER, teacherId}` (так працює й старіший notification),
 * студент — `POST /notify/bindings/me/codes` (лише для себе: чужий id — 403). Відвʼязка спільна:
 * `DELETE /notify/bindings/me`. Кеш стану — під тим самим ключем, що й `useMyBinding` (api/telegram.ts), тож
 * «Мій розклад», «Сповіщення» й профіль бачать одну привʼязку.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './client';
import { isApiError } from './errors';
import { qk } from './queryKeys';
import type { BindingCodeDto, ChatBindingDto, MyBindingDto, Nullable, Uuid } from './types';

/** Чий Telegram: викладача (запити на заміну) чи студента (оцінки, пропуски, заміни — лише в особистий чат). */
export type TelegramAudience = 'TEACHER' | 'STUDENT';

/**
 * `GET /api/notify/bindings/me`. Адитивно для студента (1-4a): `audience`, `studentId`, `studentName` (імʼя),
 * `groupCode`; поля викладача тоді `null`, і навпаки. Старіший notification цих полів не має — це викладач.
 */
export interface MyTelegramDto extends Omit<MyBindingDto, 'teacherId' | 'teacherName' | 'binding'> {
  teacherId: Nullable<Uuid>;
  teacherName: Nullable<string>;
  binding: Nullable<MyTelegramBindingDto>;
  audience?: Nullable<TelegramAudience>;
  studentId?: Nullable<Uuid>;
  studentName?: Nullable<string>;
  groupCode?: Nullable<string>;
}

/** Привʼязка з `MyTelegramDto`: тип чату студента — `STUDENT` (1-4a), адитивно `studentId`. */
export interface MyTelegramBindingDto extends Omit<ChatBindingDto, 'type'> {
  type: ChatBindingDto['type'] | 'STUDENT';
  studentId?: Nullable<Uuid>;
}

/** Код для власного чату: як `BindingCodeDto`, але тип може бути `STUDENT`. */
export interface MyTelegramCodeDto extends Omit<BindingCodeDto, 'type'> {
  type: BindingCodeDto['type'] | 'STUDENT';
}

/**
 * 422 від notification, коли власний Telegram підключати нікому або ще рано: обліковий запис не повʼязаний з
 * викладачем чи студентом, студент зараз не навчається в групі (чи обліковий запис вимкнено). Це стан
 * облікового запису, не збій: картка показує пояснення сервера замість кнопки.
 */
export const TELEGRAM_ACCOUNT_STATE_CODES = ['teacher-not-linked', 'student-not-linked', 'student-not-enrolled', 'account-unknown'] as const;

export function isTelegramAccountState(error: unknown): boolean {
  return isApiError(error) && error.status === 422 && (TELEGRAM_ACCOUNT_STATE_CODES as readonly string[]).includes(error.code ?? '');
}

/** Бот вимкнено на сервері (409 `TELEGRAM_DISABLED`): код не створити, хоч картку й показано. */
export function isTelegramDisabled(error: unknown): boolean {
  return isApiError(error) && error.status === 409 && error.code === 'TELEGRAM_DISABLED';
}

/** Чи привʼязано Telegram (для кільця заповненості профілю). */
export function isTelegramBound(status: MyTelegramDto | undefined): boolean {
  return status?.bound === true;
}

/** Як часто перевіряти привʼязку, поки людина підключає бота на телефоні. */
export const TELEGRAM_WAIT_POLL_MS = 5_000;

/**
 * Стан власного Telegram. Поки відкрите одноразове посилання (`waiting`), стан перевіряється кожні 5 с і щоразу,
 * коли людина повертається у вкладку з Telegram (дані одразу застарілі): рядок стає «Підключено» без перезавантаження.
 */
export function useMyTelegram({ waiting = false, enabled = true }: { waiting?: boolean; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.notify.myBinding(),
    queryFn: ({ signal }) => api.get<MyTelegramDto>('/notify/bindings/me', undefined, { signal }),
    enabled,
    staleTime: waiting ? 0 : undefined,
    refetchInterval: (query) => (waiting && !query.state.data?.bound ? TELEGRAM_WAIT_POLL_MS : false),
  });
}

/** Тіло запиту коду для власного чату. Студенту id не потрібен: сервер бере його з токена. */
export type MyTelegramCodeRequest = { audience: 'TEACHER'; teacherId: Uuid } | { audience: 'STUDENT' };

/** Одноразове посилання на бота з кодом власного чату (15 хв). */
export function useCreateMyTelegramCode() {
  return useMutation({
    mutationKey: [...qk.notify.myBinding(), 'code'],
    mutationFn: (request: MyTelegramCodeRequest) =>
      request.audience === 'TEACHER'
        ? api.post<MyTelegramCodeDto>('/notify/bindings/codes', { type: 'TEACHER', teacherId: request.teacherId })
        : api.post<MyTelegramCodeDto>('/notify/bindings/me/codes', {}),
  });
}
