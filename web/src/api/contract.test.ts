/**
 * Контрактний тест мок-API проти бекенду: назви полів кожної відповіді мока звіряються з компонентами
 * Java-записів (record) DTO, які справді серіалізує сервер (services/*). Так мок не може тихо приховати
 * розбіжність: нове, перейменоване чи зникле поле DTO валить цей тест, доки мок і типи не оновлено.
 *
 * Читаються сирці, а не OpenAPI: springdoc віддає схему лише з запущеного сервісу, а тест має працювати
 * без бекенду. Записи й компоненти з `@JsonInclude(NON_NULL | NON_ABSENT | NON_EMPTY | NON_DEFAULT)` (importer,
 * `UserProfile.extensions`) допускають відсутність поля.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type {
  AbsenceDto,
  BindingCodeDto,
  ChangeDto,
  ChatBindingDto,
  DashboardDto,
  DeliveryDto,
  EmailDeliveryDto,
  EmailPreferencesDto,
  GenerationJobCreated,
  ImportJobDto,
  MyBindingDto,
  Page,
  PublicChangesDto,
  ScheduleDto,
  TimetableVersionDto,
} from '@/api/types';
import { setMockTelegram } from '@/mocks/features';
import { STUDENT_ME } from '@/mocks/handlers/me';
import { ACTIVE_SEMESTER, groupNamed } from '@/mocks/fixtures';
import { resetMockStores } from '@/mocks/store';

/** Понеділок демо-ранку (як у тестах admin-daily). */
const NOW = new Date('2026-11-09T05:40:00Z');
const DAY = '2026-11-09';

interface RecordShape {
  /** Усі поля JSON (з урахуванням `@JsonProperty`). */
  fields: string[];
  /** Поля, яких може не бути (`@JsonInclude(NON_NULL|NON_ABSENT|NON_EMPTY|NON_DEFAULT)` на компоненті чи записі). */
  optional: Set<string>;
}

type ReadFile = (path: string, encoding: 'utf8') => Promise<string>;
let readFile: ReadFile;
/** Тести запускаються з теки web/, сирці бекенду — поруч у services/. */
let servicesDir = '';

beforeAll(async () => {
  // модулі Node підтягуємо динамічно: у tsconfig застосунку немає типів node (як у import.test.ts)
  const fsModule = 'node:fs/promises';
  ({ readFile } = (await import(/* @vite-ignore */ fsModule)) as { readFile: ReadFile });
  const { process } = globalThis as unknown as { process: { cwd(): string } };
  servicesDir = `${process.cwd().replace(/\\/g, '/')}/../services/`;
});

const sources = new Map<string, string>();

async function source(path: string): Promise<string> {
  const cached = sources.get(path);
  if (cached !== undefined) return cached;
  const text = await readFile(`${servicesDir}${path}`, 'utf8');
  sources.set(path, text);
  return text;
}

/** Ділить рядок за комами верхнього рівня (без ком усередині <>, () і рядків в анотаціях). */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = '';
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === '<' || char === '(')) depth += 1;
    if (!quoted && (char === '>' || char === ')')) depth -= 1;
    if (!quoted && depth === 0 && char === ',') {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/** `@JsonInclude`, з яким Jackson пропускає поле: null, порожній Optional, порожня колекція чи значення за замовчуванням. */
const OMITTABLE = /@JsonInclude\(JsonInclude\.Include\.NON_(?:NULL|ABSENT|EMPTY|DEFAULT)\)/;

/** Компоненти `record Name(...)` у файлі: імʼя поля JSON і чи може воно бути відсутнім. */
async function javaRecord(path: string, name: string): Promise<RecordShape> {
  const text = (await source(path)).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const start = new RegExp(`record\\s+${name}(<[^>]*>)?\\s*\\(`).exec(text);
  if (!start) throw new Error(`У ${path} немає record ${name}`);
  let depth = 1;
  let index = start.index + start[0].length;
  const from = index;
  while (depth > 0 && index < text.length) {
    if (text[index] === '(') depth += 1;
    if (text[index] === ')') depth -= 1;
    index += 1;
  }
  const header = text.slice(Math.max(0, start.index - 200), start.index);
  const recordNonNull = new RegExp(String.raw`${OMITTABLE.source}\s*(public\s+)?$`).test(header.trimEnd() + ' ');
  const fields: string[] = [];
  const optional = new Set<string>();
  for (const component of splitTopLevel(text.slice(from, index - 1))) {
    const rename = /@JsonProperty\("([^"]+)"\)/.exec(component)?.[1];
    const cleaned = component.replace(/@\w+(\.\w+)*(\([^)]*\))?/g, ' ').trim();
    const field = rename ?? cleaned.split(/\s+/).at(-1);
    if (!field) continue;
    fields.push(field);
    if (recordNonNull || OMITTABLE.test(component)) optional.add(field);
  }
  return { fields, optional };
}

