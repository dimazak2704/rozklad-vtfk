/**
 * Мок модуля документів ядра (`reports`, контракт — handoff 0b-4b): каталог, формування (200 файл з
 * `X-Report-Job-Id` або 202 задача), задача, файл і перегляд сторінки. Три родини шляхів, як на сервері.
 *
 * Файли тут не справжні DOCX/XLSX/PDF — лише байти з правильним типом і назвою. Сторінка перегляду — SVG
 * аркуша A4 зі списком групи з мок-контингенту (браузер показує його в `<img>` так само, як PNG).
 * Конвертер PDF «вимкнено» прапорцем `?mockConverter=down` (у запиті або в адресі сторінки): PDF і перегляд
 * тоді відповідають 503 `CONVERTER_UNAVAILABLE`, а DOCX і XLSX працюють, як на стенді без notification.
 */
import { http, HttpResponse } from 'msw';
import type { FieldErrorDto, GroupDto, Uuid } from '@/api/types';
import type { ReportCatalogEntryDto, ReportFamily, ReportFormat, ReportJobDto } from '@/api/reports';
import { DEPARTMENT_ABSENCES_REPORT, GROUP_ABSENCES_REPORT } from '@/api/absence-report-catalog';
import { TIMESHEET_REPORT } from '@/api/timesheet-report';
import { formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import { emitServerEvent } from '../events';
import { GROUPS } from '../fixtures/catalog';
import { apiPath, badRequest, problem } from '../kit';
import { createMockStore } from '../store';
import { groupMembers } from './contingent';

const PREFIX: Record<ReportFamily, string> = {
  admin: '/admin/reports',
  me: '/me/reports',
  student: '/student/me/documents',
};

const MEDIA: Record<ReportFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

const GROUP_ROSTER: ReportCatalogEntryDto = {
  kind: 'group-roster',
  title: 'Список групи',
  description: 'Студенти групи на обрану дату з підгрупами, куратором і підписами.',
  scope: 'GROUP',
  formats: ['docx', 'xlsx', 'pdf'],
  params: [
    { name: 'groupId', type: 'GROUP', required: true, label: 'Група' },
    { name: 'date', type: 'DATE', required: false, label: 'Станом на' },
  ],
  async: false,
};

/** Каталог кожної родини (як на сервері: студентам у хвилі 0b звітів ще немає). Тести можуть його змінити. */
export const reportCatalog = createMockStore<Record<ReportFamily, ReportCatalogEntryDto[]>>(() => ({
  admin: [GROUP_ROSTER, TIMESHEET_REPORT, GROUP_ABSENCES_REPORT, DEPARTMENT_ABSENCES_REPORT],
  me: [GROUP_ROSTER, TIMESHEET_REPORT, GROUP_ABSENCES_REPORT],
  student: [],
}));

interface MockJob {
  family: ReportFamily;
  dto: ReportJobDto;
  params: Record<string, string>;
  /** Для фонових задач: скільки ще читань задачі вона буде «у роботі». */
  pendingReads: number;
}

const jobs = createMockStore<Map<Uuid, MockJob>>(() => new Map());
const ROWS_PER_PAGE = 28;

function controlFlag(request: Request, name: string): string | null {
  const fromRequest = new URL(request.url).searchParams.get(name);
  if (fromRequest !== null) return fromRequest;
  return typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(name);
}

function converterDown(request: Request): boolean {
  return controlFlag(request, 'mockConverter') === 'down';
}

function converterUnavailable(): Response {
  return problem({
    status: 503,
    slug: 'service-unavailable',
    title: 'Конвертер PDF недоступний',
    detail: 'Конвертер PDF зараз недоступний. Завантажте DOCX або XLSX чи спробуйте пізніше.',
    code: 'CONVERTER_UNAVAILABLE',
  });
}

function jobNotFound(): Response {
  return problem({
    status: 404,
    detail: 'Документ не знайдено: його не існує або минув термін зберігання (7 днів).',
    code: 'REPORT_JOB_NOT_FOUND',
  });
}

/** ПІБ студентів групи на дату, за абеткою (як `groupMembers`). */
function rosterOf(group: GroupDto, date: string): string[] {
  return groupMembers(group.id, date, date).map(({ student }) =>
    [student.lastName, student.firstName, student.middleName].filter(Boolean).join(' '),
  );
}

function pageCountOf(job: MockJob): number {
  const group = GROUPS.find((g) => g.id === job.params.groupId);
  const rows = group ? rosterOf(group, job.params.date ?? todayInKyiv()).length : 0;
  return Math.max(1, Math.ceil(rows / ROWS_PER_PAGE));
}

function fileName(entry: ReportCatalogEntryDto, params: Record<string, string>, format: ReportFormat): string {
  const group = GROUPS.find((g) => g.id === params.groupId);
  return `${entry.title}${group ? ` ${group.code}` : ''}.${format}`;
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);
}

