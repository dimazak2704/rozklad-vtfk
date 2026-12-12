/**
 * Налаштування сповіщень (notification `GET/PUT /api/notify/preferences/me`, диплом, лейн 0b-3a): які види
 * сповіщень куди йдуть — у застосунок (дзвіночок), в особистий чат Telegram, на пошту, — тихі години й режим
 * дайджесту. Для викладача, диспетчера й студента; обліковий запис завжди з токена.
 *
 * Сервер зберігає лише відмінності від типових значень. `version` — 0, поки людина нічого не зберігала, далі
 * +1 за кожне збереження; застаріла версія — 409 з `code: PREFERENCES_CHANGED`. Сторінка «Листи на пошту»
 * (`api/email.ts`) — фасад над тими самими налаштуваннями: канал EMAIL тут і там один.
 *
 * Сторінки: «Сповіщення» кабінету й студента (матриця, лейн 1-4c, зі своїм хуком збереження й повідомленням про 409).
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { notify } from '@/components/ui';
import { api } from './client';
import { isApiError, STALE_DATA_MESSAGE } from './errors';
import { qk } from './queryKeys';

export type NotifyChannel = 'INAPP' | 'TELEGRAM' | 'EMAIL';
export type NotifyDigestMode = 'IMMEDIATE' | 'DAILY' | 'WEEKLY';
/** CURATOR — викладач-куратор: такі види варто показувати лише тим, у кого є `curatedGroups`. */
export type NotifyAudience = 'TEACHER' | 'CURATOR' | 'ADMIN' | 'STUDENT' | 'ANYONE';

/** Як `NotificationKind` у notification (без службового TEST, якого немає в налаштуваннях). */
export type NotificationKind =
  | 'SUBSTITUTION_NOTICE'
  | 'SUBSTITUTION_REQUEST'
  | 'SUBSTITUTION_CHANGED'
  | 'SUBSTITUTION_CANCELLED'
  | 'SUBSTITUTION_REMINDER'
  | 'ORDER_TEACHER'
  | 'SECURITY_TELEGRAM_RELINKED'
  | 'GENERATION_FINISHED'
  | 'SUBSTITUTION_DECLINED'
  | 'SUBSTITUTION_OBJECTION'
  | 'REQUEST_OVERDUE'
  | 'ABSENCE_REPORTED'
  | 'TEACHER_UNREACHABLE'
  | 'STUDENT_GRADES_DIGEST'
  | 'STUDENT_SUBSTITUTION'
  | 'STUDENT_CONTROL_PERIOD'
  | 'STUDENT_DEBT'
  | 'STUDENT_RATING_PUBLISHED'
  | 'STUDENT_WEEKLY'
  | 'CLAIM_SUBMITTED'
  | 'CLAIM_DECIDED'
  | 'JOURNAL_REMINDER'
  | 'CURATOR_DAILY'
  | 'CURATOR_THRESHOLD'
  | 'CURATOR_DEBTS'
  | 'DOCUMENT_READY';

/**
 * Канал загалом: `available` — сервер узагалі вміє ним надсилати (бот і пошта налаштовані); `enabled` —
 * головний перемикач людини; у застосунку (INAPP) перемикача немає (`switchable: false`).
 */
export interface NotifyChannelDto {
  channel: NotifyChannel;
  available: boolean;
  enabled: boolean;
  switchable: boolean;
}

/** Київський час `ГГ:ХХ`; `from` пізніше за `to` — вікно через північ (типово 22:00–07:30). */
export interface QuietHoursDto {
  enabled: boolean;
  from: string;
  to: string;
}

/** Вибір людини для одного каналу виду; зберігається й тоді, коли головний перемикач каналу вимкнено. */
export interface KindChannelDto {
  channel: NotifyChannel;
  enabled: boolean;
  defaultEnabled: boolean;
  switchable: boolean;
}

/**
 * Вид сповіщень. `personal` — дані про одного студента: у Telegram лише в особистий чат адресата;
 * `urgent` — не чекає кінця тихих годин; `channels` — лише ті канали, якими вид узагалі надсилається.
 */
export interface NotifyKindDto {
  kind: NotificationKind;
  audience: NotifyAudience;
  label: string;
  description: string;
  personal: boolean;
  urgent: boolean;
  channels: KindChannelDto[];
  digestModes: NotifyDigestMode[];
  digestMode: NotifyDigestMode;
  defaultDigestMode: NotifyDigestMode;
}

/** Як `PreferencesDto` у notification. */
export interface NotifyPreferencesDto {
  version: number;
  channels: NotifyChannelDto[];
  quietHours: QuietHoursDto;
  kinds: NotifyKindDto[];
}

/** Тіло PUT: усе, крім `version`, необовʼязкове; незгадане лишається як було. */
export interface NotifyPreferencesRequest {
  version: number;
  telegramEnabled?: boolean;
  emailEnabled?: boolean;
  quietHours?: QuietHoursDto;
  kinds?: Partial<Record<NotificationKind, { channels?: Partial<Record<NotifyChannel, boolean>>; digestMode?: NotifyDigestMode }>>;
}

/** Одна зміна одним дотиком: головний перемикач, тихі години, канал виду або режим дайджесту. */
export type NotifyPreferencePatch =
  | { channel: 'TELEGRAM' | 'EMAIL'; enabled: boolean }
  | { quietHours: QuietHoursDto }
  | { kind: NotificationKind; channel: NotifyChannel; enabled: boolean }
  | { kind: NotificationKind; digestMode: NotifyDigestMode };