const CORE = 'core/src/main/java/ua/vtc/rozklad/core/';
const NOTIFY = 'notification/src/main/java/ua/vtc/rozklad/notification/';
const IMPORTER = 'importer/src/main/java/ua/vtc/rozklad/importer/';

/** Ключі відповіді мока = поля DTO (необовʼязкові можуть бути відсутні, зайвих — жодних). */
async function expectShape(value: unknown, path: string, record: string): Promise<void> {
  expect(value, `${record}: відповідь мока порожня`).toBeTypeOf('object');
  expect(value).not.toBeNull();
  const shape = await javaRecord(path, record);
  const keys = Object.keys(value as object).sort();
  const required = shape.fields.filter((f) => !shape.optional.has(f)).sort();
  const extra = keys.filter((k) => !shape.fields.includes(k));
  const missing = required.filter((f) => !keys.includes(f));
  expect({ record, extra, missing }).toEqual({ record, extra: [], missing: [] });
}

function first<T>(list: readonly T[] | undefined, what: string): T {
  const item = list?.[0];
  if (item === undefined) throw new Error(`Мок не повернув жодного запису: ${what}`);
  return item;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetMockStores();
  return () => vi.useRealTimers();
});

describe('контракт мок-API ↔ core', () => {
  it('зміни, історія й сторони — ChangeDto', async () => {
    const change = first(await api.get<ChangeDto[]>('/admin/changes', { date: DAY }), 'зміни дати');
    const path = `${CORE}substitution/internal/change/ChangeDto.java`;
    await expectShape(change, path, 'ChangeDto');
    await expectShape(change.original, path, 'Parties');
    await expectShape(first(change.history, 'історія'), path, 'HistoryEntry');
  });

  it('розпорядження, рядок і архів — OrderDto', async () => {
    const path = `${CORE}order/internal/view/OrderDto.java`;
    const draft = await api.get<{ items: unknown[] }>('/admin/orders/draft', { date: DAY });
    await expectShape(draft, path, 'OrderDto');
    await expectShape(first(draft.items, 'рядки чернетки'), path, 'Item');
    const archive = await api.get<Page<unknown>>('/admin/orders', { status: 'PUBLISHED' });
    await expectShape(first(archive.items, 'архів'), path, 'Summary');
  });

  it('панель — DashboardDto і сповіщення', async () => {
    const path = `${CORE}order/internal/dashboard/DashboardDto.java`;
    const dashboard = await api.get<DashboardDto>('/admin/dashboard', { date: DAY });
    await expectShape(dashboard, path, 'DashboardDto');
    await expectShape(first(dashboard.alerts, 'сповіщення'), path, 'Alert');
    await expectShape(dashboard.orderDraft, path, 'OrderDraft');
  });

  it('відсутності, зачеплені пари, LessonView і варіанти', async () => {
    const absence = first(await api.get<AbsenceDto[]>('/admin/absences', { from: DAY, to: DAY }), 'відсутності');
    await expectShape(absence, `${CORE}substitution/internal/absence/AbsenceDto.java`, 'AbsenceDto');
    const affected = await api.get<Array<{ lesson: { id: string }; date: string }>>(`/admin/absences/${absence.id}/affected`);
    const item = first(affected, 'зачеплені пари');
    await expectShape(item, `${CORE}substitution/internal/absence/AffectedLessonDto.java`, 'AffectedLessonDto');
    await expectShape(item.lesson, `${CORE}timetable/LessonView.java`, 'LessonView');
    const options = await api.get<{ options: unknown[] }>(`/admin/lessons/${item.lesson.id}/options`);
    const path = `${CORE}substitution/internal/options/OptionDto.java`;
    await expectShape(options, path, 'LessonOptions');
    await expectShape(first(options.options, 'варіанти'), path, 'OptionDto');
  });

  it('рекомендатор v2: відмови, «Інший викладач…», план дня й пакет рішень', async () => {
    const options = `${CORE}substitution/internal/options/`;
    // демо-ранок: у відрядженого перший кандидат відмовився — його видно в `declined`
    const absences = await api.get<AbsenceDto[]>('/admin/absences', { from: DAY, to: DAY });
    const trip = absences.find((a) => a.reasonCategory === 'BUSINESS_TRIP');
    if (!trip) throw new Error('У демо-ранку має бути відрядження');
    const affected = await api.get<Array<{ lesson: { id: string } }>>(`/admin/absences/${trip.id}/affected`);
    const lessonId = first(affected, 'пари відрядженого').lesson.id;
    const withDecline = await api.get<{ declined: unknown[] }>(`/admin/lessons/${lessonId}/options`);
    await expectShape(first(withDecline.declined, 'відмови'), `${options}OptionDto.java`, 'Declined');

    const availability = await api.get<unknown[]>(`/admin/lessons/${lessonId}/teacher-availability`);
    await expectShape(first(availability, 'стан викладачів'), `${options}TeacherAvailability.java`, 'Item');

    const plan = await api.get<{ lessons: Array<{ lesson: unknown }> }>(`/admin/absences/${trip.id}/plan`, { date: DAY });
    await expectShape(plan, `${options}DayPlanDto.java`, 'DayPlanDto');
    await expectShape(first(plan.lessons, 'пари плану'), `${options}DayPlanDto.java`, 'PlannedLesson');

    const lesson = (first(plan.lessons, 'пари плану') as { lesson: { id: string; pair: number; group: { id: string } } }).lesson;
    const created = await api.post<ChangeDto[]>('/admin/changes/batch', {
      changes: [{ kind: 'CANCEL', date: DAY, pairFrom: lesson.pair, groupId: lesson.group.id, originalLessonId: lesson.id, reasonCode: 'ABSENT' }],
    });
    await expectShape(first(created, 'пакет'), `${CORE}substitution/internal/change/ChangeDto.java`, 'ChangeDto');
    const request = `${CORE}substitution/internal/change/BatchChangesRequest.java`;
    expect((await javaRecord(request, 'BatchChangesRequest')).fields).toEqual(['changes']);
  });

  it('публічні: meta, дзвінки, довідники, розклад, зміни', async () => {
    const calendar = `${CORE}calendar/internal/CalendarDtos.java`;
    const meta = await api.get<{ semester: unknown; nextStudyDay: unknown; features: unknown }>('/public/meta');
    await expectShape(meta, calendar, 'PublicMetaDto');
    await expectShape(meta.features, calendar, 'FeaturesDto');
    await expectShape(meta.semester, calendar, 'SemesterRefDto');
    await expectShape(meta.nextStudyDay, calendar, 'StudyDayDto');
    const bells = await api.get<{ slots: unknown[] }>('/public/bells', { date: DAY });
    await expectShape(bells, calendar, 'BellsDto');
    await expectShape(first(bells.slots, 'дзвінки'), calendar, 'SlotDto');

    const catalog = `${CORE}catalog/internal/PublicCatalogDtos.java`;
    await expectShape(first(await api.get<unknown[]>('/public/groups'), 'групи'), catalog, 'PublicGroupDto');
    await expectShape(first(await api.get<unknown[]>('/public/teachers'), 'викладачі'), catalog, 'PublicTeacherDto');
    await expectShape(first(await api.get<unknown[]>('/public/rooms'), 'аудиторії'), catalog, 'PublicRoomDto');

    const view = `${CORE}timetable/ScheduleView.java`;
    const schedule = await api.get<ScheduleDto>(`/public/schedule/group/${groupNamed('4КІ1').id}`, { from: DAY, to: DAY });
    await expectShape(schedule, view, 'ScheduleView');
    await expectShape(schedule.owner, view, 'Owner');
    await expectShape(first(schedule.days, 'дні'), view, 'Day');
    const lesson = first(first(schedule.days, 'дні').lessons, 'заняття дня');
    await expectShape(lesson, `${CORE}timetable/LessonView.java`, 'LessonView');
    // парність рядка шаблону: позначка «лише по чисельниках/знаменниках» на картці
    expect(['BOTH', 'NUMERATOR', 'DENOMINATOR']).toContain(lesson.parity);
    // блок дня: НС 4КІ1 16.11 з видом і аудиторією (персонал, бо дата може бути давнішою за відкриту історію)
    const ons = await api.get<ScheduleDto>(
      `/public/schedule/group/${groupNamed('4КІ1').id}`,
      { from: '2026-11-16', to: '2026-11-16' },
      { headers: { Authorization: 'Bearer staff' } },
    );
    const block = first(first(ons.days, 'дні НС').practices, 'блок НС');
    await expectShape(block, view, 'Practice');
    await expectShape(block.kind, view, 'Kind');

    // масове оновлення календаря з графіка (пробне)
    const importPath = `${CORE}calendar/internal/CalendarPeriodImportDtos.java`;
    const imported = await api.post<{ periods: unknown[]; outOfSemester: Array<{ kept: unknown[] }>; groupSemesters: unknown; lessons: unknown }>(
      '/admin/import/calendar-periods',
      {
        academicYear: '2026/2027',
        periods: [
          { sourceKey: 'k1', kindCode: 'К', title: 'Зимові канікули', startsOn: '2026-12-28', endsOn: '2027-01-08', scope: 'ALL', groupCodes: null, courses: null, roomName: null, studyMode: null, orderNote: null },
        ],
        groupSemesters: [{ groupCode: '4КІ1', semesterNumber: 1, theoryWeeks: 20, exams: 4 }],
      },
      { query: { dryRun: true } },
    );
    await expectShape(imported, importPath, 'CalendarPeriodImportResult');
    await expectShape(first(imported.periods, 'рядки імпорту'), importPath, 'PeriodRow');
    const out = first(imported.outOfSemester, 'поза семестрами');
    await expectShape(out, importPath, 'OutOfSemester');
    await expectShape(first(out.kept, 'збережені частини'), importPath, 'KeptPart');
    await expectShape(imported.groupSemesters, importPath, 'GroupSemesterCounts');

    const changesPath = `${CORE}order/internal/publicview/PublicChangesDto.java`;
    // №35 (19.10) давніше за тиждень від «зараз» тесту: архів бачить лише персонал (будь-який Bearer для мока)
    const changes = await api.get<PublicChangesDto>('/public/changes', { date: '2026-10-19' }, { headers: { Authorization: 'Bearer staff' } });
    await expectShape(changes, changesPath, 'PublicChangesDto');
    await expectShape(changes.order, changesPath, 'PublishedOrder');
    const group = first(changes.groups, 'групи змін');
    await expectShape(group, changesPath, 'GroupChanges');
    const row = first(group.items, 'рядки змін');
    await expectShape(row, changesPath, 'ChangeView');
    await expectShape(row.from, changesPath, 'Side');
  });

  it('налаштування, версії розкладу, задача генерації, профіль користувача', async () => {
    await expectShape(await api.get('/admin/settings'), `${CORE}settings/web/SettingsDto.java`, 'SettingsDto');
    const versions = await api.get<TimetableVersionDto[]>('/admin/timetable/versions', { semesterId: ACTIVE_SEMESTER.id });
    await expectShape(first(versions, 'версії'), `${CORE}timetable/internal/version/TimetableVersionDto.java`, 'TimetableVersionDto');
    // без ліміту часу — автоматичний режим, як надсилає вебзастосунок
    const { jobId } = await api.post<GenerationJobCreated>('/admin/generation/jobs', {
      semesterId: ACTIVE_SEMESTER.id,
      scope: {},
    });
    await expectShape(await api.get(`/admin/generation/jobs/${jobId}`), `${CORE}timetable/internal/generation/GenerationJobDto.java`, 'GenerationJobDto');
    await expectShape(await api.get('/me'), `${CORE}identity/UserProfile.java`, 'UserProfile');
  });
});

