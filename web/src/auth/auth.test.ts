import { describe, expect, it } from 'vitest';
import { canAccessPath, isSafeReturnPath, postLoginPath, returnToFromState } from './postLogin';
import {
  decodeJwtPayload,
  devRoles,
  MOCK_ROLES_STORAGE_KEY,
  parseRoleList,
  rolesFromAccessToken,
  rolesFromClaims,
} from './roles';

function fakeJwt(payload: object): string {
  const encode = (value: object) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return `${encode({ alg: 'RS256' })}.${encode(payload)}.signature`;
}

describe('ролі з access-токена', () => {
  it('бере лише відомі ролі з плаского поля roles', () => {
    const token = fakeJwt({ sub: 'u1', roles: ['ADMIN', 'TEACHER', 'offline_access'] });
    expect(rolesFromAccessToken(token)).toEqual(['ADMIN', 'TEACHER']);
  });

  it('роль студента з токена не губиться (кабінет /s відкривається лише з нею)', () => {
    expect(rolesFromClaims({ roles: ['STUDENT'] })).toEqual(['STUDENT']);
    expect(rolesFromAccessToken(fakeJwt({ sub: 'u2', roles: ['STUDENT', 'TEACHER'] }))).toEqual(['STUDENT', 'TEACHER']);
  });

  it('поле realm_access не дає ролей', () => {
    const token = fakeJwt({
      sub: 'u1',
      name: 'Микола Кренцін',
      realm_access: { roles: ['TEACHER', 'ADMIN'] },
    });
    expect(rolesFromAccessToken(token)).toEqual([]);
    expect(decodeJwtPayload(token)?.name).toBe('Микола Кренцін');
  });

  it('повертає порожній список для зіпсованого токена', () => {
    expect(rolesFromAccessToken('not-a-jwt')).toEqual([]);
    expect(rolesFromAccessToken(fakeJwt({ roles: 'ADMIN' }))).toEqual([]);
  });

  it('розбирає список ролей для dev-режиму', () => {
    expect(parseRoleList('admin, TEACHER,unknown')).toEqual(['ADMIN', 'TEACHER']);
    expect(parseRoleList(undefined)).toEqual([]);
    expect(parseRoleList('STUDENT')).toEqual(['STUDENT']);
    expect(parseRoleList('teacher,student')).toEqual(['TEACHER', 'STUDENT']);
  });
});

describe('ролі фіктивного користувача в мок-режимі', () => {
  const storage = (value: string | null) => ({
    getItem: (key: string) => (key === MOCK_ROLES_STORAGE_KEY ? value : null),
  });

  it('бере ролі зі сховища вкладки, коли API змоковане', () => {
    expect(devRoles('ADMIN,TEACHER', true, storage('TEACHER'))).toEqual(['TEACHER']);
    // порожнє значення — гість, навіть якщо змінна середовища дає ролі
    expect(devRoles('ADMIN,TEACHER', true, storage(''))).toEqual([]);
    expect(devRoles('ADMIN', true, storage(null))).toEqual(['ADMIN']);
    expect(devRoles(undefined, true, storage('STUDENT'))).toEqual(['STUDENT']);
  });

  it('з реальним бекендом сховище ігнорується', () => {
    expect(devRoles(undefined, false, storage('ADMIN'))).toEqual([]);
    expect(devRoles('TEACHER', false, storage('ADMIN'))).toEqual(['TEACHER']);
    expect(devRoles('ADMIN', true, null)).toEqual(['ADMIN']);
  });
});

