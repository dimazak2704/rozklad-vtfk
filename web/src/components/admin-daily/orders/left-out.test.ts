import { describe, expect, it } from 'vitest';
import { leftOutIsGap, leftOutOf, leftOutText } from './left-out';

/** Число тримається слова нерозривним пробілом: тут важливі лише слова. */
const words = (text: string | null) => text?.replace(/\s/g, ' ') ?? null;

describe('leftOutText', () => {
  it('нічого не лишилось — null', () => {
    expect(leftOutText({ undecided: 0, pending: 0, declined: 0 })).toBeNull();
  });

  it('кожен вид — окремим словом і в правильному числі, найважливіше перше', () => {
    expect(words(leftOutText({ undecided: 3, pending: 1, declined: 1 }))).toBe(
      '3 пари без викладача, 1 пара після відмови, 1 заміна чекає підтвердження',
    );
    expect(words(leftOutText({ undecided: 21, pending: 0, declined: 0 }))).toBe('21 пара без викладача');
    expect(words(leftOutText({ undecided: 0, pending: 0, declined: 5 }))).toBe('5 пар після відмови');
    expect(words(leftOutText({ undecided: 0, pending: 2, declined: 0 }))).toBe('2 заміни чекають підтвердження');
  });

  it('червоне — лише коли є пари без рішення чи відмови', () => {
    expect(leftOutIsGap({ undecided: 1, pending: 0, declined: 0 })).toBe(true);
    expect(leftOutIsGap({ undecided: 0, pending: 0, declined: 1 })).toBe(true);
    expect(leftOutIsGap({ undecided: 0, pending: 3, declined: 0 })).toBe(false);
  });

  it('панель core без нового поля (старий сервер) не ламає попередження', () => {
    expect(leftOutOf({ pending: 1, declined: 0 } as never)).toEqual({ undecided: 0, pending: 1, declined: 0 });
    expect(leftOutOf(undefined)).toEqual({ undecided: 0, pending: 0, declined: 0 });
  });
});