/** Код 409, коли налаштування вже зберегли в іншій вкладці чи на іншому пристрої. */
export const PREFERENCES_CHANGED = 'PREFERENCES_CHANGED';

export const notifyPreferenceKeys = {
  all: ['notify', 'preferences'] as const,
  me: () => ['notify', 'preferences', 'me'] as const,
};

const MUTATION_KEY = ['notify', 'preferences', 'me', 'update'] as const;

export function useNotifyPreferences() {
  return useQuery({
    queryKey: notifyPreferenceKeys.me(),
    queryFn: ({ signal }) => api.get<NotifyPreferencesDto>('/notify/preferences/me', undefined, { signal }),
  });
}

/**
 * Види, які варто показати людині: кураторські — лише куратору (сервер віддає їх кожному викладачу, бо не знає,
 * чи він куратор; це знає `/api/me` → `extensions.curatedGroups`).
 */
export function visibleKinds(prefs: NotifyPreferencesDto, options: { curator: boolean }): NotifyKindDto[] {
  return prefs.kinds.filter((kind) => kind.audience !== 'CURATOR' || options.curator);
}

/** Чи піде вид цим каналом: фіксоване правило або головний перемикач каналу й вибір людини. */
export function deliversThrough(prefs: NotifyPreferencesDto, kind: NotifyKindDto, channel: NotifyChannel): boolean {
  const cell = kind.channels.find((c) => c.channel === channel);
  if (!cell) return false;
  if (!cell.switchable) return cell.defaultEnabled;
  const master = prefs.channels.find((c) => c.channel === channel);
  return (master?.enabled ?? true) && cell.enabled;
}

/** Застосовує зміну до знімка налаштувань (оптимістичне оновлення); незмінювану клітинку не чіпає. */
export function applyNotifyPatch(prefs: NotifyPreferencesDto, patch: NotifyPreferencePatch): NotifyPreferencesDto {
  if ('quietHours' in patch) return { ...prefs, quietHours: { ...patch.quietHours } };
  if (!('kind' in patch)) {
    return {
      ...prefs,
      channels: prefs.channels.map((c) => (c.channel === patch.channel && c.switchable ? { ...c, enabled: patch.enabled } : c)),
    };
  }
  return {
    ...prefs,
    kinds: prefs.kinds.map((kind) => {
      if (kind.kind !== patch.kind) return kind;
      if ('digestMode' in patch) {
        return kind.digestModes.includes(patch.digestMode) ? { ...kind, digestMode: patch.digestMode } : kind;
      }
      return {
        ...kind,
        channels: kind.channels.map((c) => (c.channel === patch.channel && c.switchable ? { ...c, enabled: patch.enabled } : c)),
      };
    }),
  };
}

/** Тіло PUT для однієї зміни з версією, яку клієнт бачить зараз. */
export function notifyPreferencesRequest(version: number, patch: NotifyPreferencePatch): NotifyPreferencesRequest {
  if ('quietHours' in patch) return { version, quietHours: patch.quietHours };
  if (!('kind' in patch)) {
    return patch.channel === 'TELEGRAM' ? { version, telegramEnabled: patch.enabled } : { version, emailEnabled: patch.enabled };
  }
  if ('digestMode' in patch) return { version, kinds: { [patch.kind]: { digestMode: patch.digestMode } } };
  return { version, kinds: { [patch.kind]: { channels: { [patch.channel]: patch.enabled } } } };
}

function invalidateEmail(queryClient: QueryClient): void {
  // сторінка листів читає той самий стан (канал EMAIL)
  void queryClient.invalidateQueries({ queryKey: qk.notify.email.me() });
}

/**
 * Перемикач діє одразу: кеш змінюється оптимістично, запити йдуть по черзі (`scope`), і кожен бере версію з кешу
 * в момент відправлення. Поки в черзі є ще натискання, з відповіді беремо лише нову версію (решта кешу вже
 * містить і наступні зміни); останню відповідь кладемо цілком.
 */
export function useUpdateNotifyPreferences() {
  const queryClient = useQueryClient();
  const key = notifyPreferenceKeys.me();
  return useMutation({
    mutationKey: MUTATION_KEY,
    scope: { id: 'notify-preferences' },
    mutationFn: (patch: NotifyPreferencePatch) => {
      const current = queryClient.getQueryData<NotifyPreferencesDto>(key);
      if (!current) throw new Error('Налаштування сповіщень ще не завантажено.');
      return api.put<NotifyPreferencesDto>('/notify/preferences/me', notifyPreferencesRequest(current.version, patch));
    },
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<NotifyPreferencesDto>(key, (prefs) => (prefs ? applyNotifyPatch(prefs, patch) : prefs));
    },
    onSuccess: (saved) => {
      if (queryClient.isMutating({ mutationKey: MUTATION_KEY }) <= 1) {
        queryClient.setQueryData(key, saved);
      } else {
        queryClient.setQueryData<NotifyPreferencesDto>(key, (prefs) => (prefs ? { ...prefs, version: saved.version } : saved));
      }
      invalidateEmail(queryClient);
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) notify.error(STALE_DATA_MESSAGE);
      else notify.error(error, 'Не вдалося зберегти налаштування сповіщень');
      // стан повертаємо з сервера: після кількох натискань «відкотити одне» вже неоднозначно
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}