/** Аркуш A4 (210 × 297 мм, 4 px на мм) зі списком: так виглядає сторінка, яку дає конвертер. */
function rosterPageSvg(job: MockJob, page: number, pageCount: number): string {
  const group = GROUPS.find((g) => g.id === job.params.groupId);
  const date = job.params.date ?? todayInKyiv();
  const rows = group ? rosterOf(group, date) : [];
  const slice = rows.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE);
  const font = `font-family="'Times New Roman', 'Liberation Serif', serif"`;
  const lines: string[] = [];
  let y = 120;
  if (page === 1) {
    lines.push(`<text x="420" y="${y}" text-anchor="middle" font-size="22" font-weight="700" ${font}>СПИСОК СТУДЕНТІВ ГРУПИ ${escapeXml(group?.code ?? '')}</text>`);
    y += 30;
    lines.push(`<text x="420" y="${y}" text-anchor="middle" font-size="18" ${font}>станом на ${formatNumericDate(date)}</text>`);
    y += 40;
  }
  lines.push(`<line x1="80" y1="${y}" x2="760" y2="${y}" stroke="#000" stroke-width="1"/>`);
  lines.push(`<text x="96" y="${y + 22}" font-size="16" font-weight="700" ${font}>№</text>`);
  lines.push(`<text x="150" y="${y + 22}" font-size="16" font-weight="700" ${font}>Прізвище, імʼя, по батькові</text>`);
  y += 32;
  lines.push(`<line x1="80" y1="${y}" x2="760" y2="${y}" stroke="#000" stroke-width="1"/>`);
  slice.forEach((row, index) => {
    const n = (page - 1) * ROWS_PER_PAGE + index + 1;
    lines.push(`<text x="96" y="${y + 22}" font-size="16" ${font}>${n}</text>`);
    lines.push(`<text x="150" y="${y + 22}" font-size="16" ${font}>${escapeXml(row)}</text>`);
    y += 30;
    lines.push(`<line x1="80" y1="${y}" x2="760" y2="${y}" stroke="#000" stroke-width="0.5"/>`);
  });
  if (page === pageCount) {
    y += 50;
    const curator = group?.curator?.displayName ?? '';
    lines.push(`<text x="80" y="${y}" font-size="16" ${font}>Куратор групи</text>`);
    lines.push(`<text x="760" y="${y}" text-anchor="end" font-size="16" ${font}>${escapeXml(curator)}</text>`);
  }
  lines.push(`<text x="420" y="1150" text-anchor="middle" font-size="13" fill="#555" ${font}>${page}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="1188" viewBox="0 0 840 1188"><rect width="840" height="1188" fill="#fff"/>${lines.join('')}</svg>`;
}

function validate(entry: ReportCatalogEntryDto, params: Record<string, string>): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  for (const param of entry.params) {
    const value = params[param.name];
    if (param.required && !value) {
      errors.push({ field: param.name, message: param.type === 'GROUP' ? 'Оберіть групу.' : `Заповніть поле «${param.label}».` });
    } else if (value && param.type === 'DATE' && !isIsoDate(value)) {
      errors.push({ field: param.name, message: 'Дата має бути у форматі РРРР-ММ-ДД.' });
    } else if (value && param.type === 'GROUP' && !GROUPS.some((g) => g.id === value)) {
      errors.push({ field: param.name, message: 'Такої групи немає.' });
    }
  }
  return errors;
}