describe('контракт мок-API ↔ core: каталог, календар, навантаження, облік', () => {
  it('каталог — DTO з version і посиланнями', async () => {
    const catalog = `${CORE}catalog/internal/`;
    const page = <T,>(path: string) => api.get<Page<T>>(path);
    await expectShape(first((await page('/admin/teachers')).items, 'викладачі'), `${catalog}TeacherDtos.java`, 'TeacherDto');
    await expectShape(first((await page('/admin/rooms')).items, 'аудиторії'), `${catalog}RoomDtos.java`, 'RoomDto');
    const group = first((await page<{ subgroups: unknown[] }>('/admin/groups')).items, 'групи');
    await expectShape(group, `${catalog}GroupDtos.java`, 'GroupDto');
    await expectShape(first((await page('/admin/disciplines')).items, 'дисципліни'), `${catalog}DisciplineDtos.java`, 'DisciplineDto');
    await expectShape(first((await page('/admin/departments')).items, 'відділення'), `${catalog}StructureDtos.java`, 'DepartmentDto');
    await expectShape(first((await page('/admin/specialties')).items, 'спеціальності'), `${catalog}StructureDtos.java`, 'SpecialtyDto');
    // у демо-каталозі комісій і корпусів може не бути — тоді перевіряти нічого
    const commission = (await page('/admin/cycle-commissions')).items[0];
    if (commission) await expectShape(commission, `${catalog}StructureDtos.java`, 'CycleCommissionDto');
    const building = (await page('/admin/buildings')).items[0];
    if (building) await expectShape(building, `${catalog}StructureDtos.java`, 'BuildingDto');
  });

  it('календар — семестри, тижні, профілі дзвінків, періоди', async () => {
    const calendar = `${CORE}calendar/internal/CalendarDtos.java`;
    const semester = first(await api.get<Array<{ id: string }>>('/admin/semesters'), 'семестри');
    await expectShape(semester, calendar, 'SemesterDto');
    await expectShape(first(await api.get<unknown[]>(`/admin/semesters/${semester.id}/weeks`), 'тижні'), calendar, 'SemesterWeekDto');
    const profile = first(await api.get<Array<{ slots: unknown[] }>>('/admin/bell-profiles'), 'профілі');
    await expectShape(profile, calendar, 'BellProfileDto');
    await expectShape(first(profile.slots, 'слоти'), calendar, 'BellSlotDto');
    const periods = await api.get<Array<{ periodKind?: unknown; room?: unknown }>>('/admin/calendar-periods', { semesterId: semester.id });
    await expectShape(first(periods, 'періоди'), calendar, 'CalendarPeriodDto');
    await expectShape(first(periods, 'періоди').periodKind, calendar, 'PeriodKindRef');
    await expectShape(periods.find((p) => p.room)?.room, `${CORE}catalog/RoomRef.java`, 'RoomRef');

    // довідник видів і пробне збереження зміни ефекту
    const kindsPath = `${CORE}calendar/internal/PeriodKindDtos.java`;
    const kinds = await api.get<Array<{ id: string; code: string; name: string; effect: string; version: number }>>('/admin/period-kinds');
    await expectShape(first(kinds, 'види періодів'), kindsPath, 'PeriodKindDto');
    const practice = kinds.find((k) => k.code === 'НП') as (typeof kinds)[number];
    const impact = await api.put<{ lessons: unknown }>(
      `/admin/period-kinds/${practice.id}`,
      { code: practice.code, name: practice.name, effect: 'INFO', version: practice.version },
      { query: { dryRun: true } },
    );
    await expectShape(impact, kindsPath, 'PeriodKindImpactDto');
    await expectShape(impact.lessons, kindsPath, 'LessonCounts');
    await expectShape(first(await api.get<unknown[]>('/admin/shift-windows'), 'вікна змін'), calendar, 'ShiftWindowDto');
  });

  it('навантаження й облік годин', async () => {
    const item = first(await api.get<Array<{ teachers: unknown[] }>>('/admin/load', { semesterId: ACTIVE_SEMESTER.id }), 'навантаження');
    await expectShape(item, `${CORE}load/internal/LoadDtos.java`, 'LoadItemDto');
    const rows = await api.get<Array<{ suggestion: unknown }>>('/admin/accounting', { semesterId: ACTIVE_SEMESTER.id });
    await expectShape(first(rows, 'облік'), `${CORE}accounting/internal/web/AccountingRowDto.java`, 'AccountingRowDto');
    const suggested = rows.find((row) => row.suggestion);
    if (suggested) await expectShape(suggested.suggestion, `${CORE}accounting/internal/web/AccountingRowDto.java`, 'SuggestionDto');
    const stats = await api.get<unknown[]>('/admin/accounting/teachers', { month: '2026-10' });
    if (stats.length > 0) await expectShape(stats[0], `${CORE}accounting/internal/web/TeacherStatsDto.java`, 'TeacherStatsDto');
    const theoryPath = `${CORE}accounting/internal/web/GroupTheoryDto.java`;
    const theory = await api.get<Array<{ offPeriods: Array<{ kind: unknown }> }>>('/admin/accounting/theory', { semesterId: ACTIVE_SEMESTER.id });
    await expectShape(first(theory, 'тижні теорії'), theoryPath, 'GroupTheoryDto');
    const off = theory.find((t) => t.offPeriods.length > 0)?.offPeriods[0];
    await expectShape(off, theoryPath, 'OffPeriodDto');
    await expectShape(off?.kind, theoryPath, 'KindDto');
  });
});

