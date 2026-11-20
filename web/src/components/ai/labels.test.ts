import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { aiErrorText } from './labels';

const problem = (status: number, code?: string, detail?: string) => new ApiError({ status, code, detail });

describe('пояснення відмов ШІ', () => {
  it.each([
    ['AI_DISABLED', 503, false],
    ['AI_BUDGET_EXCEEDED', 429, false],
    ['AI_PAYLOAD_REJECTED', 422, false],
    ['AI_ANSWER_INVALID', 502, true],
    ['AI_UNAVAILABLE', 503, true],
  ])('%s → своє речення, повтор: %s', (code, status, retry) => {
    const text = aiErrorText(problem(status, code));
    expect(text.retry).toBe(retry);
    expect(text.message).not.toBe('');
  });

  it('персональні дані в запиті: пояснює, що запит зупинено, і не пропонує повтору', () => {
    expect(aiErrorText(problem(422, 'AI_PAYLOAD_REJECTED')).message).toMatch(/персональні дані/);
  });

  it('мережа — про зʼєднання з повтором; таймаут — «не відповідає»', () => {
    expect(aiErrorText(new ApiError({ status: 0, kind: 'network' }))).toEqual({
      message: 'Немає звʼязку із сервером. Перевірте зʼєднання і спробуйте ще раз.',
      retry: true,
    });
    expect(aiErrorText(new ApiError({ status: 0, kind: 'timeout' })).message).toMatch(/не відповідає/);
  });

  it('невідомий код: текст сервера; повтор лише для збоїв сервера', () => {
    expect(aiErrorText(problem(400, 'SOMETHING', 'Перевірте запит.'))).toEqual({ message: 'Перевірте запит.', retry: false });
    expect(aiErrorText(problem(500)).retry).toBe(true);
  });

  it('не ApiError — загальне речення з повтором', () => {
    expect(aiErrorText(new Error('boom'))).toEqual({ message: 'Не вдалося отримати пропозицію ШІ. Спробуйте ще раз.', retry: true });
  });
});
