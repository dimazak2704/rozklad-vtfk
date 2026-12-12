import { describe, expect, it } from 'vitest';
import { hiddenErrorMessage, TEACHER_ERROR_ALIASES } from './form-errors';

describe('помилки форми навантаження, яких не видно біля полів', () => {
  it('вкладена помилка викладача підгрупи стає текстом над формою', () => {
    expect(hiddenErrorMessage({ teachers: { 0: { type: 'invalid_type', message: 'Невірне значення' } } })).toBe(
      'Перевірте поле «Викладач»: Невірне значення',
    );
  });

  it('помилки, показані біля полів, не дублюються', () => {
    expect(hiddenErrorMessage({ groupId: { type: 'too_small', message: 'Оберіть групу' } })).toBeNull();
    expect(hiddenErrorMessage({ teachers: { type: 'custom', message: 'Вкажіть викладача хоча б для однієї підгрупи' } })).toBeNull();
    expect(hiddenErrorMessage({ controlForm: { type: 'invalid_value', message: 'Невідома форма' } })).toBe(
      'Перевірте поле «Форма контролю»: Невідома форма',
    );
  });

  it('помилки сервера будь-якого викладача — під блоком викладачів', () => {
    expect(TEACHER_ERROR_ALIASES['teachers[1].subgroup']).toBe('teachers');
    expect(TEACHER_ERROR_ALIASES['teachers[0].teacherId']).toBe('teachers');
  });
});
