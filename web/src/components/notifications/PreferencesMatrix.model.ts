/**
 * Чиста модель матриці налаштувань сповіщень (P-03, лейн 1-4c): які канали показати стовпцями, які види — рядками,
 * що стоїть у клітинці, одне речення «як прийде» для рядка, зворотна зміна для «Скасувати» і текст сповіщення
 * після збереження. Без React: усе тут перевіряється звичайними тестами.
 */
import {
  deliversThrough,
  visibleKinds,
  type NotifyAudience,
  type NotifyChannel,
  type NotifyChannelDto,
  type NotifyDigestMode,
  type NotifyKindDto,
  type NotifyPreferencePatch,
  type NotifyPreferencesDto,
} from '@/api/notify-preferences';

export const CHANNEL_LABEL: Record<NotifyChannel, string> = {
  INAPP: 'У застосунку',
  TELEGRAM: 'Telegram',
  EMAIL: 'Пошта',
};

/** Як канал читається всередині речення: «прийде у застосунку й у Telegram». */
const CHANNEL_IN_SENTENCE: Record<NotifyChannel, string> = {
  INAPP: 'у застосунку',
  TELEGRAM: 'у Telegram',
  EMAIL: 'на пошту',
};

export const DIGEST_LABEL: Record<NotifyDigestMode, string> = {
  IMMEDIATE: 'Одразу',
  DAILY: 'Раз на день',
  WEEKLY: 'Раз на тиждень',
};

/** Порядок і заголовки груп рядків; у студента група одна, тож заголовка там немає. */
const AUDIENCE_ORDER: readonly NotifyAudience[] = ['TEACHER', 'CURATOR', 'ADMIN', 'STUDENT', 'ANYONE'];
export const AUDIENCE_TITLE: Record<NotifyAudience, string> = {
  TEACHER: 'Викладачу',
  CURATOR: 'Куратору',
  ADMIN: 'Диспетчеру',
  STUDENT: 'Навчання',
  ANYONE: 'Документи',
};

export interface MatrixOptions {
  /** Чи працює бот на сервері (`features.telegram`): без нього про Telegram ані слова (UI.md, примітка вгорі). */
  telegram: boolean;
  /** Чи людина куратор (`extensions.curatedGroups`): кураторські види — лише тоді. */
  curator: boolean;
}

/** Стовпець матриці: канал і його головний перемикач. */
export interface MatrixColumn extends NotifyChannelDto {
  label: string;
}

/**
 * Канали-стовпці. Telegram ховаємо, коли бота немає (навіть якщо сервер його перелічив); недоступну пошту лишаємо
 * — людина бачить свій вибір і пояснення, чому листи поки не йдуть.
 */
export function matrixColumns(prefs: NotifyPreferencesDto, options: Pick<MatrixOptions, 'telegram'>): MatrixColumn[] {
  return prefs.channels
    .filter((channel) => channel.channel !== 'TELEGRAM' || (options.telegram && channel.available))
    .map((channel) => ({ ...channel, label: CHANNEL_LABEL[channel.channel] }));
}

export interface MatrixGroup {
  audience: NotifyAudience;
  title: string;
  kinds: NotifyKindDto[];
}

/** Рядки за групами; вид без жодного видимого каналу (лише Telegram, а бота немає) не показуємо зовсім. */
export function matrixGroups(prefs: NotifyPreferencesDto, columns: readonly MatrixColumn[], options: Pick<MatrixOptions, 'curator'>): MatrixGroup[] {
  const shown = new Set(columns.map((column) => column.channel));
  const kinds = visibleKinds(prefs, { curator: options.curator }).filter((kind) => kind.channels.some((cell) => shown.has(cell.channel)));
  return AUDIENCE_ORDER.map((audience) => ({ audience, title: AUDIENCE_TITLE[audience], kinds: kinds.filter((kind) => kind.audience === audience) })).filter(
    (group) => group.kinds.length > 0,
  );
}

/**
 * Що в клітинці: `none` — вид цим каналом не надсилається; `fixed` — правило, яке не змінити («Завжди» чи «Ні»);
 * `switch` — перемикач; `disabled`, коли головний перемикач каналу вимкнено чи канал недоступний (вибір видно).
 */
export type MatrixCell =
  | { type: 'none' }
  | { type: 'fixed'; on: boolean }
  | { type: 'switch'; checked: boolean; disabled: boolean };

export function matrixCell(kind: NotifyKindDto, column: MatrixColumn): MatrixCell {
  const cell = kind.channels.find((c) => c.channel === column.channel);
  if (!cell) return { type: 'none' };
  if (!cell.switchable) return { type: 'fixed', on: cell.defaultEnabled };
  return { type: 'switch', checked: cell.enabled, disabled: !column.available || !column.enabled };
}

