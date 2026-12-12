import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setMockAiProvider } from './assist';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import { previewForm, type RosterImportApplyRequest, type RosterImportPreviewDto } from '@/api/roster-import';
import type { GroupStudentDto } from '@/api/types';
import { groupNamed } from '../fixtures';
import { DEMO_SHEET, detectLayout, hasMockSuggestion, headerRole, shapeRole } from './roster-import';
import { setMockStandTime } from './meta';

const group = groupNamed('4КІ1');
const ENROLLED = '2026-11-19';

async function failure(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('Запит мав завершитися помилкою');
}

const xlsx = (name = 'список.xlsx', size = 64) => new File([new Uint8Array(size)], name);
const previewFile = (file = xlsx(), groupId: string | null = group.id) =>
  api.upload<RosterImportPreviewDto>('/admin/students/import/preview', previewForm({ file, enrolledOn: ENROLLED, groupId }));
const applyRoster = (body: RosterImportApplyRequest, dryRun: boolean) =>
  api.post<RosterImportPreviewDto>('/admin/students/import/apply', body, { query: { dryRun } });
const roster = () => api.get<GroupStudentDto[]>(`/admin/groups/${group.id}/students`);

/**
 * jsdom підміняє File і FormData своїми, а fetch з Node не вміє їх серіалізувати (тіло не збігається з
 * Content-Length). Повертаємо рідні: File — з node:buffer, FormData — конструктор екземпляра, який дає сам fetch.
 */
async function useNativeMultipart() {
  const nodeBuffer = 'node:buffer';
  const { File: NodeFile } = (await import(/* @vite-ignore */ nodeBuffer)) as { File: typeof File };
  const native = await new Request('http://localhost/', { method: 'POST', body: new URLSearchParams('a=1') }).formData();
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', native.constructor);
}

beforeEach(async () => {
  setMockStandTime('2026-11-19T08:00:00Z');
  await useNativeMultipart();
});

describe('правила розпізнавання', () => {
  it('заголовки за синонімами; «підгрупа» не плутається з «групою»', () => {
    expect(headerRole('ПІБ студента')).toBe('FULL_NAME');
    expect(headerRole('Прізвище')).toBe('LAST_NAME');
    expect(headerRole('Імʼя')).toBe('FIRST_NAME');
    expect(headerRole('П/г')).toBe('SUBGROUP');
    expect(headerRole('Підгрупа')).toBe('SUBGROUP');
    expect(headerRole('Група')).toBe('GROUP');
    expect(headerRole('Здобувач освіти')).toBeNull();
  });

  it('форма значень: імена, пошта, номери', () => {
    expect(shapeRole(['Ткачук Анна Петрівна', 'Лисенко Олег Іванович'])).toBe('FULL_NAME');
    expect(shapeRole(['a@b.ua', 'c@d.ua'])).toBe('EMAIL');
    expect(shapeRole(['1', '2', '1'])).toBe('SUBGROUP');
    expect(shapeRole(['', ' '])).toBe('IGNORE');
  });

  it('брудний аркуш: заголовок у 4-му рядку, без ШІ стовпець імен не впізнано', () => {
    const layout = detectLayout(DEMO_SHEET.map((r) => [...r]), 'OFF');
    expect(layout.headerRow).toBe(4);
    expect(layout.firstDataRow).toBe(5);
    expect(layout.lastDataRow).toBe(DEMO_SHEET.length);
    expect(layout.columns[1]?.role).toBe('IGNORE');
    expect(layout.source).toBe('RULES');
  });

  it('з ШІ стовпець «Здобувач освіти» стає ПІБ, джерело — демо', () => {
    const layout = detectLayout(DEMO_SHEET.map((r) => [...r]), 'DEMO');
    expect(layout.columns[1]?.role).toBe('FULL_NAME');
    expect(layout.source).toBe('DEMO');
  });
});

