/**
 * Мок кодів доступу студентів (ROADMAP 1-3b): видача й відкликання як у core
 * (`/api/admin/students/{id}/claim-code`), перевірка коду як у сервісі входу (`<видавець>/claim/start|cancel`:
 * `type` `urn:rozklad:auth:<code>`, той самий `code` полем, українське `detail`, у 410 — `claimState`).
 *
 * ДЕМО-коди для `/claim#КОД` (усі вигадані, студент — ЗГЕНЕРОВАНИЙ з fixtures/students.ts):
 * `7KD2MQX4PA` чинний, `3M9QF7KD2A` уже використано, `8HW4C2P6RT` прострочений, `5NB7XK3JTE` відкликано;
 * `9999999429` — відповідь «забагато спроб». Коди, видані в мок-адмінці, теж працюють на `/claim`.
 * Мок не знає Google: «Так, увійти через Google» веде на звичайний вхід мок-режиму.
 */
import { http, HttpResponse } from 'msw';
import type { ClaimState, ClaimStatusDto, ClaimViewDto, IssuedClaimDto } from '@/api/claims';
import type { Uuid } from '@/api/types';
import { generatedStudents } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, businessRule, notFound, problem } from '../kit';
import { createMockStore } from '../store';
import { DEMO_GROUP_CODE } from './contingent';
import { mockNow } from './meta';

const LIFETIME_MS = 72 * 3_600_000;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{10}$/;

export const DEMO_CLAIM_CODES = {
  open: '7KD2MQX4PA',
  used: '3M9QF7KD2A',
  expired: '8HW4C2P6RT',
  revoked: '5NB7XK3JTE',
  throttled: '9999999429',
} as const;

interface StudentInfo {
  id: Uuid;
  lastName: string;
  firstName: string;
  middleName: string;
}

interface ClaimRecord {
  view: ClaimViewDto;
  code: string;
  hint: string;
  groupCode: string;
}

const STUDENTS: readonly StudentInfo[] = generatedStudents(25).map((seed, index) => ({
  id: mockId('student', `${DEMO_GROUP_CODE}-${index}`),
  lastName: seed.lastName,
  firstName: seed.firstName,
  middleName: seed.middleName,
}));

function studentOf(id: string): StudentInfo | undefined {
  return STUDENTS.find((student) => student.id === id);
}

function hintOf(student: StudentInfo): string {
  return `${student.lastName} ${student.firstName.charAt(0)}.`;
}

function demoClaim(code: string, student: StudentInfo, state: ClaimState, hoursLeft: number): ClaimRecord {
  const now = mockNow().getTime();
  return {
    code,
    hint: hintOf(student),
    groupCode: DEMO_GROUP_CODE,
    view: {
      claimId: mockId('student-claim', code),
      studentId: student.id,
      state,
      expiresAt: new Date(now + hoursLeft * 3_600_000).toISOString(),
      createdAt: new Date(now + hoursLeft * 3_600_000 - LIFETIME_MS).toISOString(),
      createdBy: 'admin',
      version: 0,
      usageChecked: true,
    },
  };
}

const store = createMockStore(() => {
  const [first, second, third, fourth] = STUDENTS as [StudentInfo, StudentInfo, StudentInfo, StudentInfo];
  return {
    claims: [
      demoClaim(DEMO_CLAIM_CODES.open, first, 'OPEN', 70),
      demoClaim(DEMO_CLAIM_CODES.used, second, 'USED', 30),
      demoClaim(DEMO_CLAIM_CODES.expired, third, 'EXPIRED', -5),
      demoClaim(DEMO_CLAIM_CODES.revoked, fourth, 'REVOKED', 40),
    ] as ClaimRecord[],
  };
});

/** Як сервер: великі літери, без дефісів і пробілів, O → 0, I/L → 1. */
function normalise(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return CODE_PATTERN.test(code) ? code : null;
}

function generate(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => ALPHABET.charAt(byte % 32)).join('');
}

function stateOf(record: ClaimRecord): ClaimState {
  if (record.view.state === 'OPEN' && Date.parse(record.view.expiresAt) <= mockNow().getTime()) return 'EXPIRED';
  return record.view.state;
}

function latestOf(studentId: string): ClaimRecord | undefined {
  const own = store.get().claims.filter((record) => record.view.studentId === studentId);
  return own.find((record) => record.view.state === 'OPEN') ?? own.at(-1);
}

