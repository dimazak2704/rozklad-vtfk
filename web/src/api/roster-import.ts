/**
 * Імпорт списку групи з будь-якої таблиці (диплом S-10, ROADMAP 1-6a/1-6b). Файл (xlsx, xls, csv) або вставлені з
 * Таблиць рядки розбирає core: правила шукають заголовки, а коли їх не вистачає — ШІ бачить лише форму клітинок
 * (`[S1]`, `DIGITS(6)`), ніколи імена. Відповідь — як core зрозумів стовпці («Ми зрозуміли так») і перевірка без
 * запису (`StudentBulkService` dryRun) окремо для кожної знайденої групи. Людина виправляє ролі стовпців, сервер
 * перевіряє ще раз із тим самим файлом (`suggestionId`), і лише тоді зберігає.
 *
 * Контракт (лінія 1-6b описує його для 1-6a; `docs/diploma/handoff/1-6b.md`):
 * - `POST /api/admin/students/import/preview` (multipart): `file` або `text`, `enrolledOn`, `groupId?`,
 *   `orderRef?` → `RosterImportPreviewDto` (`dryRun: true`). 413 `ROSTER_FILE_TOO_LARGE`, 422
 *   `ROSTER_FORMAT_UNSUPPORTED` (ODS та інше), 422 `ROSTER_EMPTY`, 400 з `errors[]` за полями.
 * - `POST /api/admin/students/import/apply?dryRun=true|false` (`RosterImportApplyRequest`) → той самий DTO.
 *   Перевірка з `dryRun=true` збільшує `version`; справжній запис вимагає останню `version` (409
 *   `ROSTER_IMPORT_CHANGED`) і помилок немає (422 `ROSTER_IMPORT_INVALID`); 404 `ROSTER_IMPORT_EXPIRED` — сервер уже
 *   забув файл (або його вже збережено). 422 `ROSTER_MAPPING_INVALID` з `errors[]` — ролі стовпців суперечать.
 * - `GET /api/admin/students/import/template.xlsx` — порожній шаблон зі стовпцями, які розпізнаються напевно.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { downloadFile } from '@/lib/files';
import { api, API_BASE } from './client';
import { qk } from './queryKeys';
import type { BulkStudentsResultDto, GroupRef, IsoDate, Nullable, Uuid } from './types';

// ───────────────────────── Типи ─────────────────────────

/**
 * Що означає стовпець. Ті самі значення, що в `StudentListLayoutSpec` importer, плюс `GROUP` (код групи в рядку:
 * один файл — кілька груп; знаходять правила core, ШІ його не питають).
 */
export type RosterColumnRole =
  | 'FULL_NAME'
  | 'LAST_NAME'
  | 'FIRST_NAME'
  | 'MIDDLE_NAME'
  | 'RECORD_BOOK'
  | 'EMAIL'
  | 'PHONE'
  | 'SUBGROUP'
  | 'BIRTH_DATE'
  | 'FUNDING'
  | 'GROUP'
  | 'NOTE'
  | 'ROW_NUMBER'
  | 'IGNORE';

/** Хто зрозумів структуру: правила core, справжній ШІ чи демо-ШІ стенду (відповіді-зразки без ключа). */
export type RosterMappingSource = 'RULES' | 'AI' | 'DEMO';

/** Порядок частин ПІБ у стовпці `FULL_NAME`. */
export type RosterNameOrder = 'LAST_FIRST_MIDDLE' | 'FIRST_MIDDLE_LAST' | 'FIRST_LAST' | 'UNKNOWN';

/** Стовпець таблиці, як його зрозумів сервер. `samples` — до трьох перших непорожніх значень з файлу. */
export interface RosterColumnDto {
  /** Номер стовпця з 0 (A = 0). */
  index: number;
  /** Текст заголовка; `null` — заголовка немає. */
  header: Nullable<string>;
  samples: string[];
  role: RosterColumnRole;
  /** 0…1: наскільки сервер певен у ролі. */
  confidence: number;
}

/** Де в таблиці студенти й що означає кожен стовпець. Номери рядків — як у таблиці, з 1. */
export interface RosterMappingDto {
  /** Аркуш зі студентами; `null` — CSV або вставлений текст. */
  sheet: Nullable<string>;
  /** Усі аркуші файлу (порожньо для CSV і тексту). */
  sheets: string[];
  headerRow: Nullable<number>;
  firstDataRow: number;
  lastDataRow: Nullable<number>;
  nameOrder: RosterNameOrder;
  columns: RosterColumnDto[];
}

/**
 * Перевірка однієї групи. `result.rows[].line` — номер рядка у файлі (з 1), щоб людина знайшла його в таблиці.
 * `groupCode` — з файлу (стовпець `GROUP`) або вибрана група. `group` null — такої групи в
 * довіднику немає; тоді `result` null, а `problem` пояснює українською.
 */
export interface RosterGroupBulkDto {
  groupCode: string;
  group: Nullable<GroupRef>;
  /** Скільки рядків файлу належить цій групі. */
  rows: number;
  result: Nullable<BulkStudentsResultDto>;
  problem: Nullable<string>;
}

