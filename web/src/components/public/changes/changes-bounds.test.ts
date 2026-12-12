import { describe, expect, it } from 'vitest';
import { changesBounds } from './changes-bounds';

const base = { home: '2026-12-03', following: '2026-12-04', historyFrom: null, publishedFrom: '2026-09-01', publishedUntil: '2026-12-03' };

describe('changesBounds', () => {
  it('персонал: від першого до останнього розпорядження, але завтра відкрите завжди', () => {
    expect(changesBounds(base)).toEqual({ min: '2026-09-01', max: '2026-12-04', guestLimited: false });
  });

  it('розпорядження наперед — межа там, де останнє', () => {
    expect(changesBounds({ ...base, publishedUntil: '2026-12-21' }).max).toBe('2026-12-21');
  });

  it('гість: межа архіву пізніша за перше розпорядження — вона й діє, з підказкою', () => {
    expect(changesBounds({ ...base, historyFrom: '2026-11-26' })).toEqual({ min: '2026-11-26', max: '2026-12-04', guestLimited: true });
  });

  it('гість: перше розпорядження пізніше за межу архіву — без підказки про персонал', () => {
    expect(changesBounds({ ...base, historyFrom: '2026-11-26', publishedFrom: '2026-12-01' })).toEqual({
      min: '2026-12-01',
      max: '2026-12-04',
      guestLimited: false,
    });
  });

  it('нічого не опубліковано — лише сьогодні й завтра', () => {
    expect(changesBounds({ ...base, publishedFrom: null, publishedUntil: null })).toEqual({ min: '2026-12-03', max: '2026-12-04', guestLimited: false });
  });

  it('перше розпорядження пізніше за сьогодні — сьогодні однаково відкрите', () => {
    expect(changesBounds({ ...base, publishedFrom: '2026-12-07', publishedUntil: '2026-12-07' })).toEqual({
      min: '2026-12-03',
      max: '2026-12-07',
      guestLimited: false,
    });
  });

  it('старіший core без полів — обмежує лише архів гостя', () => {
    expect(changesBounds({ ...base, publishedFrom: undefined, publishedUntil: undefined })).toEqual({ min: null, max: null, guestLimited: false });
    expect(changesBounds({ ...base, historyFrom: '2026-11-26', publishedFrom: undefined, publishedUntil: undefined })).toEqual({
      min: '2026-11-26',
      max: null,
      guestLimited: true,
    });
  });
});
