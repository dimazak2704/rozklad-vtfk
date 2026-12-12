/**
 * Мок доступів студентів для куратора (ROADMAP C-08, лейн 3-3b) у формі відповіді core (`StudentAccessDtos`):
 * список групи на сьогодні зі станом входу, останнім кодом доступу й ботом у Telegram, і видача коду куратором.
 *
 * Демо: Кренцін — куратор 4КІ1 (як у handlers/curator.ts), адміністратор відкриває будь-яку групу, чужа група чи
 * студент — 404. Стани ЗГЕНЕРОВАНІ детерміновано з номера студента в списку: більшість уже входить, кілька
 * запрошено (обліковий запис або чинний код), кілька без доступу (серед них — без пошти й з простроченим кодом),
 * один вимкнений. Бот у Telegram — лише коли він увімкнений на мок-сервері (`features.ts`).
 */
import { http, HttpResponse } from 'msw';
import type { IssuedClaimDto } from '@/api/claims';
import type { AccessCounts, AccessStage, AccountState, GroupAccessDto, StudentAccessDto } from '@/api/curator-access';
import type { Uuid } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { todayInKyiv } from '@/lib/date';
import { mockTelegramEnabled } from '../features';
import { findGroup } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, notFound, problem } from '../kit';
import { createMockStore } from '../store';
import { groupMembers, studentShortName } from './contingent';
import { mockCuratedGroups } from './curator';
import { mockNow } from './meta';

const LIFETIME_MS = 72 * 3_600_000;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

interface Seeded {
  account: AccountState;
  claim: StudentAccessDto['claim'];
  telegram: boolean;
}

/** Видані в цьому моку коди: студент → чинний код до. */
const issued = createMockStore(() => ({ codes: new Map<Uuid, { expiresAt: string; createdAt: string }>() }));

const isAdmin = () => DEV_ROLES.includes('ADMIN');

function canOpen(groupId: Uuid): boolean {
  return isAdmin() || mockCuratedGroups().some((group) => group.id === groupId);
}

function hoursFromNow(hours: number): string {
  return new Date(mockNow().getTime() + hours * 3_600_000).toISOString();
}

/** Детермінований стан студента за його номером у списку групи. */
function seeded(index: number, hasEmail: boolean): Seeded {
  if (index === 4) return { account: 'DISABLED', claim: null, telegram: false };
  if (index === 2) return { account: 'NONE', claim: { state: 'OPEN', expiresAt: hoursFromNow(50), createdAt: hoursFromNow(-22) }, telegram: false };
  if (index === 7) return { account: 'NONE', claim: { state: 'EXPIRED', expiresAt: hoursFromNow(-30), createdAt: hoursFromNow(-102) }, telegram: false };
  if (!hasEmail || index % 9 === 5) return { account: 'NONE', claim: null, telegram: false };
  if (index % 6 === 1) return { account: 'GRANTED', claim: null, telegram: false };
  return { account: 'SIGNED_IN', claim: null, telegram: index % 3 !== 0 };
}

function stageOf(account: AccountState, claim: StudentAccessDto['claim']): AccessStage {
  if (account === 'SIGNED_IN') return 'CONNECTED';
  if (account === 'DISABLED') return 'DISABLED';
  if (account === 'GRANTED') return 'INVITED';
  return claim?.state === 'OPEN' ? 'INVITED' : 'NO_ACCESS';
}

function rosterOf(groupId: Uuid) {
  const today = todayInKyiv(mockNow());
  return groupMembers(groupId, today, today);
}

export function mockGroupAccess(groupId: Uuid): GroupAccessDto | null {
  const group = findGroup(groupId);
  if (!group || !canOpen(group.id)) return null;
  const telegramOn = mockTelegramEnabled();
  const codes = issued.get().codes;
  const students: StudentAccessDto[] = rosterOf(group.id).map(({ student }, index) => {
    const base = seeded(index, Boolean(student.email));
    const own = codes.get(student.id);
    const claim = own ? { state: 'OPEN' as const, ...own } : base.claim;
    return {
      student: { id: student.id, shortName: studentShortName(student), fullName: [student.lastName, student.firstName, student.middleName].filter(Boolean).join(' ') },
      stage: stageOf(base.account, claim),
      account: base.account,
      hasEmail: Boolean(student.email),
      claim,
      telegram: telegramOn ? base.telegram : null,
    };
  });
  const count = (stage: AccessStage) => students.filter((row) => row.stage === stage).length;
  const counts: AccessCounts = {
    total: students.length,
    connected: count('CONNECTED'),
    invited: count('INVITED'),
    noAccess: count('NO_ACCESS'),
    disabled: count('DISABLED'),
    telegram: students.filter((row) => row.telegram === true).length,
  };
  return { group: { id: group.id, code: group.code }, asOf: todayInKyiv(mockNow()), counts, telegram: telegramOn ? 'CHECKED' : 'OFF', students };
}

function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => ALPHABET.charAt(byte % 32)).join('');
}

export const handlers = [
  http.get(apiPath('/me/curator/groups/:groupId/students/access'), ({ params }) => {
    const body = mockGroupAccess(String(params.groupId));
    if (!body) return notFound('Групу не знайдено або ви не є її куратором.');
    return HttpResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  }),

  http.post(apiPath('/me/curator/students/:studentId/claim-code'), ({ params }) => {
    const studentId = String(params.studentId);
    // мок знає список лише демо-групи; адміністратор у моку — теж її куратор
    for (const group of mockCuratedGroups()) {
      const access = mockGroupAccess(group.id);
      const row = access?.students.find((candidate) => candidate.student.id === studentId);
      if (!row || !access) continue;
      if (row.stage === 'CONNECTED') {
        return problem({ status: 409, slug: 'conflict', code: 'STUDENT_ALREADY_SIGNED_IN', detail: 'Студент уже входить через Google: код доступу йому не потрібен.' });
      }
      if (row.stage === 'DISABLED') {
        return problem({ status: 409, slug: 'conflict', code: 'ACCOUNT_DISABLED', detail: 'Доступ студента вимкнено. Спершу увімкніть доступ, потім створіть код.' });
      }
      const now = mockNow();
      const expiresAt = new Date(now.getTime() + LIFETIME_MS).toISOString();
      issued.get().codes.set(studentId, { expiresAt, createdAt: now.toISOString() });
      const code = generateCode();
      const body: IssuedClaimDto = {
        claimId: mockId('curator-claim', `${studentId}-${now.getTime()}`),
        studentId,
        code,
        formattedCode: `${code.slice(0, 5)}-${code.slice(5)}`,
        studentName: row.student.fullName,
        groupCode: access.group.code,
        expiresAt,
        version: 0,
      };
      return HttpResponse.json(body, { status: 201, headers: { 'Cache-Control': 'no-store' } });
    }
    return notFound('Студента не знайдено серед ваших груп.');
  }),
];
