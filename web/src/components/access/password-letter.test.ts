import { describe, expect, it } from 'vitest';
import { passwordLetterBody, passwordLetterHref } from './password-letter';

const link = { url: 'https://rozklad.test/password/tok-en_1', expiresAt: '2026-12-08T10:00:00Z' };

describe('лист із посиланням для пароля', () => {
  it('називає логін, якщо він є, і містить посилання', () => {
    const body = passwordLetterBody({ username: 'krentsin' }, link);
    expect(body).toContain(link.url);
    expect(body).toContain('Ваш логін: krentsin.');
    expect(body).toContain('спрацює один раз');
  });

  it('без логіна каже, що його вибирають за посиланням', () => {
    expect(passwordLetterBody({ username: null }, link)).toContain('Логін ви виберете самі');
  });

  it('mailto: адреса з «@», тема й текст закодовані', () => {
    const href = passwordLetterHref({ email: 'a.b+x@vtc.vn.ua', username: null }, link);
    expect(href.startsWith('mailto:a.b%2Bx@vtc.vn.ua?subject=')).toBe(true);
    const params = new URLSearchParams(href.slice(href.indexOf('?') + 1));
    expect(params.get('subject')).toBe('Доступ до «Розкладу ВТФК»');
    expect(params.get('body')).toContain(link.url);
    expect(href).not.toContain(' ');
  });
});
