// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { nearestStudyDay, outsideSemester } from './study-days';

// вівторок 1 вересня – субота 26 грудня 2026
const SEMESTER = { startsOn: '2026-09-01', endsOn: '2026-12-26' };

describe('дні поза семестром', () => {
  it('поза семестром — лише коли жоден день проміжку до нього не належить', () => {
    expect(outsideSemester('2027-08-10', '2027-08-10', SEMESTER)).toBe(true);
    expect(outsideSemester('2026-08-31', '2026-08-31', SEMESTER)).toBe(true);
    expect(outsideSemester('2026-09-01', '2026-09-01', SEMESTER)).toBe(false);
    expect(outsideSemester('2026-12-26', '2026-12-26', SEMESTER)).toBe(false);
    // тиждень, у якому семестр починається
    expect(outsideSemester('2026-08-31', '2026-09-05', SEMESTER)).toBe(false);
    expect(outsideSemester('2026-11-09', '2026-11-09', null)).toBe(true);
  });

  it('найближчий навчальний день — будній край семестру', () => {
    expect(nearestStudyDay('2026-08-10', SEMESTER)).toBe('2026-09-01');
    expect(nearestStudyDay('2027-08-10', SEMESTER)).toBe('2026-12-25');
  });
});
