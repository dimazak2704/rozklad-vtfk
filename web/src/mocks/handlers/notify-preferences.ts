/**
 * Налаштування сповіщень (notification `GET/PUT /api/notify/preferences/me`, лейн 0b-3a): каталог видів — як
 * `NotificationKind` у notification, зберігаються лише відмінності від типових значень, версія +1 за кожне
 * збереження, застаріла — 409 `PREFERENCES_CHANGED`.
 *
 * Мок не бачить ролей (як handlers/email.ts): типово це демо-користувач krentsin — викладач, куратор і диспетчер.
 * Вигляд студента — прапорець `?mockRole=STUDENT` в адресі сторінки чи запиту. Стан листів тут окремий від
 * handlers/email.ts (на сервері це один стан).
 */
import { http, HttpResponse } from 'msw';
import type {
  NotificationKind,
  NotifyAudience,
  NotifyChannel,
  NotifyDigestMode,
  NotifyKindDto,
  NotifyPreferencesDto,
  QuietHoursDto,
} from '@/api/notify-preferences';
import { apiPath, badRequest, businessRule, problem, readJson } from '../kit';
import { createMockStore } from '../store';

type Rule = 'NONE' | 'ALWAYS' | 'ON' | 'OFF';

interface KindSpec {
  kind: NotificationKind;
  audience: NotifyAudience;
  personal: boolean;
  urgent: boolean;
  rules: Record<NotifyChannel, Rule>;
  modes: readonly NotifyDigestMode[];
  label: string;
  description: string;
}