/** Чи є в групі вибір режиму (більше одного): тоді в таблиці потрібен стовпець «Коли». */
export function hasDigestChoice(kinds: readonly NotifyKindDto[]): boolean {
  return kinds.some((kind) => kind.digestModes.length > 1);
}

function joinChannels(channels: readonly NotifyChannel[]): string {
  const words = channels.map((channel) => CHANNEL_IN_SENTENCE[channel]);
  if (words.length <= 1) return words.join('');
  const head = words.slice(0, -1).join(', ');
  // милозвучність: «у застосунку й у Telegram», але «у Telegram і на пошту»
  const and = /[аеєиіїоуюяaeiouy]$/i.test(head) ? 'й' : 'і';
  return `${head} ${and} ${words[words.length - 1]}`;
}

/**
 * Одне речення: як цей вид прийде зараз, з урахуванням головних перемикачів і доступності каналів.
 * «Одразу: у застосунку й у Telegram.», «Раз на день: у застосунку.», «Зараз не надходить.»
 */
export function kindSummary(prefs: NotifyPreferencesDto, kind: NotifyKindDto, columns: readonly MatrixColumn[]): string {
  const channels = columns
    .filter((column) => column.available && deliversThrough(prefs, kind, column.channel))
    .map((column) => column.channel);
  if (channels.length === 0) return 'Зараз не надходить.';
  return `${DIGEST_LABEL[kind.digestMode]}: ${joinChannels(channels)}.`;
}

/** Тихі години одним реченням. */
export function quietHoursSummary(prefs: NotifyPreferencesDto): string {
  const { enabled, from, to } = prefs.quietHours;
  if (!enabled) return 'Сповіщення приходять у будь-який час.';
  const urgent = prefs.kinds.some((kind) => kind.urgent) ? ' Термінові, як-от заміни, приходять одразу.' : '';
  return `З ${from} до ${to} сповіщення чекають кінця тихих годин.${urgent}`;
}

/** Зміна, що повертає стан `before` для того, що змінює `patch` (кнопка «Скасувати» у сповіщенні). */
export function inversePatch(before: NotifyPreferencesDto, patch: NotifyPreferencePatch): NotifyPreferencePatch | null {
  if ('quietHours' in patch) return { quietHours: { ...before.quietHours } };
  if (!('kind' in patch)) {
    const master = before.channels.find((c) => c.channel === patch.channel);
    return master ? { channel: patch.channel, enabled: master.enabled } : null;
  }
  const kind = before.kinds.find((k) => k.kind === patch.kind);
  if (!kind) return null;
  if ('digestMode' in patch) return { kind: patch.kind, digestMode: kind.digestMode };
  const cell = kind.channels.find((c) => c.channel === patch.channel);
  return cell ? { kind: patch.kind, channel: patch.channel, enabled: cell.enabled } : null;
}

/** Чи зміна справді щось змінює (повторне натискання на вже вибраний режим — ні). */
export function changesSomething(before: NotifyPreferencesDto, patch: NotifyPreferencePatch): boolean {
  const inverse = inversePatch(before, patch);
  return inverse !== null && JSON.stringify(inverse) !== JSON.stringify(patch);
}

/** Текст сповіщення після збереження: результат тими ж словами, що й дія. */
export function patchMessage(before: NotifyPreferencesDto, patch: NotifyPreferencePatch): string {
  if ('quietHours' in patch) {
    const { enabled, from, to } = patch.quietHours;
    return enabled ? `Тихі години: ${from}–${to}` : 'Тихі години вимкнено';
  }
  if (!('kind' in patch)) {
    if (patch.channel === 'EMAIL') return patch.enabled ? 'Листи на пошту увімкнено' : 'Листи на пошту вимкнено';
    return patch.enabled ? 'Сповіщення в Telegram увімкнено' : 'Сповіщення в Telegram вимкнено';
  }
  const label = before.kinds.find((k) => k.kind === patch.kind)?.label ?? 'Сповіщення';
  if ('digestMode' in patch) return `«${label}»: ${DIGEST_LABEL[patch.digestMode].toLowerCase()}`;
  const where = CHANNEL_IN_SENTENCE[patch.channel];
  return patch.enabled ? `«${label}» знову приходить ${where}` : `«${label}» більше не приходить ${where}`;
}

/** Назва перемикача клітинки для читача екрана: «Нові оцінки — Telegram». */
export function cellLabel(kind: NotifyKindDto, column: MatrixColumn): string {
  return `${kind.label} — ${column.label}`;
}

/** Чому стовпець не діє, одним коротким реченням (або null, коли діє). */
export function columnNote(column: MatrixColumn): string | null {
  if (!column.available) return column.channel === 'EMAIL' ? 'Сервер поки не надсилає листи.' : 'Канал поки не працює на сервері.';
  if (column.switchable && !column.enabled) return 'Вимкнено для всіх сповіщень.';
  return null;
}
