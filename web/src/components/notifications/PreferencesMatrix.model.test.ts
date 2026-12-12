import { describe, expect, it } from 'vitest';
import type { NotifyKindDto, NotifyPreferencesDto } from '@/api/notify-preferences';
import {
  changesSomething,
  columnNote,
  inversePatch,
  kindSummary,
  matrixCell,
  matrixColumns,
  matrixGroups,
  patchMessage,
  quietHoursSummary,
} from './PreferencesMatrix.model';

const grades: NotifyKindDto = {
  kind: 'STUDENT_GRADES_DIGEST',
  audience: 'STUDENT',
  label: 'Нові оцінки',
  description: '',
  personal: true,
  urgent: false,
  channels: [
    { channel: 'INAPP', enabled: true, defaultEnabled: true, switchable: true },
    { channel: 'TELEGRAM', enabled: true, defaultEnabled: true, switchable: true },
  ],
  digestModes: ['IMMEDIATE', 'DAILY'],
  digestMode: 'IMMEDIATE',
  defaultDigestMode: 'IMMEDIATE',
};

const notice: NotifyKindDto = {
  kind: 'SUBSTITUTION_NOTICE',
  audience: 'TEACHER',
  label: 'Вам поставили заміну',
  description: '',
  personal: false,
  urgent: true,
  channels: [
    { channel: 'TELEGRAM', enabled: true, defaultEnabled: true, switchable: false },
    { channel: 'EMAIL', enabled: true, defaultEnabled: true, switchable: true },
  ],
  digestModes: ['IMMEDIATE'],
  digestMode: 'IMMEDIATE',
  defaultDigestMode: 'IMMEDIATE',
};

const unreachable: NotifyKindDto = {
  ...notice,
  kind: 'TEACHER_UNREACHABLE',
  audience: 'ADMIN',
  label: 'Викладач без Telegram',
  channels: [{ channel: 'TELEGRAM', enabled: true, defaultEnabled: true, switchable: false }],
};

const curatorDaily: NotifyKindDto = { ...grades, kind: 'CURATOR_DAILY', audience: 'CURATOR', label: 'Щоденне зведення групи', digestModes: ['DAILY'], digestMode: 'DAILY' };

const prefs: NotifyPreferencesDto = {
  version: 4,
  channels: [
    { channel: 'INAPP', available: true, enabled: true, switchable: false },
    { channel: 'TELEGRAM', available: true, enabled: true, switchable: true },
    { channel: 'EMAIL', available: true, enabled: true, switchable: true },
  ],
  quietHours: { enabled: true, from: '22:00', to: '07:30' },
  kinds: [notice, unreachable, curatorDaily, grades],
};

const withChannel = (channel: 'TELEGRAM' | 'EMAIL', change: Partial<NotifyPreferencesDto['channels'][number]>): NotifyPreferencesDto => ({
  ...prefs,
  channels: prefs.channels.map((c) => (c.channel === channel ? { ...c, ...change } : c)),
});

describe('стовпці й рядки матриці', () => {
  it('без бота стовпця Telegram немає, а вид лише з Telegram зникає', () => {
    const columns = matrixColumns(prefs, { telegram: false });
    expect(columns.map((c) => c.channel)).toEqual(['INAPP', 'EMAIL']);
    const kinds = matrixGroups(prefs, columns, { curator: false }).flatMap((g) => g.kinds.map((k) => k.kind));
    expect(kinds).toEqual(['SUBSTITUTION_NOTICE', 'STUDENT_GRADES_DIGEST']);
  });

  it('бот є, але сервер каже, що Telegram недоступний, — стовпця теж немає; недоступна пошта лишається', () => {
    expect(matrixColumns(withChannel('TELEGRAM', { available: false }), { telegram: true }).map((c) => c.channel)).toEqual(['INAPP', 'EMAIL']);
    expect(matrixColumns(withChannel('EMAIL', { available: false }), { telegram: true }).map((c) => c.channel)).toEqual(['INAPP', 'TELEGRAM', 'EMAIL']);
  });

  it('групи за адресатом у сталому порядку; кураторські — лише куратору', () => {
    const columns = matrixColumns(prefs, { telegram: true });
    expect(matrixGroups(prefs, columns, { curator: false }).map((g) => g.title)).toEqual(['Викладачу', 'Диспетчеру', 'Навчання']);
    expect(matrixGroups(prefs, columns, { curator: true }).map((g) => g.title)).toEqual(['Викладачу', 'Куратору', 'Диспетчеру', 'Навчання']);
  });

  it('клітинка: немає каналу, фіксоване правило, перемикач; вимкнений головний перемикач робить її недоступною', () => {
    const [inApp, telegram, email] = matrixColumns(prefs, { telegram: true });
    expect(matrixCell(notice, inApp!)).toEqual({ type: 'none' });
    expect(matrixCell(notice, telegram!)).toEqual({ type: 'fixed', on: true });
    expect(matrixCell(notice, email!)).toEqual({ type: 'switch', checked: true, disabled: false });
    const emailOff = matrixColumns(withChannel('EMAIL', { enabled: false }), { telegram: true })[2]!;
    expect(matrixCell(notice, emailOff)).toEqual({ type: 'switch', checked: true, disabled: true });
    const emailDown = matrixColumns(withChannel('EMAIL', { available: false }), { telegram: true })[2]!;
    expect(matrixCell(notice, emailDown)).toMatchObject({ disabled: true });
  });

  it('пояснення до стовпця: недоступний, вимкнений або нічого', () => {
    const columns = matrixColumns(withChannel('EMAIL', { available: false }), { telegram: true });
    expect(columnNote(columns[2]!)).toBe('Сервер поки не надсилає листи.');
    expect(columnNote(matrixColumns(withChannel('TELEGRAM', { enabled: false }), { telegram: true })[1]!)).toBe('Вимкнено для всіх сповіщень.');
    expect(columnNote(columns[0]!)).toBeNull();
  });
});