function fileResponse(job: MockJob): Response {
  const { dto } = job;
  return new HttpResponse(`mock ${dto.format} ${dto.kind} ${JSON.stringify(job.params)}`, {
    headers: {
      'Content-Type': MEDIA[dto.format],
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(dto.fileName ?? `${dto.kind}.${dto.format}`)}`,
      'Cache-Control': 'no-store',
      'X-Report-Job-Id': dto.id,
    },
  });
}

function findJob(family: ReportFamily, id: string): MockJob | undefined {
  const job = jobs.get().get(id);
  return job && job.family === family ? job : undefined;
}

export const handlers = [
  ...(['admin', 'me', 'student'] as const).flatMap((family) => {
    const base = PREFIX[family];
    return [
      http.get(apiPath(`${base}/catalog`), () => HttpResponse.json(reportCatalog.get()[family])),

      http.post(apiPath(`${base}/:kind`), async ({ request, params }) => {
        const entry = reportCatalog.get()[family].find((e) => e.kind === params.kind);
        if (!entry) {
          return problem({ status: 404, detail: `Звіту «${String(params.kind)}» немає в каталозі.`, code: 'REPORT_KIND_NOT_FOUND' });
        }
        const format = new URL(request.url).searchParams.get('format') as ReportFormat | null;
        if (!format || !(['docx', 'xlsx', 'pdf'] as const).includes(format)) {
          return badRequest('Перевірте введені дані.', [{ field: 'format', message: 'Оберіть формат: docx, xlsx або pdf.' }]);
        }
        if (!entry.formats.includes(format)) {
          return problem({ status: 400, detail: `«${entry.title}» можна отримати лише у форматах: ${entry.formats.join(', ')}.`, code: 'REPORT_FORMAT_NOT_SUPPORTED' });
        }
        const text = await request.text();
        const body = (text ? JSON.parse(text) : {}) as Record<string, string>;
        const errors = validate(entry, body);
        if (errors.length) return badRequest('Перевірте параметри звіту.', errors);
        if (format === 'pdf' && converterDown(request)) return converterUnavailable();

        const now = new Date().toISOString();
        const id = crypto.randomUUID();
        const job: MockJob = {
          family,
          params: body,
          pendingReads: entry.async ? 1 : 0,
          dto: {
            id,
            kind: entry.kind,
            title: entry.title,
            format,
            status: entry.async ? 'PENDING' : 'DONE',
            fileName: fileName(entry, body, format),
            sizeBytes: 18_432,
            pageCount: null,
            dataRevision: '1',
            createdAt: now,
            finishedAt: entry.async ? null : now,
            expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
            error: null,
          },
        };
        jobs.update((all) => new Map(all).set(id, job));
        if (entry.async) {
          return HttpResponse.json(job.dto, { status: 202, headers: { Location: `${base}/jobs/${id}` } });
        }
        return fileResponse(job);
      }),

      http.get(apiPath(`${base}/jobs/:id`), ({ params }) => {
        const job = findJob(family, String(params.id));
        if (!job) return jobNotFound();
        if (job.dto.status !== 'DONE' && job.dto.status !== 'FAILED') {
          if (job.pendingReads > 0) {
            job.pendingReads -= 1;
            job.dto = { ...job.dto, status: 'RUNNING' };
          } else {
            job.dto = { ...job.dto, status: 'DONE', finishedAt: new Date().toISOString() };
            emitServerEvent('documents.ready', { jobId: job.dto.id });
          }
        }
        return HttpResponse.json(job.dto);
      }),

      http.get(apiPath(`${base}/jobs/:id/file`), ({ params }) => {
        const job = findJob(family, String(params.id));
        if (!job) return jobNotFound();
        if (job.dto.status !== 'DONE') {
          return problem({ status: 409, detail: 'Документ ще формується. Зачекайте на сповіщення «Документ готовий».', code: 'REPORT_NOT_READY' });
        }
        return fileResponse(job);
      }),

      http.get(apiPath(`${base}/jobs/:id/preview.png`), ({ request, params }) => {
        const job = findJob(family, String(params.id));
        if (!job) return jobNotFound();
        if (converterDown(request)) return converterUnavailable();
        const pageCount = pageCountOf(job);
        const page = Number(new URL(request.url).searchParams.get('page') ?? '1');
        if (!Number.isInteger(page) || page < 1 || page > pageCount) {
          return problem({ status: 422, slug: 'business-rule', detail: `У документі ${pageCount} стор.`, code: 'PAGE_OUT_OF_RANGE', extensions: { pageCount } });
        }
        job.dto = { ...job.dto, pageCount };
        return new HttpResponse(rosterPageSvg(job, page, pageCount), {
          headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store', 'X-Page-Count': String(pageCount) },
        });
      }),
    ];
  }),
];

/** Задачі мок-сервера (для тестів). */
export function mockReportJobs(): ReportJobDto[] {
  return [...jobs.get().values()].map((job) => job.dto);
}