describe('контракт мок-API ↔ notification', () => {
  it('журнал доставок — сторінка DeliveryDto', async () => {
    const page = await api.get<Page<DeliveryDto>>('/notify/deliveries');
    await expectShape(page, `${NOTIFY}shared/PageResponse.java`, 'PageResponse');
    await expectShape(first(page.items, 'доставки'), `${NOTIFY}delivery/web/DeliveryController.java`, 'DeliveryDto');
  });

  it('привʼязки, код привʼязки й стан бота', async () => {
    // коди привʼязки є лише з ботом (без нього — 409 TELEGRAM_DISABLED)
    setMockTelegram(true);
    const path = `${NOTIFY}binding/web/BindingController.java`;
    await expectShape(first(await api.get<ChatBindingDto[]>('/notify/bindings'), 'привʼязки'), path, 'BindingDto');
    const mine = await api.get<MyBindingDto>('/notify/bindings/me');
    await expectShape(mine, path, 'MyBindingDto');
    await expectShape(mine.binding, path, 'BindingDto');
    const code = await api.post<BindingCodeDto>('/notify/bindings/codes', { type: 'ADMIN_CHAT' });
    await expectShape(code, path, 'BindingCodeDto');
    await expectShape(await api.get('/notify/bot'), `${NOTIFY}telegram/BotStatus.java`, 'Status');
  });

  it('листи на пошту: мої налаштування, стан пошти й журнал листів', async () => {
    const prefsPath = `${NOTIFY}email/web/EmailPreferencesController.java`;
    const prefs = await api.get<EmailPreferencesDto>('/notify/email/me');
    await expectShape(prefs, prefsPath, 'EmailSettingsDto');
    await expectShape(prefs.channel, prefsPath, 'ChannelDto');
    await expectShape(first(prefs.kinds, 'види листів'), prefsPath, 'KindDto');
    await expectShape(await api.post('/notify/email/me/test'), prefsPath, 'TestLetterDto');
    const adminPath = `${NOTIFY}email/web/EmailAdminController.java`;
    await expectShape(await api.get('/notify/email/status'), adminPath, 'StatusDto');
    const page = await api.get<Page<EmailDeliveryDto>>('/notify/email/deliveries');
    await expectShape(page, `${NOTIFY}shared/PageResponse.java`, 'PageResponse');
    await expectShape(first(page.items, 'листи'), adminPath, 'EmailDeliveryDto');
  });

  it('налаштування сповіщень і скринька', async () => {
    const prefsPath = `${NOTIFY}preference/web/NotificationPreferencesController.java`;
    const prefs = await api.get<{
      channels: unknown[];
      quietHours: unknown;
      kinds: { channels: unknown[] }[];
    }>('/notify/preferences/me');
    await expectShape(prefs, prefsPath, 'PreferencesDto');
    await expectShape(first(prefs.channels, 'канали'), prefsPath, 'ChannelDto');
    await expectShape(prefs.quietHours, `${NOTIFY}preference/NotificationSettings.java`, 'QuietHoursValue');
    const kind = first(prefs.kinds, 'види сповіщень');
    await expectShape(kind, prefsPath, 'KindDto');
    await expectShape(first(kind.channels, 'канали виду'), prefsPath, 'KindChannelDto');
    const inboxPath = `${NOTIFY}inbox/web/InboxController.java`;
    const inbox = await api.get<{ items: unknown[] }>('/notify/inbox');
    await expectShape(inbox, inboxPath, 'InboxPageDto');
    await expectShape(first(inbox.items, 'сповіщення скриньки'), inboxPath, 'InboxItemDto');
    await expectShape(await api.get('/notify/inbox/unread-count'), inboxPath, 'UnreadDto');
  });
});

