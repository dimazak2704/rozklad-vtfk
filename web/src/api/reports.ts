/**
 * Документи (модуль ядра `reports`, ROADMAP F-05): каталог звітів, формування файлу, задача у фоні,
 * перегляд сторінки PNG і завантаження. Ті самі пʼять ендпоінтів у трьох родинах:
 * `/api/admin/reports` (ADMIN), `/api/me/reports` (TEACHER, ADMIN), `/api/student/me/documents` (STUDENT).
 *
 * Файли захищені токеном, тож вони ходять через `lib/files.ts` (Blob), а не через `<a href>`.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchFile } from '@/lib/files';
import { api } from './client';
import { useServerEvent } from './live';
import type { Uuid } from './types';

export type ReportFamily = 'admin' | 'me' | 'student';

const BASE: Record<ReportFamily, string> = {
  admin: '/admin/reports',
  me: '/me/reports',
  student: '/student/me/documents',
};

export type ReportFormat = 'docx' | 'xlsx' | 'pdf';
export type ReportScope = 'COLLEGE' | 'GROUP' | 'TEACHER' | 'STUDENT';
/** Тип параметра: як сервер розбирає значення і який вибір показує форма. */
export type ReportParamType = 'GROUP' | 'TEACHER' | 'STUDENT' | 'SEMESTER' | 'DATE' | 'MONTH' | 'TEXT';
export type ReportJobStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';

export interface ReportParamDto {
  name: string;
  type: ReportParamType;
  required: boolean;
  label: string;
}

/** `GET …/catalog`: один вид звіту. `async` — формується у фоні (202 + задача). */
export interface ReportCatalogEntryDto {
  kind: string;
  title: string;
  description: string;
  scope: ReportScope;
  formats: ReportFormat[];
  params: ReportParamDto[];
  async: boolean;
}

export interface ReportJobErrorDto {
  code: string;
  message: string;
}

/** `GET …/jobs/{id}`. `fileName`, `sizeBytes` — для DONE; `error` — для FAILED. */
export interface ReportJobDto {
  id: Uuid;
  kind: string;
  title: string;
  format: ReportFormat;
  status: ReportJobStatus;
  fileName: string | null;
  sizeBytes: number | null;
  pageCount: number | null;
  dataRevision: string | null;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string;
  error: ReportJobErrorDto | null;
}

/** Значення параметрів звіту: назва параметра → рядок (UUID, ISO-дата, місяць, текст). */
export type ReportParamValues = Record<string, string>;

export const FORMAT_LABEL: Readonly<Record<ReportFormat, string>> = { docx: 'DOCX', xlsx: 'XLSX', pdf: 'PDF' };

/** Що це за файл людською мовою (підказка кнопки завантаження). */
export const FORMAT_HINT: Readonly<Record<ReportFormat, string>> = {
  docx: 'Документ Word',
  xlsx: 'Таблиця Excel',
  pdf: 'PDF для друку',
};

export const reportKeys = {
  all: ['reports'] as const,
  catalog: (family: ReportFamily) => ['reports', family, 'catalog'] as const,
  job: (family: ReportFamily, id: Uuid) => ['reports', family, 'job', id] as const,
};

export const reportPaths = {
  catalog: (family: ReportFamily) => `${BASE[family]}/catalog`,
  create: (family: ReportFamily, kind: string) => `${BASE[family]}/${encodeURIComponent(kind)}`,
  job: (family: ReportFamily, id: Uuid) => `${BASE[family]}/jobs/${encodeURIComponent(id)}`,
  file: (family: ReportFamily, id: Uuid) => `${BASE[family]}/jobs/${encodeURIComponent(id)}/file`,
  preview: (family: ReportFamily, id: Uuid, page: number) => `${BASE[family]}/jobs/${encodeURIComponent(id)}/preview.png?page=${page}`,
};

/** Заголовки відповіді ядра (`ReportEndpoints`). */
export const JOB_ID_HEADER = 'X-Report-Job-Id';
export const PAGE_COUNT_HEADER = 'X-Page-Count';