describe('POST /admin/students/import/preview', () => {
  it('демо-ШІ: ролі, діапазон і перевірка групи без запису', async () => {
    const before = (await roster()).length;
    const result = await previewFile();
    expect(result.mappingSource).toBe('DEMO');
    expect(result.mapping.sheet).toBe('Список');
    expect(result.missingRoles).toEqual([]);
    expect(result.bulk).toHaveLength(1);
    const bulk = result.bulk[0]?.result;
    expect(bulk?.dryRun).toBe(true);
    expect(bulk?.created).toBe(3);
    // одна з адрес у файлі зламана
    expect(bulk?.errors).toBe(1);
    // номер рядка — як у файлі (заголовок у 4-му рядку, перший студент — 5-й)
    expect(bulk?.rows.map((r) => r.line)).toEqual([5, 6, 7, 8, 9, 10, 11]);
    expect(result.warnings).toEqual(['Не зберігаються: Тел.']);
    expect(result.canApply).toBe(false);
    expect((await roster()).length).toBe(before);
  });

  it('ШІ вимкнено: просить ПІБ, рядки не перевіряє', async () => {
    setMockAiProvider('OFF');
    const result = await previewFile();
    expect(result.mappingSource).toBe('RULES');
    expect(result.missingRoles).toEqual(['FULL_NAME']);
    expect(result.bulk[0]?.result).toBeNull();
    expect(result.bulk[0]?.problem).toMatch(/ПІБ/);
    expect(result.canApply).toBe(false);
  });

  it('ODS і зайвий формат — 422 з підказкою; завеликий — 413', async () => {
    const ods = await failure(previewFile(xlsx('список.ods')));
    expect([ods.status, ods.code]).toEqual([422, 'ROSTER_FORMAT_UNSUPPORTED']);
    expect(ods.message).toMatch(/xlsx/);
    const pdf = await failure(previewFile(xlsx('список.pdf')));
    expect(pdf.code).toBe('ROSTER_FORMAT_UNSUPPORTED');
    const big = await failure(previewFile(xlsx('великий.xlsx', 20 * 1024 * 1024 + 1)));
    expect([big.status, big.code]).toEqual([413, 'ROSTER_FILE_TOO_LARGE']);
  });

  it('без файлу й тексту або з поганою датою — 400 за полями', async () => {
    const error = await failure(api.upload('/admin/students/import/preview', previewForm({ text: '', enrolledOn: '19.11.2026' })));
    expect(error.status).toBe(400);
    expect(error.errors.map((e) => e.field).sort()).toEqual(['enrolledOn', 'file']);
  });

  it('вставка зі стовпцем «Група»: перевірка окремо для кожної групи, невідома група — пояснення', async () => {
    const text = ['ПІБ\tГрупа', 'Нестеренко Ілля Олегович\t4КІ1', 'Кириленко Мирослава Андріївна\t4КІ2', 'Федорчук Остап Ігорович\t9ЯЯ9'].join('\n');
    const result = await api.upload<RosterImportPreviewDto>('/admin/students/import/preview', previewForm({ text, enrolledOn: ENROLLED }));
    expect(result.bulk.map((b) => b.groupCode)).toEqual(['4КІ1', '4КІ2', '9ЯЯ9']);
    expect(result.bulk[0]?.result?.created).toBe(1);
    expect(result.bulk[2]?.group).toBeNull();
    expect(result.bulk[2]?.problem).toMatch(/9ЯЯ9/);
    expect(result.canApply).toBe(false);
  });
});

describe('POST /admin/students/import/apply', () => {
  it('ролі від людини, нова версія, потім запис; повторний запис — 404', async () => {
    setMockAiProvider('OFF');
    const first = await previewFile();
    const base = { suggestionId: first.suggestionId, groupId: group.id, enrolledOn: ENROLLED };
    // без ПІБ — позначаємо стовпець B; зламаний e-mail — пропускаємо стовпець D
    const overrides = [
      { index: 1, role: 'FULL_NAME' as const },
      { index: 3, role: 'IGNORE' as const },
    ];
    const checked = await applyRoster({ ...base, version: first.version, overrides }, true);
    expect(checked.version).toBe(first.version + 1);
    expect(checked.canApply).toBe(true);
    expect(checked.mapping.columns[1]?.role).toBe('FULL_NAME');

    const stale = await failure(applyRoster({ ...base, version: first.version, overrides }, false));
    expect([stale.status, stale.code]).toEqual([409, 'ROSTER_IMPORT_CHANGED']);

    const before = (await roster()).length;
    const saved = await applyRoster({ ...base, version: checked.version, overrides }, false);
    expect(saved.dryRun).toBe(false);
    expect(saved.bulk[0]?.result?.created).toBe(4);
    expect((await roster()).length).toBe(before + 4);
    expect(hasMockSuggestion(first.suggestionId)).toBe(false);

    const gone = await failure(applyRoster({ ...base, version: checked.version, overrides }, false));
    expect([gone.status, gone.code]).toEqual([404, 'ROSTER_IMPORT_EXPIRED']);
  });

  it('з помилками в рядках запис відмовляє 422 і нічого не пише', async () => {
    const first = await previewFile();
    const before = (await roster()).length;
    const error = await failure(applyRoster({ suggestionId: first.suggestionId, version: first.version, overrides: [], groupId: group.id, enrolledOn: ENROLLED }, false));
    expect([error.status, error.code]).toEqual([422, 'ROSTER_IMPORT_INVALID']);
    expect((await roster()).length).toBe(before);
  });

  it('суперечливі ролі — 422 ROSTER_MAPPING_INVALID; чужий стовпець — 400', async () => {
    const first = await previewFile();
    const base = { suggestionId: first.suggestionId, version: first.version, groupId: group.id, enrolledOn: ENROLLED };
    const mixed = await failure(applyRoster({ ...base, overrides: [{ index: 7, role: 'LAST_NAME' }] }, true));
    expect([mixed.status, mixed.code]).toEqual([422, 'ROSTER_MAPPING_INVALID']);
    const missing = await failure(applyRoster({ ...base, overrides: [{ index: 42, role: 'NOTE' }] }, true));
    expect(missing.status).toBe(400);
    expect(missing.errors[0]?.field).toBe('overrides[0].index');
  });
});

describe('GET /admin/students/import/template.xlsx', () => {
  it('віддає xlsx з назвою', async () => {
    const file = await api.file('/admin/students/import/template.xlsx');
    expect(file.name).toBe('Шаблон списку групи.xlsx');
    expect(file.type).toContain('spreadsheetml');
  });
});
