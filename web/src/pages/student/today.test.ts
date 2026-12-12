import { describe, expect, it } from 'vitest';
import { studentContext } from './today';

describe('рядок контексту під заголовком', () => {
  it('група й підгрупа реченням, без «·»', () => {
    expect(studentContext({ groupCode: '4КІ1', subgroups: [1] })).toBe('4КІ1, 1 підгрупа');
    expect(studentContext({ groupCode: '4КІ1', subgroups: [1, 2] })).toBe('4КІ1, підгрупи 1 і 2');
    expect(studentContext({ groupCode: '4КІ1', subgroups: [1, 2, 3] })).toBe('4КІ1, підгрупи 1, 2 і 3');
    expect(studentContext({ groupCode: '4КІ1', subgroups: [] })).toBe('4КІ1');
  });
});
