import { describe, expect, it } from 'vitest';
import type { ClassroomCoursesDto, ClassroomCreateResponseDto, ClassroomOverviewDto, ClassroomRowDto, ClassroomSettingsDto } from '@/api/classroom';
import { apiPath } from '../kit';
import { groupNamed } from '../fixtures';
import { mockOwnClassroomGradebooks, setMockClassroomFailure, setMockClassroomSend } from './classroom';

const url = (path: string) => new URL(apiPath(path), window.location.origin).toString();

async function call<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const response = await fetch(url(path), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : null) as T,
  };
}

const post = <T>(path: string, body: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

describe('мок Google Classroom', () => {
  it('мої журнали: лише власні, один засіяний клас, назва за шаблоном', async () => {
    const { status, body } = await call<ClassroomOverviewDto>('/me/classroom');
    expect(status).toBe(200);
    expect(body.provider).toBe('FAKE');
    expect(body.canSend).toBe(false);
    expect(body.rows.length).toBeGreaterThan(1);
    expect(body.rows.every((r) => r.canManage && r.role === 'OWNER')).toBe(true);
    expect(body.rows.filter((r) => r.link).length).toBe(1);
    expect(body.rows[0]?.plannedName).toMatch(/ · \S+ · 2026\/27$/);
  });

  it('створення: другий раз нічого не створює, коди 7 символів', async () => {
    const missing = mockOwnClassroomGradebooks()
      .filter((g) => !g.linked)
      .map((g) => g.id);
    const first = await post<ClassroomCreateResponseDto>('/me/classroom/create', { gradebookIds: missing });
    expect(first.status).toBe(200);
    expect(first.body.results.every((r) => r.status === 'CREATED' && /^[a-z0-9]{7}$/.test(r.link?.enrollmentCode ?? ''))).toBe(true);
    const second = await post<ClassroomCreateResponseDto>('/me/classroom/create', { gradebookIds: missing });
    expect(second.body.results.every((r) => r.status === 'ALREADY_LINKED')).toBe(true);
    const overview = await call<ClassroomOverviewDto>('/me/classroom');
    expect(overview.body.rows.every((r) => r.link !== null)).toBe(true);
  });

  it('помилка рядка не зупиняє пакет; квота після готових рядків — 429 з results', async () => {
    const [a, b] = mockOwnClassroomGradebooks()
      .filter((g) => !g.linked)
      .map((g) => g.id);
    const linked = mockOwnClassroomGradebooks().find((g) => g.linked)!.id;
    setMockClassroomFailure(a!, 'row');
    setMockClassroomFailure(b!, 'rate-limit');
    const response = await post<{
      code: string;
      results: ClassroomCreateResponseDto['results'];
    }>('/me/classroom/create', { gradebookIds: [linked, a, b] });
    expect(response.status).toBe(429);
    expect(response.body.code).toBe('CLASSROOM_RATE_LIMITED');
    expect(response.body.results.map((r) => r.status)).toEqual(['ALREADY_LINKED', 'FAILED']);
    setMockClassroomFailure(b!, 'unavailable');
    expect((await post('/me/classroom/create', { gradebookIds: [b] })).status).toBe(503);
  });

  it('валідація й доступ: порожній список 400, чужий журнал групи 403', async () => {
    expect((await post('/me/classroom/create', { gradebookIds: [] })).status).toBe(400);
    const group = await call<ClassroomOverviewDto>(`/me/classroom?groupId=${groupNamed('4КІ1').id}`);
    const foreign = group.body.rows.find((r) => !r.canManage) as ClassroomRowDto;
    const denied = await post<{ code: string }>('/me/classroom/create', {
      gradebookIds: [foreign.gradebookId],
    });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('CLASSROOM_READ_ONLY');
    expect(
      (
        await post('/me/classroom/create', {
          gradebookIds: ['00000000-0000-4000-8000-000000000000'],
        })
      ).status,
    ).toBe(404);
  });

  it('відвʼязування: без If-Match 428, стара версія 409, далі клас знову можна привʼязати', async () => {
    const linked = mockOwnClassroomGradebooks().find((g) => g.linked)!;
    expect((await call(`/me/classroom/${linked.id}`, { method: 'DELETE' })).status).toBe(428);
    expect(
      (
        await call(`/me/classroom/${linked.id}`, {
          method: 'DELETE',
          headers: { 'If-Match': '"7"' },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call(`/me/classroom/${linked.id}`, {
          method: 'DELETE',
          headers: { 'If-Match': '"0"' },
        })
      ).status,
    ).toBe(204);

    const courses = await call<ClassroomCoursesDto>('/me/classroom/courses');
    const freed = courses.body.courses.find((c) => c.linkedGradebookId === null && c.state === 'ACTIVE' && c.name.includes('·'))!;
    const archived = courses.body.courses.find((c) => c.state === 'ARCHIVED')!;
    expect(
      (
        await post<{ code: string }>('/me/classroom/link', {
          gradebookId: linked.id,
          courseId: archived.courseId,
        })
      ).body.code,
    ).toBe('CLASSROOM_COURSE_NOT_LINKABLE');
    const relinked = await post<ClassroomRowDto>('/me/classroom/link', {
      gradebookId: linked.id,
      courseId: freed.courseId,
    });
    expect(relinked.status).toBe(200);
    expect(relinked.body.link?.courseId).toBe(freed.courseId);
    expect(
      (
        await post('/me/classroom/link', {
          gradebookId: linked.id,
          courseId: freed.courseId,
        })
      ).status,
    ).toBe(409);
  });

  it('експорт групи — файл з назвою; без групи 400', async () => {
    const response = await fetch(url(`/me/classroom/export.xlsx?groupId=${groupNamed('4КІ1').id}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toContain(encodeURIComponent('Класи 4КІ1.xlsx'));
    expect((await fetch(url('/me/classroom/export.pdf'))).status).toBe(400);
  });

  it('надсилання: без відправника capability=false, з ним — кількість чатів', async () => {
    const groupId = groupNamed('4КІ1').id;
    expect((await post('/me/classroom/send', { groupId })).body).toEqual({
      capability: false,
      codes: 0,
      chats: 0,
    });
    setMockClassroomSend(true);
    expect((await post('/me/classroom/send', { groupId })).body).toMatchObject({
      capability: true,
      chats: 3,
    });
  });

  it('налаштування: версія, 409 на стару, 400 на невідому заготовку, нова назва в перегляді', async () => {
    const { body: settings } = await call<ClassroomSettingsDto>('/admin/classroom/settings');
    const put = (body: unknown) =>
      call<ClassroomSettingsDto & { errors?: unknown[] }>('/admin/classroom/settings', { method: 'PUT', body: JSON.stringify(body) });
    const bad = await put({
      ...settings,
      nameTemplate: '{teacher}',
      version: settings.version,
    });
    expect(bad.status).toBe(400);
    const saved = await put({
      nameTemplate: '{group} — {discipline}',
      sectionTemplate: '',
      addCurator: false,
      provider: null,
      version: settings.version,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.version).toBe(settings.version + 1);
    expect(
      (
        await put({
          nameTemplate: '{group}',
          sectionTemplate: '',
          addCurator: false,
          provider: null,
          version: settings.version,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await put({
          nameTemplate: '{group}',
          sectionTemplate: '',
          addCurator: false,
          provider: 'DOMAIN',
          version: saved.body.version,
        })
      ).status,
    ).toBe(422);
    const overview = await call<ClassroomOverviewDto>('/me/classroom');
    expect(overview.body.rows[0]?.plannedName).toMatch(/^\S+ — /);
  });
});