const CHANNELS: readonly NotifyChannel[] = ['INAPP', 'TELEGRAM', 'EMAIL'];
const MODES: readonly NotifyDigestMode[] = ['IMMEDIATE', 'DAILY', 'WEEKLY'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Види курсового проєкту: правила листів — як `EmailKind`, Telegram надсилають їхні власні потоки. */
const coursework = (kind: NotificationKind, audience: NotifyAudience, email: Rule, label: string, description: string, telegram: Rule = 'ALWAYS'): KindSpec => ({
  kind,
  audience,
  personal: false,
  urgent: true,
  rules: { INAPP: 'NONE', TELEGRAM: telegram, EMAIL: email },
  modes: ['IMMEDIATE'],
  label,
  description,
});

/** Види диплома: застосунок і Telegram, без листів; тихі години діють. */
const diploma = (kind: NotificationKind, audience: NotifyAudience, personal: boolean, inApp: Rule, telegram: Rule, modes: readonly NotifyDigestMode[], label: string, description: string): KindSpec => ({
  kind,
  audience,
  personal,
  urgent: false,
  rules: { INAPP: inApp, TELEGRAM: telegram, EMAIL: 'NONE' },
  modes,
  label,
  description,
});

/** Як `NotificationKind` у notification: порядок — як на сервері. */
export const NOTIFY_KINDS: readonly KindSpec[] = [
  coursework('SUBSTITUTION_NOTICE', 'TEACHER', 'ON', 'Вам поставили заміну', 'Нова заміна, про яку диспетчер повідомляє (можна відповісти «Не можу»).'),
  coursework('SUBSTITUTION_REQUEST', 'TEACHER', 'ON', 'Прохання про заміну', 'Заміна, яку треба підтвердити до строку.'),
  coursework('SUBSTITUTION_CHANGED', 'TEACHER', 'ON', 'Заміну змінено', 'Диспетчер змінив аудиторію чи інші деталі заміни, про яку ви вже отримали лист.'),
  coursework('SUBSTITUTION_CANCELLED', 'TEACHER', 'ON', 'Заміну скасовано', 'Заміну, про яку ви отримали лист, скасовано або передано іншому викладачу.'),
  coursework('SUBSTITUTION_REMINDER', 'TEACHER', 'ON', 'Нагадування про відповідь', 'Строк підтвердити заміну минув, а відповіді ще немає.'),
  coursework('ORDER_TEACHER', 'TEACHER', 'OFF', 'Розпорядження з вашими змінами', 'Рядки опублікованого розпорядження, що стосуються вас.'),
  coursework('SECURITY_TELEGRAM_RELINKED', 'TEACHER', 'ALWAYS', 'Telegram підключено в іншому чаті', 'Попередження безпеки: його не можна вимкнути.'),
  coursework('GENERATION_FINISHED', 'ADMIN', 'ON', 'Генерацію розкладу завершено', 'Генератор закінчив роботу, не впорався або його зупинили.'),
  coursework('SUBSTITUTION_DECLINED', 'ADMIN', 'ON', 'Відмова від заміни', 'Викладач не може взяти заміну: потрібен інший варіант.'),
  coursework('SUBSTITUTION_OBJECTION', 'ADMIN', 'ON', 'Потрібне доповнення до розпорядження', 'Викладач не може взяти заміну з опублікованого розпорядження.'),
  coursework('REQUEST_OVERDUE', 'ADMIN', 'ON', 'Немає відповіді на запит заміни', 'Строк підтвердження минув, а викладач не відповів.'),
  coursework('ABSENCE_REPORTED', 'ADMIN', 'OFF', 'Відсутність викладача', 'Викладач повідомив про відсутність (причина в листі не вказується).'),
  coursework('TEACHER_UNREACHABLE', 'ADMIN', 'OFF', 'Викладач без Telegram', 'Викладач не підключив Telegram, тож про заміну треба сказати самим.', 'NONE'),
  diploma('STUDENT_GRADES_DIGEST', 'STUDENT', true, 'ON', 'ON', ['IMMEDIATE', 'DAILY'], 'Нові оцінки', 'Оцінки й пропуски за пару, коли викладач закінчив їх ставити, або раз на день.'),
  diploma('STUDENT_SUBSTITUTION', 'STUDENT', true, 'ON', 'ON', ['IMMEDIATE'], 'Заміни в моєму розкладі', 'Опублікована заміна пари вашої групи чи підгрупи.'),
  diploma('STUDENT_CONTROL_PERIOD', 'STUDENT', true, 'ON', 'ON', ['IMMEDIATE', 'DAILY'], 'Результати контрольного періоду', 'Оцінка за контрольний період і з чого вона склалася.'),
  diploma('STUDENT_DEBT', 'STUDENT', true, 'ON', 'ON', ['IMMEDIATE'], 'Академічна заборгованість', 'З’явилася чи ліквідована заборгованість після закриття відомості.'),
  diploma('STUDENT_RATING_PUBLISHED', 'STUDENT', true, 'ON', 'ON', ['IMMEDIATE'], 'Рейтинг опубліковано', 'Затверджений рейтинг і ваше місце в ньому.'),
  diploma('STUDENT_WEEKLY', 'STUDENT', true, 'ON', 'OFF', ['WEEKLY'], 'Підсумок тижня', 'Оцінки, пропуски й заборгованості за тиждень одним повідомленням.'),
  diploma('CLAIM_SUBMITTED', 'ADMIN', true, 'ON', 'ON', ['IMMEDIATE', 'DAILY'], 'Нова заява щодо рейтингу', 'Студент подав заяву про додаткові бали чи перегляд рейтингу.'),
  diploma('CLAIM_DECIDED', 'STUDENT', true, 'ON', 'ON', ['IMMEDIATE'], 'Рішення щодо заяви', 'Вашу заяву щодо рейтингу розглянуто.'),
  diploma('JOURNAL_REMINDER', 'TEACHER', false, 'ON', 'ON', ['IMMEDIATE'], 'Нагадування про журнал', 'Пара минула, а відвідування в журналі ще не позначено.'),
  diploma('CURATOR_DAILY', 'CURATOR', true, 'ON', 'ON', ['DAILY'], 'Щоденне зведення групи', 'Пропуски й оцінки вашої групи за день (лише в дні, коли щось сталося).'),
  diploma('CURATOR_THRESHOLD', 'CURATOR', true, 'ON', 'ON', ['IMMEDIATE', 'DAILY'], 'Поріг пропусків', 'Студент вашої групи перейшов поріг пропусків без поважної причини.'),
  diploma('CURATOR_DEBTS', 'CURATOR', true, 'ON', 'OFF', ['DAILY', 'WEEKLY'], 'Заборгованості групи', 'Нові й ліквідовані заборгованості студентів вашої групи.'),
  diploma('DOCUMENT_READY', 'ANYONE', false, 'ALWAYS', 'OFF', ['IMMEDIATE'], 'Документ готовий', 'Замовлений документ сформовано, його можна завантажити.'),
];

const STAFF: readonly NotifyAudience[] = ['TEACHER', 'CURATOR', 'ADMIN', 'ANYONE'];
const STUDENT: readonly NotifyAudience[] = ['STUDENT', 'ANYONE'];

interface KindOverride {
  channels: Partial<Record<NotifyChannel, boolean>>;
  mode?: NotifyDigestMode;
}

interface PreferenceState {
  version: number;
  telegramEnabled: boolean;
  emailEnabled: boolean;
  quietHours: QuietHoursDto;
  overrides: Partial<Record<NotificationKind, KindOverride>>;
}

const state = createMockStore<PreferenceState>(() => ({
  version: 0,
  telegramEnabled: true,
  emailEnabled: true,
  quietHours: { enabled: true, from: '22:00', to: '07:30' },
  overrides: {},
}));

/** `?mockRole=STUDENT` в адресі запиту або (у браузері) сторінки. */
function audiencesOf(request: Request): readonly NotifyAudience[] {
  const fromRequest = new URL(request.url).searchParams.get('mockRole');
  const fromPage = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('mockRole');
  return (fromRequest ?? fromPage) === 'STUDENT' ? STUDENT : STAFF;
}

const switchable = (rule: Rule): boolean => rule === 'ON' || rule === 'OFF';
const defaultOn = (rule: Rule): boolean => rule === 'ON' || rule === 'ALWAYS';

/** Перший підтримуваний режим — типовий (у каталозі він є завжди). */
const defaultMode = (spec: KindSpec): NotifyDigestMode => spec.modes[0] ?? 'IMMEDIATE';

function kindDto(spec: KindSpec, current: PreferenceState): NotifyKindDto {
  const override = current.overrides[spec.kind];
  return {
    kind: spec.kind,
    audience: spec.audience,
    label: spec.label,
    description: spec.description,
    personal: spec.personal,
    urgent: spec.urgent,
    channels: CHANNELS.filter((channel) => spec.rules[channel] !== 'NONE').map((channel) => {
      const rule = spec.rules[channel];
      const chosen = override?.channels[channel];
      return {
        channel,
        enabled: switchable(rule) && chosen !== undefined ? chosen : defaultOn(rule),
        defaultEnabled: defaultOn(rule),
        switchable: switchable(rule),
      };
    }),
    digestModes: [...spec.modes],
    digestMode: override?.mode && spec.modes.includes(override.mode) ? override.mode : defaultMode(spec),
    defaultDigestMode: defaultMode(spec),
  };
}

function preferencesDto(audiences: readonly NotifyAudience[]): NotifyPreferencesDto {
  const current = state.get();
  const kinds = NOTIFY_KINDS.filter((spec) => audiences.includes(spec.audience));
  return {
    version: current.version,
    channels: CHANNELS.filter((channel) => kinds.some((spec) => spec.rules[channel] !== 'NONE')).map((channel) => ({
      channel,
      available: true,
      enabled: channel === 'TELEGRAM' ? current.telegramEnabled : channel === 'EMAIL' ? current.emailEnabled : true,
      switchable: channel !== 'INAPP',
    })),
    quietHours: { ...current.quietHours },
    kinds: kinds.map((spec) => kindDto(spec, current)),
  };
}

const fieldError = (field: string, message: string): Response => badRequest('Перевірте дані запиту.', [{ field, message }]);

interface RequestBody {
  version?: unknown;
  telegramEnabled?: unknown;
  emailEnabled?: unknown;
  quietHours?: unknown;
  kinds?: unknown;
}

/** Перевіряє тіло й повертає новий стан або відповідь з помилкою (як `NotificationSettings` у notification). */
function applyBody(body: RequestBody, audiences: readonly NotifyAudience[]): PreferenceState | Response {
  const current = state.get();
  if (typeof body.version !== 'number') return fieldError('version', 'Вкажіть версію налаштувань, отриману разом із ними.');
  const overrides: PreferenceState['overrides'] = {};
  for (const [kind, value] of Object.entries(current.overrides)) {
    if (value) overrides[kind as NotificationKind] = { channels: { ...value.channels }, mode: value.mode };
  }
  const next: PreferenceState = { ...current, overrides };
  for (const [name, value] of [['telegramEnabled', body.telegramEnabled], ['emailEnabled', body.emailEnabled]] as const) {
    if (value === undefined || value === null) continue;
    if (typeof value !== 'boolean') return fieldError(name, 'Вкажіть true або false.');
    next[name] = value;
  }
  if (body.quietHours !== undefined && body.quietHours !== null) {
    const hours = body.quietHours as Partial<Record<keyof QuietHoursDto, unknown>>;
    if (typeof hours.enabled !== 'boolean') return fieldError('quietHours.enabled', 'Вкажіть true або false.');
    for (const field of ['from', 'to'] as const) {
      const time = hours[field];
      if (typeof time !== 'string' || !TIME.test(time)) return fieldError(`quietHours.${field}`, 'Вкажіть час у форматі ГГ:ХХ, наприклад 22:00.');
    }
    if (hours.from === hours.to) return fieldError('quietHours.to', 'Тихі години мають закінчуватися в інший час, ніж починаються.');
    next.quietHours = { enabled: hours.enabled, from: hours.from as string, to: hours.to as string };
  }
  const kinds = (body.kinds ?? {}) as Record<string, { channels?: Record<string, unknown>; digestMode?: unknown } | null>;
  for (const [name, change] of Object.entries(kinds)) {
    const spec = NOTIFY_KINDS.find((s) => s.kind === name);
    if (!spec) return fieldError(`kinds.${name}`, 'Невідомий вид сповіщень.');
    if (!audiences.includes(spec.audience)) {
      return businessRule('KIND_NOT_ALLOWED', `Цей вид сповіщень не можна змінити для вашого облікового запису: ${spec.label}.`);
    }
    if (!change) return fieldError(`kinds.${name}`, 'Вкажіть канали або режим.');
    const override: KindOverride = { channels: { ...next.overrides[spec.kind]?.channels }, mode: next.overrides[spec.kind]?.mode };
    for (const [channelName, on] of Object.entries(change.channels ?? {})) {
      const channel = CHANNELS.find((c) => c === channelName);
      if (!channel) return fieldError(`kinds.${name}.channels.${channelName}`, 'Невідомий канал.');
      if (typeof on !== 'boolean') return fieldError(`kinds.${name}.channels.${channelName}`, 'Вкажіть true або false.');
      const rule = spec.rules[channel];
      if (!switchable(rule)) {
        return businessRule('CHANNEL_NOT_SWITCHABLE', `«${spec.label}»: цей канал не можна ${rule === 'NONE' ? 'увімкнути — він для цього виду не використовується.' : 'вимкнути.'}`);
      }
      if (on === defaultOn(rule)) delete override.channels[channel];
      else override.channels[channel] = on;
    }
    if (change.digestMode !== undefined && change.digestMode !== null) {
      const mode = MODES.find((m) => m === change.digestMode);
      if (!mode) return fieldError(`kinds.${name}.digestMode`, 'Невідомий режим.');
      if (!spec.modes.includes(mode)) return businessRule('DIGEST_MODE_NOT_SUPPORTED', `«${spec.label}» не надсилається в такому режимі.`);
      override.mode = mode === defaultMode(spec) ? undefined : mode;
    }
    if (Object.keys(override.channels).length === 0 && !override.mode) delete next.overrides[spec.kind];
    else next.overrides[spec.kind] = override;
  }
  if (body.version !== current.version) {
    return problem({
      status: 409,
      slug: 'stale-data',
      code: 'PREFERENCES_CHANGED',
      detail: 'Налаштування сповіщень уже змінено в іншій вкладці чи на іншому пристрої. Оновіть сторінку.',
    });
  }
  next.version = current.version + 1;
  return next;
}

export const handlers = [
  http.get(apiPath('/notify/preferences/me'), ({ request }) => HttpResponse.json(preferencesDto(audiencesOf(request)))),

  http.put(apiPath('/notify/preferences/me'), async ({ request }) => {
    const audiences = audiencesOf(request);
    const result = applyBody(await readJson<RequestBody>(request), audiences);
    if (result instanceof Response) return result;
    state.set(result);
    return HttpResponse.json(preferencesDto(audiences));
  }),
];
