import { describe, expect, it } from 'vitest';
import type { CalendarPeriod } from '@/api/calendar';
import { isLightColor } from './kind-color';
import { sortKinds } from './labels';
import { composeOrderNoteMissing, T_SUSPEND, type NoteInput } from './notes';
import { periodDefaults, periodSchemaFor } from './period-form';
import { audienceSummary, overlapMessage, periodOverlaps } from './periods';

const groups = [
  { id: 'a', code: '4КІ1', course: 4 },
  { id: 'b', code: '4КІ2', course: 4 },
  { id: 'c', code: '3ВЕ', course: 3 },
];

const ns = {
  id: 'ns',
  title: 'Основи національного спротиву',
  startsOn: '2026-11-30',
  endsOn: '2026-12-11',
  scope: 'GROUPS',
  courses: null,
  groupIds: ['b'],
  groups: [groups[1]],
  kind: 'PRACTICE',
  periodKind: { id: 'k', code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' },
} as unknown as CalendarPeriod;

describe('кого стосується: підсумок вибору', () => {
  it('розгортає вибір у групи', () => {
    expect(audienceSummary({ scope: 'ALL', courses: [], groupIds: [] }, groups)).toBe('Усі 3\u00a0групи коледжу');
    expect(audienceSummary({ scope: 'COURSES', courses: [4], groupIds: [] }, groups)).toBe('4 курс — 2\u00a0групи');
    expect(audienceSummary({ scope: 'COURSES', courses: [4, 3], groupIds: [] }, groups)).toBe('3\u00a0групи: 3 курс — 1, 4 курс — 2');
    expect(audienceSummary({ scope: 'COURSES', courses: [1], groupIds: [] }, groups)).toBe('1 курс — активних груп немає');
    expect(audienceSummary({ scope: 'COURSES', courses: [], groupIds: [] }, groups)).toBeNull();
    expect(audienceSummary({ scope: 'ALL', courses: [], groupIds: [] }, [])).toBeNull();
  });

  it('перелік, що збирає весь курс, радить вибрати курс', () => {
    expect(audienceSummary({ scope: 'GROUPS', courses: [], groupIds: ['a', 'b'] }, groups)).toBe(
      'Це весь 4 курс — простіше вибрати «Курси»: нові групи курсу теж потраплять у період',
    );
    expect(audienceSummary({ scope: 'GROUPS', courses: [], groupIds: ['a', 'c'] }, groups)).toBeNull();
  });
});

describe('накладання періодів', () => {
  const draft = { scope: 'GROUPS' as const, courses: [], groupIds: ['a', 'b'], effect: 'SUSPEND' as const, startsOn: '2026-12-07', endsOn: '2026-12-18' };

  it('той самий ефект у тих самих групах на ті самі дні — попередження зі спільними групами', () => {
    const found = periodOverlaps(draft, [ns], groups);
    expect(found).toEqual([{ period: ns, codes: ['4КІ2'] }]);
    expect(overlapMessage(found[0] as (typeof found)[number])).toBe('4КІ2 у ці дати вже має НС «Основи національного спротиву» (30.11–11.12)');
    // курс охоплює групу періоду
    expect(periodOverlaps({ ...draft, scope: 'COURSES', courses: [4], groupIds: [] }, [ns], groups)).toHaveLength(1);
  });

  it('інші дати, інші групи, інший ефект, сам період чи «лише позначка» — без попередження', () => {
    expect(periodOverlaps({ ...draft, startsOn: '2026-12-14', endsOn: '2026-12-18' }, [ns], groups)).toEqual([]);
    expect(periodOverlaps({ ...draft, groupIds: ['a'] }, [ns], groups)).toEqual([]);
    expect(periodOverlaps({ ...draft, effect: 'DAY_OFF' }, [ns], groups)).toEqual([]);
    expect(periodOverlaps({ ...draft, effect: 'INFO' }, [ns], groups)).toEqual([]);
    expect(periodOverlaps({ ...draft, id: 'ns' }, [ns], groups)).toEqual([]);
    expect(periodOverlaps({ ...draft, startsOn: '' }, [ns], groups)).toEqual([]);
  });

  it('обидва для всіх груп — «Усі групи»', () => {
    const all = { ...ns, id: 'x', scope: 'ALL', groupIds: null, groups: [] } as unknown as CalendarPeriod;
    const found = periodOverlaps({ ...draft, scope: 'ALL' }, [all], groups);
    expect(found[0]?.codes).toEqual([]);
    expect(overlapMessage(found[0] as (typeof found)[number])).toMatch(/^Усі групи у ці дати вже мають НС/);
  });
});

describe('примітка: чого бракує для «Скласти з полів»', () => {
  const input: NoteInput = {
    template: T_SUSPEND,
    kindName: 'Практика',
    title: '',
    startsOn: '',
    endsOn: '',
    scope: 'GROUPS',
    courses: [],
    groupCodes: [],
    studyMode: null,
    roomName: null,
  };

  it('називає порожні обовʼязкові поля, а необовʼязкову аудиторію — ні', () => {
    expect(composeOrderNoteMissing(input)).toEqual(['дати', 'групи', 'назву']);
    expect(composeOrderNoteMissing({ ...input, scope: 'COURSES' })).toEqual(['дати', 'курси', 'назву']);
    expect(composeOrderNoteMissing({ ...input, title: 'НП', startsOn: '2026-12-01', endsOn: '2026-12-05', groupCodes: ['4КІ1'] })).toEqual([]);
    expect(composeOrderNoteMissing({ ...input, template: '{хто} {режим}', groupCodes: ['4КІ1'], startsOn: '2026-12-01', endsOn: '2026-12-02' })).toEqual([
      'форму навчання',
    ]);
  });
});

describe('межі семестру у формі періоду', () => {
  const schema = periodSchemaFor({ startsOn: '2026-09-01', endsOn: '2026-12-30' });
  const valid = { ...periodDefaults(null, undefined), kindId: 'k', title: 'Практика', startsOn: '2026-12-01', endsOn: '2026-12-05', scope: 'ALL' as const };

  it('дата поза семестром — помилка словами сервера', () => {
    expect(schema.safeParse(valid).success).toBe(true);
    const result = schema.safeParse({ ...valid, endsOn: '2027-01-08' });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([expect.objectContaining({ path: ['endsOn'], message: 'Період має бути в межах семестру (01.09.2026–30.12.2026)' })]);
    expect(schema.safeParse({ ...valid, startsOn: '2026-08-31' }).error?.issues[0]?.path).toEqual(['startsOn']);
  });
});

describe('види періодів', () => {
  it('сортуються за ефектом, а в ефекті — за позицією', () => {
    const kind = (code: string, effect: string, position: number) => ({ code, effect, position }) as never;
    expect(sortKinds([kind('Р', 'INFO', 1), kind('НС', 'SUSPEND', 9), kind('К', 'DAY_OFF', 5), kind('НП', 'SUSPEND', 2)]).map((k: { code: string }) => k.code)).toEqual([
      'К',
      'НП',
      'НС',
      'Р',
    ]);
  });

  it('дуже світлі кольори графіка розпізнаються, щоб дати крапці темнішу рамку', () => {
    expect(isLightColor('#FFFFCC')).toBe(true);
    expect(isLightColor('#CCFFCC')).toBe(true);
    expect(isLightColor('#33CCCC')).toBe(false);
    expect(isLightColor('nonsense')).toBe(false);
  });
});
