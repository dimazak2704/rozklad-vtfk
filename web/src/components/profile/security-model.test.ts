import { describe, expect, it } from 'vitest';
import { describeDevice, isActiveNow, methodText, sessionsCountText, tokenTtlText, whenText } from './security-model';

describe('назва пристрою за User-Agent', () => {
  it.each([
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Chrome у macOS', 'computer'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'Safari на iPhone', 'phone'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1', 'Chrome на iPhone', 'phone'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0', 'Edge у Windows', 'computer'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox у Windows', 'computer'],
    ['Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36', 'Samsung Internet на Android', 'phone'],
    ['Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Chrome на Android', 'tablet'],
    ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Safari на iPad', 'tablet'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 OPR/115.0', 'Opera у Linux', 'computer'],
  ])('%s → %s', (ua, label, kind) => {
    expect(describeDevice(ua)).toEqual({ label, kind });
  });

  it('порожній чи незнайомий User-Agent — без вигадок', () => {
    expect(describeDevice(null)).toEqual({ kind: 'computer', label: 'Невідомий пристрій' });
    expect(describeDevice('   ')).toEqual({ kind: 'computer', label: 'Невідомий пристрій' });
    expect(describeDevice('curl/8.4.0')).toEqual({ kind: 'computer', label: 'Невідомий браузер' });
    expect(describeDevice('SomeApp (Windows NT 10.0)')).toEqual({ kind: 'computer', label: 'Браузер у Windows' });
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
    expect(methodText('CLAIM')).toBe('за кодом доступу');
    expect(methodText(null)).toBeNull();
  });
});