export interface RosterImportPreviewDto {
  /** Сервер тримає розібраний файл під цим id (годину); далі — лише `apply`. */
  suggestionId: Uuid;
  /** Версія перевірки: кожна `apply?dryRun=true` її збільшує, запис вимагає останню. */
  version: number;
  dryRun: boolean;
  mapping: RosterMappingDto;
  mappingSource: RosterMappingSource;
  /** 0…1: загальна певність структури. */
  confidence: number;
  /** Обовʼязкових ролей не знайдено (напр. `FULL_NAME`): сторінка просить позначити стовпці. */
  missingRoles: RosterColumnRole[];
  /** Українські попередження: «Рядки 31–33 порожні — пропущено». */
  warnings: string[];
  bulk: RosterGroupBulkDto[];
  /** Усі групи знайдено, ролей вистачає й рядків з помилками немає. */
  canApply: boolean;
}

/** Поля форми перевірки файлу чи тексту. */
export interface RosterPreviewInput {
  file?: File | null;
  text?: string | null;
  enrolledOn: IsoDate;
  groupId?: Nullable<Uuid>;
  orderRef?: Nullable<string>;
}

export interface RosterColumnOverride {
  index: number;
  role: RosterColumnRole;
}

export interface RosterImportApplyRequest {
  suggestionId: Uuid;
  version: number;
  /** Лише ролі, змінені людиною; решта — як у пропозиції сервера. */
  overrides: RosterColumnOverride[];
  /** Група для рядків без стовпця `GROUP`. */
  groupId?: Nullable<Uuid>;
  enrolledOn: IsoDate;
  orderRef?: Nullable<string>;
}

// ───────────────────────── Ключі й межі ─────────────────────────

/** Мутації без кешу; ключі — для узгодженості з іншими областями (`api/<area>.ts`). */
export const rosterImportKeys = {
  all: ['roster-import'] as const,
};

/** Як у core (`spring.servlet.multipart`, 0a-4): файл до 20 МБ. */
export const ROSTER_FILE_MAX_BYTES = 20 * 1024 * 1024;
/** Формати, які читає core (DEC-38: ODS POI не читає — просимо зберегти як xlsx). */
export const ROSTER_EXTENSIONS = ['xlsx', 'xls', 'csv'] as const;
export const ROSTER_ACCEPT = '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv';
export const ROSTER_TEMPLATE_PATH = '/admin/students/import/template.xlsx';
export const ROSTER_TEMPLATE_NAME = 'Шаблон списку групи.xlsx';

/** Чому файл не підійде, ще до відправлення; `null` — підійде. */
export function rosterFileProblem(file: Pick<File, 'name' | 'size'>): string | null {
  const ext = file.name.includes('.') ? (file.name.split('.').pop() ?? '').toLowerCase() : '';
  if (ext === 'ods') return 'Файли ODS не читаються. Збережіть таблицю як .xlsx («Файл → Зберегти як») і завантажте знову.';
  if (!(ROSTER_EXTENSIONS as readonly string[]).includes(ext)) return `«${file.name}» — не таблиця. Підходять файли .xlsx, .xls або .csv.`;
  if (file.size === 0) return `Файл «${file.name}» порожній.`;
  if (file.size > ROSTER_FILE_MAX_BYTES) return `Файл «${file.name}» більший за 20 МБ. Залиште в ньому лише список групи.`;
  return null;
}

// ───────────────────────── Запити ─────────────────────────

export function previewForm(input: RosterPreviewInput): FormData {
  const form = new FormData();
  if (input.file) form.append('file', input.file, input.file.name);
  else form.append('text', input.text ?? '');
  form.append('enrolledOn', input.enrolledOn);
  if (input.groupId) form.append('groupId', input.groupId);
  if (input.orderRef) form.append('orderRef', input.orderRef);
  return form;
}

/** Розібрати файл чи вставлений текст і перевірити без запису. */
export function useRosterPreview() {
  return useMutation({
    mutationFn: (input: RosterPreviewInput) => api.upload<RosterImportPreviewDto>('/admin/students/import/preview', previewForm(input)),
  });
}

/** Перевірити ще раз зі зміненими ролями (`dryRun`) або зберегти. */
export function useRosterApply() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ dryRun, body }: { dryRun: boolean; body: RosterImportApplyRequest }) =>
      api.post<RosterImportPreviewDto>('/admin/students/import/apply', body, { query: { dryRun } }),
    onSuccess: (result) => {
      if (result.dryRun) return;
      void queryClient.invalidateQueries({ queryKey: qk.contingent.all });
      // склад групи — рядки журналів
      void queryClient.invalidateQueries({ queryKey: qk.gradebook.all });
    },
  });
}

/** Порожній шаблон .xlsx (на телефоні — через «Поділитися»). */
export function downloadRosterTemplate() {
  return downloadFile(`${API_BASE}${ROSTER_TEMPLATE_PATH}`, ROSTER_TEMPLATE_NAME);
}
