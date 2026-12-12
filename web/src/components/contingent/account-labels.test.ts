import { describe, expect, it } from 'vitest';
import type { GroupAccountsDto, StudentAccountAction, StudentAccountRowDto } from '@/api/contingent';
import { accessSummary, actionCaption, groupPlanRows, planSummary } from './account-labels';

const ACTIONS: readonly StudentAccountAction[] = ['CREATE', 'LINK', 'ENABLE', 'KEEP', 'KEEP_DISABLED', 'DISABLE', 'NO_EMAIL', 'STAFF_EMAIL', 'EMAIL_IN_USE', 'FAILED'];

function row(action: StudentAccountAction, index: number, extra: Partial<StudentAccountRowDto> = {}): StudentAccountRowDto {
  return {
    studentId: `s-${index}`,
    accountId: null,
    accountState: 'NONE',
    lastName: `Прізвище${index}`,
    firstName: 'Імʼя',
    middleName: null,
    email: `s${index}@student.vtc.example`,
    action,
    ...extra,
  };
}

function plan(actions: readonly StudentAccountAction[], dryRun = true): GroupAccountsDto {
  const counts = Object.fromEntries(ACTIONS.map((a) => [a, actions.filter((x) => x === a).length])) as GroupAccountsDto['counts'];
  return { groupId: 'g', groupCode: '4КІ1', dryRun, counts, students: actions.map((a, i) => row(a, i)) };
}

describe('planSummary', () => {
  it('plan: who gets access, who already had it, who needs attention — in sentences', () => {
    expect(planSummary(plan(['CREATE', 'CREATE', 'LINK', 'ENABLE', 'CREATE', 'KEEP', 'KEEP', 'NO_EMAIL']))).toBe(
      'Доступ отримають 5\u00a0студентів. Уже мали — 2. Без доступу лишиться 1\u00a0студент: дані треба виправити.',
    );
  });

  it('result after the run speaks in the past tense', () => {
    expect(planSummary(plan(['CREATE', 'LINK'], false))).toBe('Готово: доступ отримали 2\u00a0студенти.');
  });

  it('nothing to do, nothing possible, an empty group', () => {
    expect(planSummary(plan(['KEEP', 'KEEP_DISABLED']))).toBe('Усі, кому можна, уже мають доступ.');
    expect(planSummary(plan(['KEEP'], false))).toBe('Нічого не змінилося: усі, кому можна, уже мають доступ.');
    expect(planSummary(plan(['STAFF_EMAIL', 'KEEP']))).toBe('Нових доступів не буде. Без доступу лишиться 1\u00a0студент: дані треба виправити.');
    expect(planSummary(plan([]))).toBe('У 4КІ1 сьогодні немає студентів.');
  });
});

describe('groupPlanRows', () => {
  it('attention first, then grants, admin-disabled and the rest; order inside a section kept', () => {
    const sections = groupPlanRows(plan(['KEEP', 'CREATE', 'FAILED', 'NO_EMAIL', 'KEEP_DISABLED', 'ENABLE', 'EMAIL_IN_USE', 'STAFF_EMAIL']).students);
    expect([...sections.keys()]).toEqual(['attention', 'grant', 'disabled', 'keep']);
    expect(sections.get('attention')?.map((r) => r.action)).toEqual(['FAILED', 'NO_EMAIL', 'EMAIL_IN_USE', 'STAFF_EMAIL']);
    expect(sections.get('grant')?.map((r) => r.action)).toEqual(['CREATE', 'ENABLE']);
    expect(sections.get('disabled')?.map((r) => r.action)).toEqual(['KEEP_DISABLED']);
    expect(sections.get('keep')).toHaveLength(1);
  });
});

describe('actionCaption', () => {
  it('names the e-mail the student will sign in with and the reason for refusals', () => {
    expect(actionCaption(row('CREATE', 1), true)).toBe('Новий запис для s1@student.vtc.example');
    expect(actionCaption(row('CREATE', 1), false)).toBe('Створено запис для s1@student.vtc.example');
    expect(actionCaption(row('NO_EMAIL', 2, { email: null }), true)).toBe('Немає e-mail — додайте його в картці студента');
    expect(actionCaption(row('STAFF_EMAIL', 3, { email: 'k@vtc.vn.ua' }), true)).toBe('k@vtc.vn.ua — пошта працівника; вкажіть пошту студента');
    expect(actionCaption(row('FAILED', 4, { problem: 'EMAIL_DOMAIN' }), false)).toBe('Сервіс входу відмовив (EMAIL_DOMAIN); спробуйте пізніше');
    expect(actionCaption(row('FAILED', 4), false)).toBe('Сервіс входу відмовив; спробуйте пізніше');
  });
});

describe('accessSummary', () => {
  const state = (accountState: 'NONE' | 'GRANTED' | 'SIGNED_IN' | 'DISABLED', i: number) => ({ studentId: `s${i}`, accountId: null, accountState });

  it('how many have access, signed in and are switched off', () => {
    expect(accessSummary([state('SIGNED_IN', 1), state('GRANTED', 2), state('NONE', 3), state('DISABLED', 4)])).toBe(
      'Доступ до кабінету мають 2 з 4, уже входили 1, вимкнено 1.',
    );
  });

  it('nobody yet, and an empty roster says nothing', () => {
    expect(accessSummary([state('NONE', 1), state('NONE', 2)])).toBe('Доступу до кабінету студента ще немає ні в кого.');
    expect(accessSummary([])).toBeNull();
  });
});
