/**
 * Exact fractions for the rating calculator. The server computes with unrounded BigDecimal (DEC-13); a float
 * would turn 0.4 + 0.2 into 0.6000000000000001 and a place on the list could flip on the last digit. A fraction
 * of two BigInts keeps every step exact; only the display rounds (HALF_UP, like BigDecimal.setScale).
 */
export interface Fraction {
  readonly n: bigint;
  /** Always positive. */
  readonly d: bigint;
}

const abs = (value: bigint) => (value < 0n ? -value : value);

function gcd(a: bigint, b: bigint): bigint {
  let x = abs(a);
  let y = abs(b);
  while (y !== 0n) [x, y] = [y, x % y];
  return x === 0n ? 1n : x;
}

export function fraction(n: bigint, d: bigint = 1n): Fraction {
  if (d === 0n) throw new RangeError('Ділення на нуль');
  const sign = d < 0n ? -1n : 1n;
  const g = gcd(n, d);
  return { n: (sign * n) / g, d: (sign * d) / g };
}

export const ZERO = fraction(0n);

const DECIMAL = /^(-?)(\d+)(?:[.,](\d+))?$/;

/**
 * A decimal from a JSON number or a string («0,4», «0.4», «12»). Numbers go through their shortest decimal
 * form, so 0.1 is exactly 1/10 and not the binary double behind it.
 *
 * @throws RangeError for anything that is not a plain decimal
 */
export function parseDecimal(value: number | string): Fraction {
  const text = typeof value === 'number' ? numberText(value) : value.trim();
  const match = DECIMAL.exec(text);
  if (!match) throw new RangeError(`«${String(value)}» — не число`);
  const [, sign = '', whole = '0', part = ''] = match;
  const n = BigInt(`${sign}${whole}${part}`);
  return fraction(n, 10n ** BigInt(part.length));
}

function numberText(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError(`«${value}» — не число`);
  const text = String(value);
  // 1e-7 and the like: fixed notation with enough digits for a coefficient or a grade
  return /e/i.test(text) ? value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '') : text;
}

export const add = (a: Fraction, b: Fraction) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Fraction, b: Fraction) => fraction(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Fraction, b: Fraction) => fraction(a.n * b.n, a.d * b.d);
export const div = (a: Fraction, b: Fraction) => fraction(a.n * b.d, a.d * b.n);
export const cmp = (a: Fraction, b: Fraction) => {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left === right ? 0 : left < right ? -1 : 1;
};
export const min = (a: Fraction, b: Fraction) => (cmp(a, b) <= 0 ? a : b);
export const max = (a: Fraction, b: Fraction) => (cmp(a, b) >= 0 ? a : b);
export const isZero = (a: Fraction) => a.n === 0n;

/** Whole part rounded down (toward −∞), like BigDecimal FLOOR. */
export function floor(a: Fraction): bigint {
  const q = a.n / a.d;
  return a.n < 0n && q * a.d !== a.n ? q - 1n : q;
}

/** Whole part rounded up (toward +∞), like BigDecimal CEILING. */
export function ceil(a: Fraction): bigint {
  return -floor(fraction(-a.n, a.d));
}

/**
 * A fixed-point string with `scale` digits after the point, HALF_UP (away from zero on .5), like
 * `BigDecimal.setScale(scale, RoundingMode.HALF_UP).toPlainString()`.
 */
export function toFixed(a: Fraction, scale: number): string {
  const factor = 10n ** BigInt(scale);
  const scaled = abs(a.n) * factor;
  let units = scaled / a.d;
  if ((scaled % a.d) * 2n >= a.d) units += 1n;
  const negative = a.n < 0n && units !== 0n;
  const digits = units.toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const part = scale > 0 ? `.${digits.slice(digits.length - scale)}` : '';
  return `${negative ? '-' : ''}${whole}${part}`;
}

/**
 * For people: up to `maxScale` digits, trailing zeros dropped, Ukrainian comma (79,2 · 78 · 69,43). The rating
 * list writes scores with two digits; the explanation line shows the same.
 */
export function formatDecimal(a: Fraction, maxScale = 2): string {
  const fixed = toFixed(a, maxScale);
  const trimmed = fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
  return trimmed.replace('.', ',').replace('-', '−');
}

/** A JS number for sliders and inputs (display only, never for the score itself). */
export const toNumber = (a: Fraction) => Number(a.n) / Number(a.d);
