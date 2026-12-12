import { describe, expect, it } from 'vitest';
import type { AccessCounts, GroupAccessDto, StudentAccessDto } from '@/api/curator-access';
import { canIssueCode, filterAccess, headline, parseAccessFilter, pendingCount, reminderText, replacesOpenCode, restSentence, studentLine, telegramSentence } from './access-model';

const counts = (over: Partial<AccessCounts> = {}): AccessCounts => ({
  total: 31,
  connected: 24,
  invited: 3,
  noAccess: 3,
  disabled: 1,
  telegram: 18,
  ...over,
});

function row(over: Partial<StudentAccessDto> = {}): StudentAccessDto {
  return {
    student: { id: 's1', shortName: 'Тестенко О.', fullName: 'Тестенко Олег' },
    stage: 'CONNECTED',
    account: 'SIGNED_IN',
    hasEmail: true,
    claim: null,
    telegram: null,
    ...over,
  };
}

describe('речення панелі доступів', () => {
  it('головне речення узгоджує число й відмінок і не називає нулів', () => {
    expect(headline(counts())).toBe('24 з 31 студента вже входять до кабінету.');
    expect(headline(counts({ connected: 1, total: 22 }))).toBe('1 з 22 студентів вже входить до кабінету.');
    expect(headline(counts({ connected: 25, total: 25 }))).toBe('Усі 25 студентів вже входять до кабінету.');
    expect(headline(counts({ connected: 0 }))).toBe('Ніхто з групи ще не входив до кабінету.');
    expect(headline(counts({ total: 0, connected: 0 }))).toBe('У групі сьогодні немає студентів.');
  });

  it('решта групи — одним реченням лише з ненульових частин', () => {
    expect(restSentence(counts())).toBe('Ще не входять: запрошено 3, без доступу 3, доступ вимкнено в 1.');
    expect(restSentence(counts({ invited: 0, disabled: 0 }))).toBe('Ще не входять: без доступу 3.');
    expect(restSentence(counts({ invited: 0, noAccess: 0, disabled: 0 }))).toBeNull();
    expect(pendingCount(counts())).toBe(7);
  });

  it('Telegram: вимкнений бот мовчить, недоступний сервіс чесно каже «невідомо»', () => {
    expect(telegramSentence({ telegram: 'OFF', counts: counts() })).toBeNull();
    expect(telegramSentence({ telegram: 'CHECKED', counts: counts() })).toBe('Бот у Telegram — у 18 з 31.');
    expect(telegramSentence({ telegram: 'CHECKED', counts: counts({ telegram: 0 }) })).toBe('Бота в Telegram ще ніхто не підключив.');
    expect(telegramSentence({ telegram: 'UNAVAILABLE', counts: counts() })).toMatch(/невідомо/);
  });

  it('підпис студента словами для кожного стану', () => {
    expect(studentLine(row({ telegram: true }))).toBe('Входить до кабінету, бот у Telegram');
    expect(studentLine(row({ stage: 'DISABLED', account: 'DISABLED' }))).toBe('Доступ вимкнено');
    expect(studentLine(row({ stage: 'INVITED', account: 'GRANTED' }))).toBe('Доступ надано через пошту, ще не входили');
    expect(studentLine(row({ stage: 'INVITED', account: 'NONE', claim: { state: 'OPEN', expiresAt: '2026-11-23T08:00:00Z', createdAt: '2026-11-20T08:00:00Z' } }))).toMatch(/^Код видано, діє до /);
    expect(studentLine(row({ stage: 'NO_ACCESS', account: 'NONE', claim: { state: 'EXPIRED', expiresAt: 'x', createdAt: 'x' } }))).toBe('Без доступу: термін коду минув');
    expect(studentLine(row({ stage: 'NO_ACCESS', account: 'NONE', claim: { state: 'REVOKED', expiresAt: 'x', createdAt: 'x' } }))).toBe('Без доступу: код відкликано');
    expect(studentLine(row({ stage: 'NO_ACCESS', account: 'NONE', hasEmail: false }))).toBe('Без доступу: у списку групи немає пошти');
    expect(studentLine(row({ stage: 'NO_ACCESS', account: 'NONE' }))).toBe('Без доступу');
  });

  it('код можна видати запрошеним і без доступу; чинний код — з підтвердженням', () => {
    expect(canIssueCode(row())).toBe(false);
    expect(canIssueCode(row({ stage: 'DISABLED' }))).toBe(false);
    expect(canIssueCode(row({ stage: 'NO_ACCESS' }))).toBe(true);
    expect(canIssueCode(row({ stage: 'INVITED' }))).toBe(true);
    expect(replacesOpenCode(row({ claim: { state: 'OPEN', expiresAt: 'x', createdAt: 'x' } }))).toBe(true);
    expect(replacesOpenCode(row({ claim: { state: 'EXPIRED', expiresAt: 'x', createdAt: 'x' } }))).toBe(false);
  });

  it('фільтр і пошук: «Не входять» ховає тих, хто входить; пошук без регістру', () => {
    const rows = [row(), row({ student: { id: 's2', shortName: 'Модельна М.', fullName: 'Модельна Марія' }, stage: 'NO_ACCESS' })];
    expect(filterAccess(rows, 'pending', '')).toHaveLength(1);
    expect(filterAccess(rows, 'all', 'модел')).toHaveLength(1);
    expect(filterAccess(rows, 'all', '')).toHaveLength(2);
    expect(parseAccessFilter('pending')).toBe('pending');
    expect(parseAccessFilter('nonsense')).toBe('all');
  });

  it('нагадування для чату групи не містить жодного імені', () => {
    const data: GroupAccessDto = {
      group: { id: 'g', code: '4КІ1' },
      asOf: '2026-11-20',
      counts: counts(),
      telegram: 'CHECKED',
      students: [row(), row({ student: { id: 's2', shortName: 'Модельна М.', fullName: 'Модельна Марія' }, stage: 'NO_ACCESS' })],
    };
    const text = reminderText(data, 'https://rozklad.example', true);
    expect(text).toContain('групи 4КІ1');
    expect(text).toContain('7 з 31 студента ще не входили');
    expect(text).toContain('https://rozklad.example');
    expect(text).toContain('Telegram');
    expect(text).not.toMatch(/Тестенко|Модельна/);
    expect(reminderText(data, 'https://rozklad.example', false)).not.toContain('Telegram');
  });
});
