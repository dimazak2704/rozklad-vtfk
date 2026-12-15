import { describe, expect, it } from 'vitest';
import type { AccessDto } from '@/api/access';
import { teacherChoice } from './access-form';
import { needsTeacherLink, ROLE_LABEL, rolesText, sortAccess } from './labels';

describe('teacherChoice: викладач у виборі «Надати доступ» / «Змінити доступ»', () => {
  it('відоме імʼя — повністю, як у довіднику; написання з розкладу — підказкою й для пошуку', () => {
    const choice = teacherChoice({
      id: 't1',
      shortName: 'Байдачна Ю.В.',
      lastName: 'Байдачна',
      firstName: 'Юлія',
      middleName: 'Василівна',
      displayName: 'Байдачна',
      email: 'baidachna@vtc.vn.ua',
    });
    expect(choice).toMatchObject({
      value: 't1',
      label: 'Байдачна Юлія Василівна',
      description: 'у розкладі: Байдачна Ю.В.',
      email: 'baidachna@vtc.vn.ua',
    });
    expect(choice.keywords).toEqual(expect.arrayContaining(['Байдачна Ю.В.', 'Байдачна']));
  });

  it('однофамільці без імен розрізняються ініціалами, а не однаковим прізвищем', () => {
    const a = teacherChoice({ id: 'a', shortName: 'Поліщук Л.І.', lastName: 'Поліщук' });
    const b = teacherChoice({ id: 'b', shortName: 'Поліщук М.В.', lastName: 'Поліщук' });
    expect(a.label).not.toBe(b.label);
    expect(a.label).toMatch(/^Поліщук Л\.\sІ\.$/);
  });

  it('те саме написання з іншими пробілами — без зайвої підказки', () => {
    expect(teacherChoice({ id: 'a', shortName: 'Андрух', lastName: 'Андрух' }).description).toBeUndefined();
    expect(teacherChoice({ id: 'b', shortName: 'Бородай Я.О.', lastName: 'Бородай' }).description).toBeUndefined();
  });

  it('привʼязаний викладач без імен у DTO бере імена з довідника', () => {
    const names = new Map([['k', { lastName: 'Кренцін', firstName: 'Михайло', middleName: 'Дмитрович' }]]);
    expect(teacherChoice({ id: 'k', shortName: 'Кренцін', displayName: 'Кренцін' }, names).label).toBe('Кренцін Михайло Дмитрович');
  });
});

function access(patch: Partial<AccessDto> & Pick<AccessDto, 'id'>): AccessDto {
  return {
    username: null,
    email: null,
    displayName: patch.id,
    roles: ['ADMIN'],
    status: 'ACTIVE',
    hasPassword: false,
    google: { linked: false },
    demo: false,
    lastLoginAt: null,
    teacher: null,
    ...patch,
  };
}

describe('sortAccess', () => {
  it('активні — спершу, вимкнені — далі, відкликані — наприкінці; всередині порядок сервера', () => {
    const list = [
      access({ id: 'Bob', status: 'REVOKED' }),
      access({ id: 'Андрух', status: 'ACTIVE' }),
      access({ id: 'Alice', status: 'REVOKED' }),
      access({ id: 'Вимкнений', status: 'DISABLED' }),
      access({ id: 'Кренцін', status: 'ACTIVE' }),
    ];
    expect(sortAccess(list).map((a) => a.id)).toEqual(['Андрух', 'Кренцін', 'Вимкнений', 'Bob', 'Alice']);
    // вхідний масив (кеш запиту) не змінюється
    expect(list[0]?.id).toBe('Bob');
  });
});

describe('needsTeacherLink', () => {
  const teacher = { id: 't', shortName: 'Кренцін', displayName: 'Кренцін' };
  it('лише активний обліковий запис з роллю «Викладач» і без викладача', () => {
    expect(needsTeacherLink(access({ id: 'a', roles: ['TEACHER'] }))).toBe(true);
    expect(needsTeacherLink(access({ id: 'b', roles: ['ADMIN', 'TEACHER'] }))).toBe(true);
    expect(needsTeacherLink(access({ id: 'c', roles: ['TEACHER'], teacher }))).toBe(false);
    expect(needsTeacherLink(access({ id: 'd', roles: ['ADMIN'] }))).toBe(false);
    expect(needsTeacherLink(access({ id: 'e', roles: ['TEACHER'], status: 'REVOKED' }))).toBe(false);
  });
});

describe('rolesText: ролі в сталому порядку', () => {
  it('адміністратор, диспетчер, викладач — незалежно від порядку з сервера', () => {
    expect(rolesText(['TEACHER', 'DISPATCHER'])).toBe('Диспетчер, викладач');
    expect(rolesText(['TEACHER', 'DISPATCHER', 'ADMIN'])).toBe('Адміністратор, диспетчер, викладач');
    expect(rolesText(['DISPATCHER'])).toBe('Диспетчер');
  });

  it('назви ролей українською', () => {
    expect(ROLE_LABEL).toEqual({ ADMIN: 'Адміністратор', DISPATCHER: 'Диспетчер', TEACHER: 'Викладач' });
  });
});
