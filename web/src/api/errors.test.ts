import { describe, expect, it } from 'vitest';
import { ApiError, onlyWarnings } from './errors';
import type { Conflict } from './types';

const tooSmall: Conflict = {
  kind: 'CAPACITY',
  severity: 'SOFT',
  message: 'Аудиторія 304 розрахована на 10 місць, а в групі 4КІ1 — 25 студентів',
  lessonIds: [],
  date: '2026-10-19',
  pair: 2,
};
const busy: Conflict = { ...tooSmall, kind: 'ROOM', severity: 'HARD', message: 'Аудиторія 304 зайнята на 2 парі: група 4КІ2' };

describe('onlyWarnings', () => {
  it('409 лише з мʼякими конфліктами — їх можна прийняти', () => {
    expect(onlyWarnings(new ApiError({ status: 409, conflicts: [tooSmall] }))).toEqual([tooSmall]);
  });

  it('жорсткий конфлікт поруч, 409 без конфліктів чи інша помилка — нічого приймати', () => {
    expect(onlyWarnings(new ApiError({ status: 409, conflicts: [tooSmall, busy] }))).toBeNull();
    expect(onlyWarnings(new ApiError({ status: 409, detail: 'Для цього заняття вже є рішення' }))).toBeNull();
    expect(onlyWarnings(new ApiError({ status: 400, conflicts: [tooSmall] }))).toBeNull();
    expect(onlyWarnings(new Error('boom'))).toBeNull();
  });
});
