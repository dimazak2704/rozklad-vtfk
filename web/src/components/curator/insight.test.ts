import { describe, expect, it } from 'vitest';
import type { StudentRiskDto } from '@/api/curator';
import { filterStudents, formatAverage, isLowAverage, labelTone, parseFilter } from './insight';

const row = (fullName: string, atRisk: boolean, rules: StudentRiskDto['reasons'][number]['rule'][] = []): StudentRiskDto => ({
  student: { id: fullName, shortName: fullName.split(' ')[0] ?? fullName, fullName },
  active: true,
  atRisk,
  reasons: rules.map((rule) => ({ rule, discipline: null, value: 1, threshold: 1, text: rule })),
  measuredHours: 0,
  level: 'OK',
  noteCount: 0,
  labels: [],
});

describe('curator insight helpers', () => {
  it('formats averages with a decimal comma and a dash for none', () => {
    expect(formatAverage(4.256)).toBe('4,26');
    expect(formatAverage(3, 1)).toBe('3,0');
    expect(formatAverage(null)).toBe('—');
    expect(formatAverage(Number.NaN)).toBe('—');
  });

  it('parses only known filters', () => {
    expect(parseFilter('risk')).toBe('risk');
    expect(parseFilter('TWOS')).toBe('TWOS');
    expect(parseFilter('twos')).toBe('all');
    expect(parseFilter(null)).toBe('all');
  });

  it('filters by risk, by rule and by name ignoring case and apostrophes', () => {
    const rows = [row('Петренко Олег', true, ['TWOS']), row("Мар'янчук Ірина", true, ['ABSENCES']), row('Коваль Андрій', false)];
    expect(filterStudents(rows, 'all', '').map((r) => r.student.fullName)).toHaveLength(3);
    expect(filterStudents(rows, 'risk', '')).toHaveLength(2);
    expect(filterStudents(rows, 'ABSENCES', '').map((r) => r.student.fullName)).toEqual(["Мар'янчук Ірина"]);
    expect(filterStudents(rows, 'all', 'марʼян')).toHaveLength(1);
    expect(filterStudents(rows, 'risk', 'коваль')).toHaveLength(0);
  });

  it('maps colour tokens to badge tones and flags low averages strictly below', () => {
    expect(labelTone('room')).toBe('room');
    expect(labelTone('purple')).toBe('neutral');
    expect(labelTone(null)).toBe('neutral');
    expect(isLowAverage(2.99, 3)).toBe(true);
    expect(isLowAverage(3, 3)).toBe(false);
    expect(isLowAverage(null, 3)).toBe(false);
  });
});
