/**
 * Дозвіл викладача на Google Classroom (ROADMAP 3-8c) — сервіс входу `auth`: `<видавець>/api/account/google-classroom`,
 * тому обробники ловлять будь-яке походження (`*`). «Згода в Google» мока — одразу повернення на `returnTo` з
 * `?classroom=connected`, як після справжньої згоди. Обліковий запис Google — вигаданий, на домені-прикладі.
 *
 * Інші стани для перевірки: `sessionStorage.setItem('rozklad.mockClassroomGrant', <значення>)` і перезавантаження:
 * `connected` (уже підключено), `reconnect` (Google відкликав доступ), `unavailable` (сервер без налаштувань),
 * `consumer` / `scopes` / `denied` (згода завершиться відмовою з цим результатом), `student` (403 студента).
 */
import { http, HttpResponse } from 'msw';
import type { ClassroomGrantDisconnectDto, ClassroomGrantDto, ClassroomGrantStartDto } from '@/api/classroom-grant';
import { nowMs } from '@/lib/clock';
import { readJson } from '../kit';
import { createMockStore } from '../store';

export const MOCK_CLASSROOM_GRANT_STORAGE_KEY = 'rozklad.mockClassroomGrant';
export const MOCK_CLASSROOM_EMAIL = 'teacher.demo@college.example.ua';
const SCOPES = ['https://www.googleapis.com/auth/classroom.courses', 'https://www.googleapis.com/auth/classroom.rosters'];

function scenario(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage.getItem(MOCK_CLASSROOM_GRANT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function connected(): ClassroomGrantDto {
  return {
    state: 'CONNECTED',
    googleEmail: MOCK_CLASSROOM_EMAIL,
    connectedAt: new Date(nowMs() - 3 * 24 * 60 * 60_000).toISOString(),
    scopes: SCOPES,
    demo: true,
  };
}

const NOT_CONNECTED: ClassroomGrantDto = { state: 'NOT_CONNECTED', googleEmail: null, connectedAt: null, scopes: [], demo: true };

const grantStore = createMockStore<ClassroomGrantDto>(() => {
  const planned = scenario();
  if (planned === 'connected') return connected();
  if (planned === 'reconnect') return { ...connected(), state: 'RECONNECT' };
  if (planned === 'unavailable') return { ...NOT_CONNECTED, state: 'UNAVAILABLE', demo: false };
  return NOT_CONNECTED;
});

function authProblem(status: number, code: string, detail: string): Response {
  return HttpResponse.json(
    { type: `urn:rozklad:auth:${code}`, title: detail, status, detail, code },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

function studentRefusal(): Response | null {
  return scenario() === 'student'
    ? authProblem(403, 'classroom-staff-only', 'Google Classroom підключають лише викладачі й адміністратори.')
    : null;
}

function back(returnTo: string | undefined, outcome: string, origin: string): string {
  const url = new URL(returnTo ?? '/me/profile', origin);
  url.searchParams.set('classroom', outcome);
  return url.toString();
}

const BASE = '*/auth/api/account/google-classroom';

export const handlers = [
  http.get(BASE, () => studentRefusal() ?? HttpResponse.json<ClassroomGrantDto>(grantStore.get())),
  http.post(`${BASE}/start`, async ({ request }) => {
    const refused = studentRefusal();
    if (refused) return refused;
    if (grantStore.get().state === 'UNAVAILABLE') {
      return authProblem(503, 'classroom-grant-unavailable', 'Підключення Google Classroom на цьому сервері не налаштоване. Зверніться до адміністратора.');
    }
    const body = await readJson<{ returnTo?: string }>(request);
    const origin = typeof window === 'undefined' ? new URL(request.url).origin : window.location.origin;
    const planned = scenario();
    const outcome = planned === 'consumer' || planned === 'scopes' || planned === 'denied' ? planned : 'connected';
    if (outcome === 'connected') grantStore.set(connected());
    return HttpResponse.json<ClassroomGrantStartDto>({ authorizationUrl: back(body?.returnTo, outcome, origin) });
  }),
  http.delete(BASE, () => {
    const refused = studentRefusal();
    if (refused) return refused;
    grantStore.set(NOT_CONNECTED);
    return HttpResponse.json<ClassroomGrantDisconnectDto>({ revokedAtGoogle: true });
  }),
];
