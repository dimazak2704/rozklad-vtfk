import { describe, expect, it } from 'vitest';
import { add, ceil, cmp, div, floor, formatDecimal, fraction, mul, parseDecimal, sub, toFixed, toNumber } from './decimal';

describe('decimal', () => {
  it('parses numbers and strings exactly, with a comma or a point', () => {
    expect(parseDecimal(0.1)).toEqual(fraction(1n, 10n));
    expect(parseDecimal('0,4')).toEqual(fraction(2n, 5n));
    expect(parseDecimal(' 12 ')).toEqual(fraction(12n));
    expect(parseDecimal('-1.50')).toEqual(fraction(-3n, 2n));
    expect(parseDecimal(1e-7)).toEqual(fraction(1n, 10_000_000n));
  });

  it('rejects anything that is not a plain decimal', () => {
    for (const bad of ['', 'abc', '1,2,3', '1e3', '.5']) expect(() => parseDecimal(bad)).toThrow(RangeError);
    expect(() => parseDecimal(Number.NaN)).toThrow(RangeError);
    expect(() => parseDecimal(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => fraction(1n, 0n)).toThrow(RangeError);
  });

  it('adds without float drift', () => {
    expect(toFixed(add(parseDecimal(0.4), parseDecimal(0.2)), 20)).toBe('0.60000000000000000000');
    expect(cmp(add(parseDecimal('0.1'), parseDecimal('0.2')), parseDecimal('0.3'))).toBe(0);
    expect(toFixed(sub(fraction(1n), parseDecimal('0.9')), 1)).toBe('0.1');
    expect(toFixed(mul(parseDecimal('0.6'), fraction(5n)), 0)).toBe('3');
  });

  it('rounds HALF_UP away from zero like BigDecimal', () => {
    expect(toFixed(parseDecimal('2.345'), 2)).toBe('2.35');
    expect(toFixed(parseDecimal('-2.345'), 2)).toBe('-2.35');
    expect(toFixed(parseDecimal('-0.004'), 2)).toBe('0.00');
    expect(toFixed(div(fraction(2n), fraction(3n)), 4)).toBe('0.6667');
    expect(toFixed(fraction(7n), 0)).toBe('7');
  });

  it('floors and ceils toward the right infinity', () => {
    expect(floor(parseDecimal('17.6'))).toBe(17n);
    expect(floor(parseDecimal('-0.5'))).toBe(-1n);
    expect(ceil(parseDecimal('4.1'))).toBe(5n);
    expect(ceil(parseDecimal('-4.9'))).toBe(-4n);
    expect(ceil(fraction(4n))).toBe(4n);
  });

  it('formats for people with a comma and no trailing zeros', () => {
    expect(formatDecimal(parseDecimal('79.20'))).toBe('79,2');
    expect(formatDecimal(fraction(78n))).toBe('78');
    expect(formatDecimal(div(fraction(486n), fraction(7n)))).toBe('69,43');
    expect(formatDecimal(parseDecimal('-1.5'))).toBe('−1,5');
    expect(toNumber(parseDecimal('0.25'))).toBe(0.25);
  });
});
