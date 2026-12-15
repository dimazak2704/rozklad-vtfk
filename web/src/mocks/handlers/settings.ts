/**
 * Налаштування системи (CONTRACTS §2: GET/PUT /api/admin/settings). Дзвінки (GET /api/public/bells) мокує
 * область публічних сторінок (handlers/public.ts), витрати ШІ — область імпорту (handlers/import.ts).
 */
import { http, HttpResponse } from 'msw';
import {
  DEFAULT_CHANGES_HISTORY_DAYS,
  DEFAULT_CONFIRM_TIMEOUT_MINUTES,
  DEFAULT_FRIDAY_MAX_PAIRS,
  DEFAULT_TEACHER_MAX_PAIRS_PER_DAY,
  SETTINGS_LIMITS,
} from '@/api/settings-limits';
import type { ApprovalMode, FieldErrorDto, IsoDate, SettingsDto } from '@/api/types';
import { addDays } from '@/lib/date';
import { ACTIVE_BELL_PROFILE, BELL_PROFILES } from '../fixtures';
import { apiPath, badRequest, problem, readJson } from '../kit';
import { adminOnly } from '../session-roles';
import { createMockStore } from '../store';

/** Назва з затвердження таблиці розкладу (R2: «Директор Вінницького технічного фахового коледжу»). */
export const COLLEGE_NAME = 'Вінницький технічний фаховий коледж';

/**
 * Початкові значення — типові значення core (V1_802): «Заступник директора з НР» / «Микола ПОЛІЩУК», 2 год на пару,
 * 120 хв, історія замін для гостей — 7 днів. Режим погодження в моку — CONFIRM (у core типовий NOTIFY): демо-світ показує прохання, строки й
 * змодельовані відповіді в Telegram; NOTIFY вмикається на сторінці налаштувань.
 */
const seed = (): SettingsDto => ({
  approvalMode: 'CONFIRM',
  confirmTimeoutMinutes: DEFAULT_CONFIRM_TIMEOUT_MINUTES,
  signatoryPosition: 'Заступник директора з НР',
  signatoryName: 'Микола ПОЛІЩУК',
  collegeName: COLLEGE_NAME,
  hoursPerPair: 2,
  showTeacherFullNames: false,
  changesHistoryDays: DEFAULT_CHANGES_HISTORY_DAYS,
  teacherMaxPairsPerDay: DEFAULT_TEACHER_MAX_PAIRS_PER_DAY,
  fridayMaxPairs: DEFAULT_FRIDAY_MAX_PAIRS,
  activeBellProfileId: ACTIVE_BELL_PROFILE.id,
  version: 0,
});

const settings = createMockStore<SettingsDto>(seed);

/** Поточні налаштування — для інших областей мок-API (режим погодження замін, підписант розпорядження). */
export function currentSettings(): SettingsDto {
  return settings.get();
}

/** Як у core: гість бачить заміни й розклад з дати «сьогодні мінус changesHistoryDays» (і все майбутнє). */
export function publicHistoryFrom(today: IsoDate): IsoDate {
  return addDays(today, -settings.get().changesHistoryDays);
}

const APPROVAL_MODES: readonly ApprovalMode[] = ['NOTIFY', 'CONFIRM', 'AUTO'];

function isInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function textError(value: unknown, field: string, max: number, empty: string, min = 1): FieldErrorDto | null {
  if (typeof value !== 'string' || value.trim().length < min) return { field, message: empty };
  if (value.trim().length > max) return { field, message: `Не довше ${max} символів` };
  return null;
}