describe('куди вести після входу', () => {
  it('ADMIN → /admin, TEACHER → /me', () => {
    expect(postLoginPath(['ADMIN'])).toBe('/admin');
    expect(postLoginPath(['TEACHER'])).toBe('/me');
    expect(postLoginPath([])).toBe('/');
  });

  it('повертає на сторінку, з якої прийшли, якщо вона дозволена', () => {
    expect(postLoginPath(['ADMIN'], '/admin/orders?date=2026-10-19')).toBe('/admin/orders?date=2026-10-19');
    expect(postLoginPath(['TEACHER'], '/me/absences')).toBe('/me/absences');
  });

  it('не веде викладача в адмінку', () => {
    expect(postLoginPath(['TEACHER'], '/admin/changes')).toBe('/me');
    expect(canAccessPath('/admin', ['TEACHER'])).toBe(false);
    expect(canAccessPath('/me', ['ADMIN'])).toBe(true);
  });

  it('студент після входу — у свій кабінет /s, навіть якщо прийшов зі сторінки персоналу', () => {
    expect(postLoginPath(['STUDENT'])).toBe('/s');
    expect(postLoginPath(['STUDENT'], '/')).toBe('/s');
    expect(postLoginPath(['STUDENT'], '/s/grades')).toBe('/s/grades');
    expect(postLoginPath(['STUDENT'], '/me/journal')).toBe('/s');
    expect(postLoginPath(['STUDENT'], '/admin')).toBe('/s');
    // публічні сторінки студенту відкриті: повертаємо туди, звідки прийшов
    expect(postLoginPath(['STUDENT'], '/g/4КІ1')).toBe('/g/4КІ1');
  });

  it('кабінет студента — лише для STUDENT: персонал туди не повертаємо', () => {
    expect(canAccessPath('/s', ['STUDENT'])).toBe(true);
    expect(canAccessPath('/s/grades?x=1', ['STUDENT'])).toBe(true);
    expect(canAccessPath('/s', ['TEACHER'])).toBe(false);
    expect(canAccessPath('/s/grades', ['ADMIN'])).toBe(false);
    // `/schedule` не кабінет студента, хоч і починається з `/s`
    expect(canAccessPath('/schedule', ['TEACHER'])).toBe(true);
    expect(canAccessPath('/me', ['STUDENT'])).toBe(false);
    expect(postLoginPath(['TEACHER'], '/s')).toBe('/me');
  });

  it('відкидає зовнішні й службові адреси', () => {
    expect(isSafeReturnPath('//evil.example')).toBe(false);
    expect(isSafeReturnPath('https://evil.example')).toBe(false);
    expect(postLoginPath(['ADMIN'], '/login/callback?code=1')).toBe('/admin');
    expect(postLoginPath(['ADMIN'], '/auth/login')).toBe('/admin');
    expect(returnToFromState({ returnTo: '//x' })).toBeUndefined();
    expect(returnToFromState({ returnTo: '/g/4КІ1' })).toBe('/g/4КІ1');
  });

  // Парсер URL браузера викидає табуляцію і переведення рядка: '/\t/evil.example' стає '//evil.example',
  // тобто адресою іншого сайту. Такий returnTo має відкидатися ще до входу.
  it('відкидає шляхи, які браузер перетворює на адресу іншого сайту', () => {
    for (const path of ['/\t/evil.example/phish', '/\n/evil.example', '/\r//evil.example', '/\\evil.example', '/..//evil.example']) {
      expect(isSafeReturnPath(path), JSON.stringify(path)).toBe(false);
      expect(returnToFromState({ returnTo: path }), JSON.stringify(path)).toBeUndefined();
      expect(postLoginPath(['ADMIN'], path), JSON.stringify(path)).toBe('/admin');
    }
    expect(isSafeReturnPath('/\u0000/evil.example')).toBe(false);
    expect(isSafeReturnPath('/\u007f/evil.example')).toBe(false);
  });

  it('пропускає звичайні внутрішні шляхи, зокрема закодовані символи й кирилицю', () => {
    expect(isSafeReturnPath('/%09/evil.example')).toBe(true);
    expect(isSafeReturnPath('/g/4КІ1?week=2026-11-16#mon')).toBe(true);
    expect(isSafeReturnPath('/admin/orders?date=2026-10-19')).toBe(true);
    expect(isSafeReturnPath('/a//b')).toBe(true);
  });
});