describe('контракт мок-API ↔ core: документи й ШІ', () => {
  it('каталог звітів, можливості ШІ й перемикачі цілей', async () => {
    const reportsPath = `${CORE}reports/internal/ReportDtos.java`;
    const catalog = await api.get<{ params: unknown[] }[]>('/admin/reports/catalog');
    const entry = first(catalog, 'звіти');
    await expectShape(entry, reportsPath, 'CatalogEntryDto');
    await expectShape(first(entry.params, 'параметри звіту'), reportsPath, 'ParamDto');
    const assistPath = `${CORE}assist/internal/AssistDtos.java`;
    const capabilities = await api.get<{ ai: unknown }>('/capabilities');
    await expectShape(capabilities, assistPath, 'CapabilitiesDto');
    await expectShape(capabilities.ai, assistPath, 'AiCapabilities');
    const purposes = await api.get<{ purposes: unknown[] }>('/admin/assist/purposes');
    await expectShape(purposes, assistPath, 'PurposesDto');
    await expectShape(first(purposes.purposes, 'цілі ШІ'), assistPath, 'PurposeDto');
  });
});

describe('контракт мок-API ↔ importer', () => {
  it('сторінка завдань, завдання з рядком звіту й витрати ШІ', async () => {
    const page = await api.get<Page<ImportJobDto>>('/import/jobs');
    await expectShape(page, `${IMPORTER}web/PageResponse.java`, 'PageResponse');
    const job = first(page.items, 'завдання');
    const dtoPath = `${IMPORTER}job/ImportJobDto.java`;
    await expectShape(job, dtoPath, 'ImportJobDto');
    const detail = await api.get<ImportJobDto>(`/import/jobs/${job.id}`);
    await expectShape(detail, dtoPath, 'ImportJobDto');
    const timetable = first(page.items.filter((j) => j.kind === 'TIMETABLE_XLSX'), 'імпорт розкладу');
    const full = await api.get<ImportJobDto>(`/import/jobs/${timetable.id}`);
    await expectShape(first(full.report, 'звіт'), `${IMPORTER}report/ReportRow.java`, 'ReportRow');
    await expectShape(full.summary, `${IMPORTER}report/ImportSummary.java`, 'ImportSummary');
    const usage = await api.get<{ today: unknown; model: unknown; purposes: unknown[] }>('/import/ai/usage');
    const aiPath = `${IMPORTER}ai/AiUsageController.java`;
    await expectShape(usage, aiPath, 'AiUsageDto');
    await expectShape(usage.today, aiPath, 'Today');
    await expectShape(usage.model, aiPath, 'Models');
    await expectShape(first(usage.purposes, 'витрати за цілями'), aiPath, 'PurposeUsage');
  });
});