/** Перевірка як у core (Bean Validation): усі помилки полів одразу, українською. */
export function validateSettings(body: Partial<Record<keyof SettingsDto, unknown>>): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  const push = (error: FieldErrorDto | null) => {
    if (error) errors.push(error);
  };
  if (!APPROVAL_MODES.includes(body.approvalMode as ApprovalMode)) {
    errors.push({ field: 'approvalMode', message: 'Оберіть режим погодження замін' });
  }
  const timeout = SETTINGS_LIMITS.confirmTimeoutMinutes;
  if (!isInteger(body.confirmTimeoutMinutes, timeout.min, timeout.max)) {
    errors.push({ field: 'confirmTimeoutMinutes', message: `Ціле число від ${timeout.min} до ${timeout.max} хвилин` });
  }
  push(textError(body.signatoryPosition, 'signatoryPosition', SETTINGS_LIMITS.signatoryPosition, 'Вкажіть посаду підписанта'));
  push(textError(body.signatoryName, 'signatoryName', SETTINGS_LIMITS.signatoryName, 'Вкажіть імʼя підписанта'));
  push(
    textError(
      body.collegeName,
      'collegeName',
      SETTINGS_LIMITS.collegeName.max,
      'Вкажіть назву коледжу',
      SETTINGS_LIMITS.collegeName.min,
    ),
  );
  const hours = SETTINGS_LIMITS.hoursPerPair;
  if (!isInteger(body.hoursPerPair, hours.min, hours.max)) {
    errors.push({ field: 'hoursPerPair', message: `Ціле число від ${hours.min} до ${hours.max}` });
  }
  if (typeof body.showTeacherFullNames !== 'boolean') {
    errors.push({ field: 'showTeacherFullNames', message: 'Має бути так або ні' });
  }
  // старий клієнт поля не надсилає — тоді лишається збережене значення
  const history = SETTINGS_LIMITS.changesHistoryDays;
  if (body.changesHistoryDays !== undefined && body.changesHistoryDays !== null && !isInteger(body.changesHistoryDays, history.min, history.max)) {
    errors.push({ field: 'changesHistoryDays', message: `Від ${history.min} до ${history.max} днів` });
  }
  const teacherPairs = SETTINGS_LIMITS.teacherMaxPairsPerDay;
  if (body.teacherMaxPairsPerDay !== undefined && body.teacherMaxPairsPerDay !== null && !isInteger(body.teacherMaxPairsPerDay, teacherPairs.min, teacherPairs.max)) {
    errors.push({ field: 'teacherMaxPairsPerDay', message: `Від ${teacherPairs.min} до ${teacherPairs.max} пар` });
  }
  const fridayPairs = SETTINGS_LIMITS.fridayMaxPairs;
  if (body.fridayMaxPairs !== undefined && body.fridayMaxPairs !== null && !isInteger(body.fridayMaxPairs, fridayPairs.min, fridayPairs.max)) {
    errors.push({ field: 'fridayMaxPairs', message: `Від ${fridayPairs.min} до ${fridayPairs.max} пар` });
  }
  if (body.activeBellProfileId !== null && !BELL_PROFILES.some((p) => p.id === body.activeBellProfileId)) {
    errors.push({ field: 'activeBellProfileId', message: 'Такого профілю дзвінків немає' });
  }
  return errors;
}

export const handlers = [
  http.get(apiPath('/admin/settings'), () => HttpResponse.json(settings.get())),

  http.put(apiPath('/admin/settings'), async ({ request }) => {
    // як у core: диспетчер налаштування лише бачить
    const denied = adminOnly('Змінювати налаштування може лише адміністратор.');
    if (denied) return denied;
    const body = await readJson<Partial<Record<keyof SettingsDto, unknown>>>(request);
    const errors = validateSettings(body);
    if (typeof body.version !== 'number') errors.push({ field: 'version', message: 'Оновіть сторінку: бракує версії налаштувань' });
    if (errors.length > 0) return badRequest('Перевірте налаштування.', errors);
    // як у core: зберегти можна лише ту версію, яку бачили (інакше 409 stale-data)
    if (body.version !== settings.get().version) {
      return problem({
        status: 409,
        slug: 'stale-data',
        title: 'Дані змінилися',
        detail: 'Запис щойно змінив інший користувач. Оновіть сторінку та повторіть дію.',
      });
    }
    const next: SettingsDto = {
      approvalMode: body.approvalMode as ApprovalMode,
      confirmTimeoutMinutes: body.confirmTimeoutMinutes as number,
      signatoryPosition: (body.signatoryPosition as string).trim(),
      signatoryName: (body.signatoryName as string).trim(),
      collegeName: (body.collegeName as string).trim(),
      hoursPerPair: body.hoursPerPair as number,
      showTeacherFullNames: body.showTeacherFullNames as boolean,
      changesHistoryDays: (body.changesHistoryDays as number | null | undefined) ?? settings.get().changesHistoryDays,
      teacherMaxPairsPerDay: (body.teacherMaxPairsPerDay as number | null | undefined) ?? settings.get().teacherMaxPairsPerDay,
      fridayMaxPairs: (body.fridayMaxPairs as number | null | undefined) ?? settings.get().fridayMaxPairs,
      activeBellProfileId: (body.activeBellProfileId as string | null) ?? null,
      version: settings.get().version + 1,
    };
    settings.set(next);
    return HttpResponse.json(next);
  }),

];