export function useReportCatalog(family: ReportFamily) {
  return useQuery({
    queryKey: reportKeys.catalog(family),
    queryFn: ({ signal }) => api.get<ReportCatalogEntryDto[]>(reportPaths.catalog(family), undefined, { signal }),
    staleTime: 10 * 60_000,
  });
}

/** Поки задача не завершилась, опитуємо раз на 2 с (подія `documents.ready` приходить раніше, якщо SSE живий). */
const POLL_MS = 2_000;

export function isJobFinished(job: Pick<ReportJobDto, 'status'> | undefined): boolean {
  return job?.status === 'DONE' || job?.status === 'FAILED';
}

/** Стан задачі звіту (`GET …/jobs/{id}`). */
export function fetchReportJob(family: ReportFamily, id: Uuid, signal?: AbortSignal): Promise<ReportJobDto> {
  return api.get<ReportJobDto>(reportPaths.job(family, id), undefined, { signal });
}

/** Задача фонового звіту: опитування до DONE/FAILED і миттєве оновлення за `documents.ready`. */
export function useReportJob(family: ReportFamily, id: Uuid | null) {
  const queryClient = useQueryClient();
  useServerEvent('documents.ready', ({ jobId }) => {
    if (jobId === id) void queryClient.invalidateQueries({ queryKey: reportKeys.job(family, jobId) });
  });
  return useQuery({
    queryKey: reportKeys.job(family, id ?? ''),
    queryFn: ({ signal }) => fetchReportJob(family, id ?? '', signal),
    enabled: id !== null,
    refetchInterval: (query) => (isJobFinished(query.state.data) ? false : POLL_MS),
    staleTime: 0,
  });
}

/** Сформований звіт: малий — одразу файл (200), великий — задача у фоні (202). */
export type GeneratedReport =
  | { type: 'file'; jobId: Uuid; format: ReportFormat; file: File }
  | { type: 'job'; jobId: Uuid; format: ReportFormat; job: ReportJobDto };

/** Порожні значення (необовʼязковий параметр без вибору) серверу не шлемо: він підставить свої. */
export function cleanParams(values: ReportParamValues): ReportParamValues {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim() !== ''));
}

/** `POST …/{kind}?format=` з параметрами в тілі. */
export async function generateReport(
  family: ReportFamily,
  kind: string,
  format: ReportFormat,
  values: ReportParamValues,
  signal?: AbortSignal,
): Promise<GeneratedReport> {
  const response = await fetchFile(reportPaths.create(family, kind), {
    method: 'POST',
    query: { format },
    body: cleanParams(values),
    signal,
  });
  if (response.status === 202) {
    const job = JSON.parse(await response.blob.text()) as ReportJobDto;
    return { type: 'job', jobId: job.id, format, job };
  }
  const jobId = response.headers.get(JOB_ID_HEADER) ?? '';
  const name = response.fileName || `${kind}.${format}`;
  return { type: 'file', jobId, format, file: new File([response.blob], name, { type: response.blob.type }) };
}

export interface GenerateReportInput {
  kind: string;
  format: ReportFormat;
  values: ReportParamValues;
}

export function useGenerateReport(family: ReportFamily) {
  return useMutation({
    mutationFn: ({ kind, format, values }: GenerateReportInput) => generateReport(family, kind, format, values),
  });
}

/** Формат для попереднього перегляду: DOCX (найшвидший), інакше перший доступний. */
export function previewFormat(entry: Pick<ReportCatalogEntryDto, 'formats'>): ReportFormat {
  return entry.formats.includes('docx') ? 'docx' : (entry.formats[0] ?? 'docx');
}

/** Значення параметрів зі сторінки (`?groupId=…&date=…`) — лише ті, що є в описі звіту. */
export function paramsFromSearch(entry: Pick<ReportCatalogEntryDto, 'params'>, search: URLSearchParams): ReportParamValues {
  const values: ReportParamValues = {};
  for (const param of entry.params) {
    const value = search.get(param.name);
    if (value) values[param.name] = value;
  }
  return values;
}