describe('контракт мок-API ↔ core: хвиля 1 (куратор, рейтинг)', () => {
  it('/api/me студента: extensions.student і його підгрупи — StudentProfileContributor', async () => {
    const path = `${CORE}contingent/internal/StudentProfileContributor.java`;
    const student = STUDENT_ME.extensions?.student;
    await expectShape(student, path, 'StudentProfile');
    await expectShape(first(student?.subgroups, 'підгрупи студента'), path, 'StudentSubgroup');
  });

  it('«Моя група»: групи, огляд, матриця, пропуски студента, довідки й правила — CuratorDtos', async () => {
    const path = `${CORE}curator/internal/CuratorDtos.java`;
    const group = groupNamed('4КІ1');
    const semesterId = ACTIVE_SEMESTER.id;
    const groups = await api.get<{ curator: unknown }[]>('/me/curator/groups');
    await expectShape(first(groups, 'групи куратора'), path, 'CuratedGroupDto');
    await expectShape(first(groups, 'групи куратора').curator, path, 'CuratorRefDto');
    const overview = await api.get<{ group: unknown; semester: unknown; thresholds: unknown; hours: unknown; attention: { student: unknown }[] }>(
      `/me/curator/groups/${group.id}/overview`,
      { semesterId },
    );
    await expectShape(overview, path, 'OverviewDto');
    await expectShape(overview.group, path, 'GroupDto');
    await expectShape(overview.semester, path, 'SemesterDto');
    await expectShape(overview.thresholds, path, 'ThresholdsDto');
    await expectShape(overview.hours, path, 'HoursDto');
    const attendance = await api.get<{ columns: unknown[]; rows: { student: unknown }[] }>(`/me/curator/groups/${group.id}/attendance`, {
      semesterId,
      by: 'MONTH',
    });
    await expectShape(attendance, path, 'AttendanceDto');
    await expectShape(first(attendance.columns, 'стовпці'), path, 'AttendanceColumnDto');
    const row = first(attendance.rows, 'рядки матриці');
    await expectShape(row, path, 'AttendanceRowDto');
    await expectShape(row.student, path, 'StudentDto');
    const excuses = await api.get<{ items: unknown[] }>(`/me/curator/groups/${group.id}/excuses`, { semesterId });
    await expectShape(excuses, path, 'ExcusesDto');
    await expectShape(first(excuses.items, 'довідки'), path, 'ExcuseDto');
    const absences = await api.get<{ absences: unknown[] }>(`/me/curator/students/${(row.student as { id: string }).id}/absences`, { semesterId });
    await expectShape(absences, path, 'StudentAbsencesDto');
    const rules = await api.get<{ risk: unknown }>('/admin/curator/rules');
    await expectShape(rules, path, 'RulesDto');
    await expectShape(rules.risk, path, 'RiskDto');
  });

  it('рейтинг: формула й коефіцієнти — RatingDtos', async () => {
    const path = `${CORE}rating/internal/RatingDtos.java`;
    const scheme = await api.get<{ scheme: { admission: unknown; limits: unknown }; conversion: { twelve: unknown[] } }>('/admin/rating/scheme');
    await expectShape(scheme, path, 'SchemeDto');
    await expectShape(scheme.scheme, `${CORE}rating/RatingScheme.java`, 'RatingScheme');
    await expectShape(scheme.scheme.admission, `${CORE}rating/RatingScheme.java`, 'Admission');
    await expectShape(scheme.scheme.limits, `${CORE}rating/RatingScheme.java`, 'Limits');
    await expectShape(scheme.conversion, `${CORE}journal/RatingConversion.java`, 'RatingConversion');
    await expectShape(first(scheme.conversion.twelve, 'шкала 12 → 5'), `${CORE}journal/RatingConversion.java`, 'Band');
    const group = groupNamed('4КІ1');
    const coefficients = await api.get<{ semester: unknown; specialty: unknown; rows: { discipline: unknown }[] }>('/admin/rating/coefficients', {
      semesterId: ACTIVE_SEMESTER.id,
      specialtyId: group.specialty?.id,
      course: group.course,
    });
    await expectShape(coefficients, path, 'CoefficientsDto');
    await expectShape(coefficients.semester, path, 'SemesterView');
    await expectShape(coefficients.specialty, path, 'SpecialtyView');
    const row = first(coefficients.rows, 'коефіцієнти');
    await expectShape(row, path, 'CoefficientRow');
    await expectShape(row.discipline, `${CORE}catalog/DisciplineRef.java`, 'DisciplineRef');
  });
});