function authProblem(status: number, code: string, detail: string, extensions: Record<string, unknown> = {}): Response {
  return HttpResponse.json(
    { type: `urn:rozklad:auth:${code}`, title: detail, status, detail, code, ...extensions },
    { status, headers: { 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' } },
  );
}

const GONE: Record<Exclude<ClaimState, 'OPEN'>, string> = {
  USED: 'Цим кодом уже скористалися. Якщо це були ви, увійдіть через Google.',
  EXPIRED: 'Термін дії коду минув. Попросіть новий код у навчальній частині.',
  REVOKED: 'Цей код відкликали. Попросіть новий код у навчальній частині.',
};

export const handlers = [
  http.post('*/auth/claim/start', async ({ request }) => {
    const body = (await request.json().catch(() => null)) as { code?: unknown } | null;
    if (normalise(body?.code) === DEMO_CLAIM_CODES.throttled) {
      return authProblem(429, 'claim-throttled', 'Забагато спроб. Зачекайте кілька хвилин і спробуйте ще раз.');
    }
    const code = normalise(body?.code);
    if (!code) {
      return authProblem(400, 'claim-malformed',
        'Код має 10 символів: літери та цифри, наприклад 7KD2M-QX4PA. Перевірте його й спробуйте ще раз.');
    }
    const record = store.get().claims.find((claim) => claim.code === code);
    if (!record) {
      return authProblem(404, 'claim-not-found', 'Такого коду немає. Перевірте символи або попросіть новий код у навчальній частині.');
    }
    const state = stateOf(record);
    if (state !== 'OPEN') return authProblem(410, 'claim-gone', GONE[state], { claimState: state });
    return HttpResponse.json(
      { studentHint: record.hint, groupCode: record.groupCode, expiresAt: record.view.expiresAt },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }),

  http.post('*/auth/claim/cancel', () => new HttpResponse(null, { status: 204 })),

  http.get(apiPath('/admin/students/:id/claim-code'), ({ params }) => {
    const student = studentOf(String(params.id));
    if (!student) return notFound('Студента не знайдено.');
    const latest = latestOf(student.id);
    const body: ClaimStatusDto = {
      studentId: student.id,
      lastName: student.lastName,
      firstName: student.firstName,
      middleName: student.middleName,
      groupCode: DEMO_GROUP_CODE,
      claim: latest ? { ...latest.view, state: stateOf(latest) } : null,
    };
    return HttpResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  }),

  http.post(apiPath('/admin/students/:id/claim-code'), ({ params }) => {
    const student = studentOf(String(params.id));
    if (!student) return notFound('Студента не знайдено.');
    if (latestOf(student.id)?.view.state === 'USED') {
      return businessRule('STUDENT_ALREADY_SIGNED_IN', 'Студент уже увійшов до кабінету: новий код не потрібен.');
    }
    const now = mockNow();
    const claims = store.get().claims;
    for (const record of claims) {
      if (record.view.studentId === student.id && record.view.state === 'OPEN') record.view.state = 'REVOKED';
    }
    const code = generate();
    const record: ClaimRecord = {
      code,
      hint: hintOf(student),
      groupCode: DEMO_GROUP_CODE,
      view: {
        claimId: mockId('student-claim', code),
        studentId: student.id,
        state: 'OPEN',
        expiresAt: new Date(now.getTime() + LIFETIME_MS).toISOString(),
        createdAt: now.toISOString(),
        createdBy: 'admin',
        version: 0,
        usageChecked: true,
      },
    };
    claims.push(record);
    const body: IssuedClaimDto = {
      claimId: record.view.claimId,
      studentId: student.id,
      code,
      formattedCode: `${code.slice(0, 5)}-${code.slice(5)}`,
      studentName: `${student.lastName} ${student.firstName}`,
      groupCode: DEMO_GROUP_CODE,
      expiresAt: record.view.expiresAt,
      version: 0,
    };
    return HttpResponse.json(body, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }),

  http.delete(apiPath('/admin/students/:id/claim-code'), ({ params, request }) => {
    const student = studentOf(String(params.id));
    if (!student) return notFound('Студента не знайдено.');
    const version = new URL(request.url).searchParams.get('version');
    if (version === null) return problem({ status: 400, detail: 'Не вказано версію коду.' });
    const open = store.get().claims.find((record) => record.view.studentId === student.id && stateOf(record) === 'OPEN');
    if (!open) return notFound('Відкликати нічого: у студента немає чинного коду доступу.');
    if (Number(version) !== open.view.version) {
      return problem({ status: 409, slug: 'stale-data', detail: 'Код уже змінили. Оновіть сторінку.' });
    }
    open.view.state = 'REVOKED';
    return new HttpResponse(null, { status: 204 });
  }),
];
