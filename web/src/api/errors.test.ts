import { describe, expect, it } from 'vitest';
import { ApiError, onlyWarnings, withConflicts } from './errors';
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

describe('withConflicts', () => {
  const refused = (messages: string[]) =>
    new ApiError({ status: 409, detail: 'Зміна створює конфлікти в розкладі', conflicts: messages.map((message) => ({ ...busy, message })) });

  it('кожен конфлікт — окреме речення, навіть коли сервер не поставив крапки', () => {
    expect(withConflicts(refused(['Аудиторія 304 зайнята на 2 парі: група 4КІ2', 'Викладач Прокопчук О.В. відсутній.']))).toBe(
      'Зміна створює конфлікти в розкладі. Аудиторія 304 зайнята на 2 парі: група 4КІ2. Викладач Прокопчук О.В. відсутній.',
    );
  });

  it('перші три й скільки ще; без конфліктів — саме повідомлення', () => {
    expect(withConflicts(refused(['А', 'Б', 'В', 'Г', 'Ґ']))).toBe('Зміна створює конфлікти в розкладі. А. Б. В. І ще 2.');
    expect(withConflicts(refused([]))).toBe('Зміна створює конфлікти в розкладі');
  });
});

describe('відомі коди відмов', () => {
  it('ABSENCE_MISMATCH — про пару, а не про викладача: core відмовляє і за датою чи номером пари', () => {
    expect(new ApiError({ status: 422, code: 'ABSENCE_MISMATCH', detail: 'x' }).message).toBe('Ця відсутність не стосується вибраної пари.');
  });

  it('ABSENCE_IN_PAST підходить і до відсутності, що почалася вчора, а не лише до тієї, що минула', () => {
    expect(new ApiError({ status: 422, code: 'ABSENCE_IN_PAST', detail: 'x' }).message).toBe(
      'Повідомити можна про відсутність із сьогодні або пізніше. Про минулі дні скажіть диспетчеру.',
    );
  });
});
