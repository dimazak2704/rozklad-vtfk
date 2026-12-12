import { describe, expect, it } from 'vitest';
import { describeDevice, isActiveNow, methodText, outcomeText, sessionsCountText, tokenTtlText, whenText } from './security-model';

describe('назва пристрою з «браузер · система» сервісу входу', () => {
  it.each([
    ['Chrome', 'macOS', 'Chrome у macOS', 'computer'],
    ['Safari', 'iOS', 'Safari на iPhone', 'phone'],
    ['Chrome', 'iOS', 'Chrome на iPhone', 'phone'],
    ['Edge', 'Windows', 'Edge у Windows', 'computer'],
    ['Samsung Internet', 'Android', 'Samsung Internet на Android', 'phone'],
    ['Safari', 'iPadOS', 'Safari на iPad', 'tablet'],
    ['Yandex Browser', 'Linux', 'Яндекс Браузер у Linux', 'computer'],
    ['Telegram', 'Android', 'Telegram на Android', 'phone'],
  ])('%s · %s → %s', (browser, os, label, kind) => {
    expect(describeDevice(browser, os)).toEqual({ label, kind });
  });

  it('чого сервіс не знає — того не вигадуємо', () => {
    expect(describeDevice(null, null)).toEqual({ kind: 'computer', label: 'Невідомий пристрій' });
    expect(describeDevice('  ', undefined)).toEqual({ kind: 'computer', label: 'Невідомий пристрій' });
    expect(describeDevice('Firefox', null)).toEqual({ kind: 'computer', label: 'Firefox' });
    expect(describeDevice(null, 'Windows')).toEqual({ kind: 'computer', label: 'Браузер у Windows' });
    expect(describeDevice(null, 'iOS')).toEqual({ kind: 'phone', label: 'Браузер на iPhone' });
  });
});

describe('коли — людською мовою (час Києва)', () => {
  const now = new Date('2026-12-12T12:00:00Z'); // 14:00 у Києві

  it('щойно, хвилини, години в межах доби', () => {
    expect(whenText('2026-12-12T11:59:40Z', now)).toBe('щойно');
    expect(whenText('2026-12-12T11:48:00Z', now)).toBe('12 хв тому');
    expect(whenText('2026-12-12T09:00:00Z', now)).toBe('3 год тому');
  });

  it('вчора й раніше — дата й час; інший рік — повна дата; погана дата — порожньо', () => {
    expect(whenText('2026-12-11T16:40:00Z', now)).toBe('вчора о 18:40');
    expect(whenText('2026-12-08T07:15:00Z', now)).toBe('08.12 о 09:15');
    expect(whenText('2025-12-08T07:15:00Z', now)).toMatch(/^08\.12\.2025/);
    expect(whenText('не дата', now)).toBe('');
  });

  it('межа доби за Києвом: 00:30 сьогодні — «год тому», а не «вчора»', () => {
    expect(whenText('2026-12-11T22:30:00Z', now)).toBe('13 год тому');
  });

  it('«активна зараз» — остання дія до 5 хв', () => {
    expect(isActiveNow('2026-12-12T11:56:00Z', now)).toBe(true);
    expect(isActiveNow('2026-12-12T11:54:00Z', now)).toBe(false);
    expect(isActiveNow('погано', now)).toBe(false);
  });
});

describe('тексти', () => {
  it('строк токена: хвилини з відповіді сервера; без нього — без числа', () => {
    expect(tokenTtlText(900)).toContain('до 15 хвилин');
    expect(tokenTtlText(60)).toContain('до 1 хвилини');
    expect(tokenTtlText(61)).toContain('до 2 хвилин');
    expect(tokenTtlText(0)).toContain('кілька хвилин');
    expect(tokenTtlText(undefined)).toContain('кілька хвилин');
  });

  it('кількість сесій у знахідному відмінку', () => {
    expect(sessionsCountText(1)).toBe('1 сесію');
    expect(sessionsCountText(2)).toBe('2 сесії');
    expect(sessionsCountText(5)).toBe('5 сесій');
    expect(sessionsCountText(11)).toBe('11 сесій');
    expect(sessionsCountText(12)).toBe('12 сесій');
    expect(sessionsCountText(21)).toBe('21 сесію');
    expect(sessionsCountText(23)).toBe('23 сесії');
  });

  it('спосіб входу', () => {
    expect(methodText('GOOGLE')).toBe('через Google');
    expect(methodText('PASSWORD')).toBe('паролем');
    expect(methodText('PASSWORD_CHANGE')).toBeNull();
    expect(methodText(null)).toBeNull();
  });

  it('результат спроби входу', () => {
    expect(outcomeText('SUCCESS')).toBeNull();
    expect(outcomeText('LOCKED')).toBe('спроби призупинено');
    expect(outcomeText('THROTTLED')).toBe('спроби призупинено');
    expect(outcomeText('BAD_CREDENTIALS')).toBe('невдала спроба');
    expect(outcomeText('DOMAIN_MISMATCH')).toBe('невдала спроба');
  });
});