describe('речення', () => {
  it('як прийде вид зараз: режим і канали, з урахуванням головних перемикачів', () => {
    const columns = matrixColumns(prefs, { telegram: true });
    expect(kindSummary(prefs, grades, columns)).toBe('Одразу: у застосунку й у Telegram.');
    const daily = { ...grades, digestMode: 'DAILY' as const };
    expect(kindSummary(prefs, daily, columns)).toBe('Раз на день: у застосунку й у Telegram.');
    const telegramOff = withChannel('TELEGRAM', { enabled: false });
    expect(kindSummary(telegramOff, grades, matrixColumns(telegramOff, { telegram: true }))).toBe('Одразу: у застосунку.');
    expect(kindSummary(prefs, notice, columns)).toBe('Одразу: у Telegram і на пошту.');
    const off = { ...grades, channels: grades.channels.map((c) => ({ ...c, enabled: false })) };
    expect(kindSummary(prefs, off, columns)).toBe('Зараз не надходить.');
    // пошта недоступна на сервері: «на пошту» не обіцяємо
    const down = withChannel('EMAIL', { available: false });
    expect(kindSummary(down, notice, matrixColumns(down, { telegram: true }))).toBe('Одразу: у Telegram.');
  });

  it('тихі години: вимкнено, увімкнено, згадка про термінові лише коли вони є', () => {
    expect(quietHoursSummary({ ...prefs, quietHours: { enabled: false, from: '22:00', to: '07:30' } })).toBe('Сповіщення приходять у будь-який час.');
    expect(quietHoursSummary(prefs)).toBe('З 22:00 до 07:30 сповіщення чекають кінця тихих годин. Термінові, як-от заміни, приходять одразу.');
    expect(quietHoursSummary({ ...prefs, kinds: [grades] })).toBe('З 22:00 до 07:30 сповіщення чекають кінця тихих годин.');
  });

  it('сповіщення після збереження називає результат', () => {
    expect(patchMessage(prefs, { kind: 'STUDENT_GRADES_DIGEST', channel: 'TELEGRAM', enabled: false })).toBe('«Нові оцінки» більше не приходить у Telegram');
    expect(patchMessage(prefs, { kind: 'STUDENT_GRADES_DIGEST', channel: 'INAPP', enabled: true })).toBe('«Нові оцінки» знову приходить у застосунку');
    expect(patchMessage(prefs, { kind: 'STUDENT_GRADES_DIGEST', digestMode: 'DAILY' })).toBe('«Нові оцінки»: раз на день');
    expect(patchMessage(prefs, { channel: 'EMAIL', enabled: false })).toBe('Листи на пошту вимкнено');
    expect(patchMessage(prefs, { channel: 'TELEGRAM', enabled: true })).toBe('Сповіщення в Telegram увімкнено');
    expect(patchMessage(prefs, { quietHours: { enabled: true, from: '23:00', to: '07:00' } })).toBe('Тихі години: 23:00–07:00');
    expect(patchMessage(prefs, { quietHours: { enabled: false, from: '23:00', to: '07:00' } })).toBe('Тихі години вимкнено');
  });
});

describe('«Скасувати»', () => {
  it('зворотна зміна повертає стан до натискання', () => {
    expect(inversePatch(prefs, { kind: 'STUDENT_GRADES_DIGEST', channel: 'TELEGRAM', enabled: false })).toEqual({
      kind: 'STUDENT_GRADES_DIGEST',
      channel: 'TELEGRAM',
      enabled: true,
    });
    expect(inversePatch(prefs, { kind: 'STUDENT_GRADES_DIGEST', digestMode: 'DAILY' })).toEqual({ kind: 'STUDENT_GRADES_DIGEST', digestMode: 'IMMEDIATE' });
    expect(inversePatch(prefs, { channel: 'EMAIL', enabled: false })).toEqual({ channel: 'EMAIL', enabled: true });
    expect(inversePatch(prefs, { quietHours: { enabled: false, from: '22:00', to: '07:30' } })).toEqual({ quietHours: prefs.quietHours });
  });

  it('невідомий вид чи канал — зворотної зміни немає', () => {
    expect(inversePatch(prefs, { kind: 'STUDENT_DEBT', channel: 'INAPP', enabled: false })).toBeNull();
    expect(inversePatch(prefs, { kind: 'SUBSTITUTION_NOTICE', channel: 'INAPP', enabled: false })).toBeNull();
    expect(inversePatch({ ...prefs, channels: [] }, { channel: 'EMAIL', enabled: false })).toBeNull();
  });

  it('повторний вибір того самого нічого не змінює', () => {
    expect(changesSomething(prefs, { kind: 'STUDENT_GRADES_DIGEST', digestMode: 'IMMEDIATE' })).toBe(false);
    expect(changesSomething(prefs, { kind: 'STUDENT_GRADES_DIGEST', digestMode: 'DAILY' })).toBe(true);
    expect(changesSomething(prefs, { kind: 'STUDENT_DEBT', channel: 'INAPP', enabled: false })).toBe(false);
  });
});
