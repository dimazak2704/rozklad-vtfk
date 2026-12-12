import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { groupNamed } from '@/mocks/fixtures/catalog';
import { reportCatalog } from '@/mocks/handlers/reports';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { api } from './client';
import { ApiError } from './errors';
import {
  cleanParams,
  generateReport,
  isJobFinished,
  paramsFromSearch,
  previewFormat,
  reportPaths,
  type ReportCatalogEntryDto,
  type ReportJobDto,
} from './reports';
import { fetchFile } from '@/lib/files';

vi.mock('@/auth/userManager', () => ({ getAccessToken: vi.fn(() => Promise.resolve('token-1')) }));

const GROUP = groupNamed('4КІ1');

async function failure(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('the request was expected to fail');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('report paths', () => {
  it('keeps the three families apart and encodes ids', () => {
    expect(reportPaths.catalog('admin')).toBe('/admin/reports/catalog');
    expect(reportPaths.create('me', 'group-roster')).toBe('/me/reports/group-roster');
    expect(reportPaths.file('student', 'a/b')).toBe('/student/me/documents/jobs/a%2Fb/file');
    expect(reportPaths.preview('admin', 'j1', 2)).toBe('/admin/reports/jobs/j1/preview.png?page=2');
  });
});

describe('helpers', () => {
  const entry: Pick<ReportCatalogEntryDto, 'params' | 'formats'> = {
    formats: ['xlsx', 'pdf'],
    params: [
      { name: 'groupId', type: 'GROUP', required: true, label: 'Група' },
      { name: 'date', type: 'DATE', required: false, label: 'Станом на' },
    ],
  };

  it('drops empty optional values before sending', () => {
    expect(cleanParams({ groupId: 'g1', date: '  ', note: '' })).toEqual({ groupId: 'g1' });
  });

  it('reads only the declared parameters from the address', () => {
    const search = new URLSearchParams('report=group-roster&groupId=g1&date=2026-11-20&evil=1');
    expect(paramsFromSearch(entry, search)).toEqual({ groupId: 'g1', date: '2026-11-20' });
  });

  it('previews in DOCX when possible, otherwise in the first format', () => {
    expect(previewFormat({ formats: ['xlsx', 'docx'] })).toBe('docx');
    expect(previewFormat(entry)).toBe('xlsx');
  });

  it('treats DONE and FAILED as finished', () => {
    expect(isJobFinished({ status: 'DONE' })).toBe(true);
    expect(isJobFinished({ status: 'FAILED' })).toBe(true);
    expect(isJobFinished({ status: 'RUNNING' })).toBe(false);
    expect(isJobFinished(undefined)).toBe(false);
  });
});

describe('generateReport', () => {
  it('returns the file with its name and job id for a small report (200)', async () => {
    const result = await generateReport('admin', 'group-roster', 'docx', { groupId: GROUP.id, date: '2026-11-20' });
    expect(result.type).toBe('file');
    if (result.type !== 'file') return;
    expect(result.file.name).toBe('Список групи 4КІ1.docx');
    expect(result.file.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(result.jobId).toMatch(/[0-9a-f-]{36}/);
  });

  it('sends the token, the format and only the filled parameters', async () => {
    let seen: { auth: string | null; format: string | null; body: unknown } | null = null;
    server.use(
      http.post(apiPath('/me/reports/:kind'), async ({ request }) => {
        seen = { auth: request.headers.get('Authorization'), format: new URL(request.url).searchParams.get('format'), body: await request.json() };
        return new HttpResponse('x', { headers: { 'Content-Type': 'application/pdf', 'X-Report-Job-Id': 'j9' } });
      }),
    );
    const result = await generateReport('me', 'group-roster', 'pdf', { groupId: 'g1', date: '' });
    expect(seen).toEqual({ auth: 'Bearer token-1', format: 'pdf', body: { groupId: 'g1' } });
    // сервер не дав назви — беремо вид звіту
    expect(result).toMatchObject({ type: 'file', jobId: 'j9', format: 'pdf' });
    if (result.type === 'file') expect(result.file.name).toBe('group-roster.pdf');
  });

  it('returns the background job for 202', async () => {
    reportCatalog.update((all) => ({ ...all, admin: all.admin.map((e) => ({ ...e, async: true })) }));
    const result = await generateReport('admin', 'group-roster', 'xlsx', { groupId: GROUP.id });
    expect(result.type).toBe('job');
    if (result.type !== 'job') return;
    expect(result.job).toMatchObject({ kind: 'group-roster', format: 'xlsx', status: 'PENDING', fileName: 'Список групи 4КІ1.xlsx' });
    expect(result.jobId).toBe(result.job.id);
  });

  it('raises the Ukrainian 503 when the PDF converter is down', async () => {
    server.use(
      http.post(apiPath('/admin/reports/:kind'), () =>
        problem({ status: 503, slug: 'service-unavailable', code: 'CONVERTER_UNAVAILABLE', detail: 'Конвертер PDF зараз недоступний. Завантажте DOCX або XLSX чи спробуйте пізніше.' }),
      ),
    );
    const error = await failure(generateReport('admin', 'group-roster', 'pdf', { groupId: GROUP.id }));
    expect(error.status).toBe(503);
    expect(error.code).toBe('CONVERTER_UNAVAILABLE');
    expect(error.message).toContain('Конвертер PDF');
  });

  it('turns parameter errors into field errors', async () => {
    const error = await failure(generateReport('admin', 'group-roster', 'docx', {}));
    expect(error.status).toBe(400);
    expect(error.fieldErrors()).toEqual({ groupId: 'Оберіть групу.' });
  });
});

describe('mock reports API (contract of 0b-4b)', () => {
  it('lists the roster, the teacher timesheet and the absence reports for admin and staff, nothing yet for students', async () => {
    const admin = await api.get<ReportCatalogEntryDto[]>(reportPaths.catalog('admin'));
    expect(admin.map((e) => [e.kind, e.formats, e.async])).toEqual([
      ['group-roster', ['docx', 'xlsx', 'pdf'], false],
      ['teacher-timesheet', ['xlsx', 'docx', 'pdf'], false],
      ['group-absences', ['xlsx', 'docx', 'pdf'], false],
      ['department-absences', ['xlsx', 'docx', 'pdf'], true],
    ]);
    expect((await api.get<ReportCatalogEntryDto[]>(reportPaths.catalog('me'))).map((e) => e.kind)).toEqual([
      'group-roster',
      'teacher-timesheet',
      'group-absences',
    ]);
    expect(await api.get<ReportCatalogEntryDto[]>(reportPaths.catalog('student'))).toEqual([]);
  });

  it('rejects an unknown kind, a bad format and a format the report does not have', async () => {
    expect((await failure(generateReport('admin', 'nope', 'docx', {}))).code).toBe('REPORT_KIND_NOT_FOUND');
    const bad = await failure(api.post(reportPaths.create('admin', 'group-roster'), { groupId: GROUP.id }, { query: { format: 'odt' } }));
    expect(bad.fieldErrors()).toHaveProperty('format');
    reportCatalog.update((all) => ({ ...all, admin: all.admin.map((e) => ({ ...e, formats: ['docx'] as const satisfies ReportCatalogEntryDto['formats'] })) }));
    expect((await failure(generateReport('admin', 'group-roster', 'pdf', { groupId: GROUP.id }))).code).toBe('REPORT_FORMAT_NOT_SUPPORTED');
  });

  it('validates the date and the group', async () => {
    const error = await failure(generateReport('admin', 'group-roster', 'docx', { groupId: 'missing' }));
    expect(error.fieldErrors()).toEqual({ groupId: 'Такої групи немає.' });
    const date = await failure(generateReport('admin', 'group-roster', 'docx', { groupId: GROUP.id, date: '20.11.2026' }));
    expect(date.fieldErrors()).toEqual({ date: 'Дата має бути у форматі РРРР-ММ-ДД.' });
  });

  it('runs a background job to DONE and then serves its file', async () => {
    reportCatalog.update((all) => ({ ...all, admin: all.admin.map((e) => ({ ...e, async: true })) }));
    const result = await generateReport('admin', 'group-roster', 'docx', { groupId: GROUP.id });
    if (result.type !== 'job') throw new Error('expected a job');
    const notReady = await failure(fetchFile(reportPaths.file('admin', result.jobId)));
    expect(notReady.status).toBe(409);
    expect((await api.get<ReportJobDto>(reportPaths.job('admin', result.jobId))).status).toBe('RUNNING');
    expect((await api.get<ReportJobDto>(reportPaths.job('admin', result.jobId))).status).toBe('DONE');
    const file = await fetchFile(reportPaths.file('admin', result.jobId));
    expect(file.fileName).toBe('Список групи 4КІ1.docx');
  });

  it('hides a job from another family (404, not 403)', async () => {
    const result = await generateReport('admin', 'group-roster', 'docx', { groupId: GROUP.id });
    const error = await failure(api.get(reportPaths.job('me', result.jobId)));
    expect(error.status).toBe(404);
    expect(error.code).toBe('REPORT_JOB_NOT_FOUND');
  });

  it('renders a preview page with the page count and refuses a page out of range', async () => {
    const result = await generateReport('admin', 'group-roster', 'docx', { groupId: GROUP.id });
    const page = await fetchFile(reportPaths.preview('admin', result.jobId, 1));
    expect(Number(page.headers.get('X-Page-Count'))).toBeGreaterThanOrEqual(1);
    const svg = await page.blob.text();
    expect(svg).toContain('СПИСОК СТУДЕНТІВ ГРУПИ 4КІ1');
    const error = await failure(fetchFile(reportPaths.preview('admin', result.jobId, 99)));
    expect(error.status).toBe(422);
    expect(error.code).toBe('PAGE_OUT_OF_RANGE');
  });

  it('switches the PDF converter off with ?mockConverter=down: PDF and preview 503, DOCX still works', async () => {
    const docx = await generateReport('admin', 'group-roster', 'docx', { groupId: GROUP.id });
    vi.stubGlobal('location', new URL('http://localhost/admin/documents?mockConverter=down'));
    expect(docx.type).toBe('file');
    expect((await failure(generateReport('admin', 'group-roster', 'pdf', { groupId: GROUP.id }))).code).toBe('CONVERTER_UNAVAILABLE');
    expect((await failure(fetchFile(reportPaths.preview('admin', docx.jobId, 1)))).status).toBe(503);
    expect((await generateReport('admin', 'group-roster', 'xlsx', { groupId: GROUP.id })).type).toBe('file');
  });
});
