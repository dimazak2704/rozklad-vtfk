import { describe, expect, it } from 'vitest';
import type { MembershipDto, SubgroupAssignmentDto } from '@/api/types';
import { actionsFor, membershipEnd, membershipStart, needsGroup, newestFirst, subgroupOn } from './labels';

const group = { id: 'g1', code: '4КІ1', course: 4 };
const row = (over: Partial<SubgroupAssignmentDto>): SubgroupAssignmentDto => ({
  id: crypto.randomUUID(),
  studentId: 's1',
  semesterId: 'sem',
  group,
  discipline: null,
  subgroupNumber: 1,
  validFrom: '2026-09-01',
  validTo: null,
  ...over,
});

describe('дії з навчанням за станом', () => {
  it('пропонує лише можливі зміни', () => {
    expect(actionsFor('STUDYING')).toEqual(['TRANSFER', 'LEAVE', 'EXPEL']);
    expect(actionsFor('ACADEMIC_LEAVE')).toEqual(['RETURN']);
    expect(actionsFor('EXPELLED')).toEqual(['RETURN']);
    expect(actionsFor('NOT_ENROLLED')).toEqual(['ENROLL']);
    expect(actionsFor('GRADUATED')).toEqual([]);
    expect(['ENROLL', 'TRANSFER', 'RETURN', 'LEAVE', 'EXPEL'].map((a) => needsGroup(a as never))).toEqual([true, true, true, false, false]);
  });
});

describe('рядки історії навчання', () => {
  const span: MembershipDto = {
    id: 'm',
    group,
    validFrom: '2026-10-05',
    validTo: '2026-11-01',
    reason: 'TRANSFER',
    endReason: 'LEAVE',
    orderRef: '№ 214-к',
    endOrderRef: null,
  };
  it('початок і кінець періоду словами, з наказом', () => {
    expect(membershipStart(span)).toBe('з 05.10.2026 · переведення, наказ № 214-к');
    expect(membershipEnd(span)).toBe('по 01.11.2026 · академвідпустка');
    expect(membershipEnd({ ...span, validTo: null, endReason: null })).toBeNull();
  });
  it('новіші — першими', () => {
    expect(newestFirst([{ validFrom: '2026-09-01' }, { validFrom: '2026-10-05' }]).map((r) => r.validFrom)).toEqual(['2026-10-05', '2026-09-01']);
  });
});

describe('підгрупа на дату', () => {
  const rows = [
    row({ subgroupNumber: 2, validTo: '2026-10-11' }),
    row({ subgroupNumber: 1, validFrom: '2026-10-12' }),
    row({ subgroupNumber: 2, discipline: { id: 'd1', shortName: 'СТП', name: 'СТП', color: null }, validFrom: '2026-11-01' }),
  ];
  it('типовий поділ з історією', () => {
    expect(subgroupOn(rows, 's1', null, '2026-10-01')).toBe(2);
    expect(subgroupOn(rows, 's1', null, '2026-10-12')).toBe(1);
    expect(subgroupOn(rows, 's2', null, '2026-10-12')).toBeNull();
  });
  it('рядок дисципліни перемагає типовий лише для неї і лише з його дати', () => {
    expect(subgroupOn(rows, 's1', 'd1', '2026-11-05')).toBe(2);
    expect(subgroupOn(rows, 's1', 'd1', '2026-10-20')).toBe(1);
    expect(subgroupOn(rows, 's1', 'd2', '2026-11-05')).toBe(1);
    expect(subgroupOn(rows, 's1', null, '2026-11-05')).toBe(1);
  });
});
