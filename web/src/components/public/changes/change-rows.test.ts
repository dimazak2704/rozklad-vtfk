import { describe, expect, it } from 'vitest';
import type { ChangeView } from '@/api/types';
import { changeRowText, isJoinRow, movedPairHints, SCHEDULED_LESSON_TITLE, shownRowType, sortByPair, splitTeacherText } from './change-rows';
import { filterChangeGroups, myTargets, type ChangeGroup } from './changes-filter';

const row = (patch: Partial<ChangeView>): ChangeView => ({
  pairLabel: '1',
  rowType: 'REPLACEMENT',
  from: { discipline: 'ФК', teacher: 'Феліксов' },
  to: { discipline: 'ФіА', teacher: 'Грабенко' },
  reasonText: null,
  room: '408',
  subgroupNote: null,
  ...patch,
});

describe('рядок публічних змін', () => {
  it('заміна: нове заняття головним, старе — закресленим', () => {
    expect(changeRowText(row({}))).toEqual({ title: 'ФіА, Грабенко', old: 'ФК, Феліксов', oldRoom: null });
  });

  it('додаткова пара: позначку «ДОДАТКОВО» з розпорядження не показуємо як «було»', () => {
    const additional = row({ rowType: 'ADDITIONAL', from: { discipline: 'ДОДАТКОВО', teacher: null }, to: { discipline: 'БіЕ', teacher: 'Кучер' } });
    expect(changeRowText(additional)).toEqual({ title: 'БіЕ, Кучер', old: null, oldRoom: null });
    // та сама позначка в рядку іншого типу (старий імпорт) теж не «було»
    expect(changeRowText({ ...additional, rowType: 'REPLACEMENT' }).old).toBeNull();
  });

  it('зміна аудиторії без знімка заняття — «Пара за розкладом», а не «—»; зі знімком — саме заняття', () => {
    const bare = row({ rowType: 'ROOM_CHANGE', from: { discipline: null, teacher: null }, to: { discipline: null, teacher: null }, room: '404' });
    expect(changeRowText(bare)).toEqual({ title: SCHEDULED_LESSON_TITLE, old: null, oldRoom: null });
    expect(changeRowText({ ...bare, from: { discipline: 'БіЕ', teacher: 'Кучер' } })).toEqual({ title: 'БіЕ, Кучер', old: null, oldRoom: null });
    // core називає заняття й стару аудиторію: рядок читається як на сторінці групи
    expect(changeRowText({ ...bare, from: { discipline: 'БіЕ', teacher: 'Кучер' }, previousRoom: '406' })).toEqual({ title: 'БіЕ, Кучер', old: null, oldRoom: '406' });
    expect(changeRowText({ ...bare, previousRoom: '404' }).oldRoom).toBeNull();
  });

  it('скасування: головним — те, що було', () => {
    const cancel = row({ rowType: 'CANCELLATION', from: { discipline: 'ФіА', teacher: 'Грабенко' }, to: { discipline: 'Пари не буде', teacher: null } });
    expect(changeRowText(cancel)).toEqual({ title: 'ФіА, Грабенко', old: null, oldRoom: null });
  });

  it('«Вичитано» без нового заняття — як скасування, з новим — як заміна', () => {
    const gone = row({ rowType: 'FINISHED', to: { discipline: null, teacher: null }, room: null, reasonText: 'Вичит.' });
    expect(shownRowType(gone)).toBe('CANCELLATION');
    expect(changeRowText(gone)).toEqual({ title: 'ФК, Феліксов', old: null, oldRoom: null });
    const replaced = row({ rowType: 'FINISHED', reasonText: 'Вичит.' });
    expect(shownRowType(replaced)).toBe('REPLACEMENT');
    expect(changeRowText(replaced)).toEqual({ title: 'ФіА, Грабенко', old: 'ФК, Феліксов', oldRoom: null });
  });

  it('«За розкладом»: позначка розпорядження — не заняття; назвав рядок заняття — головним воно', () => {
    const nothing = { discipline: null, teacher: null };
    const bare = row({ rowType: 'AS_SCHEDULED', from: { discipline: 'За розкладом', teacher: null }, to: nothing, room: null });
    expect(changeRowText(bare)).toEqual({ title: SCHEDULED_LESSON_TITLE, old: null, oldRoom: null });
    expect(changeRowText({ ...bare, from: nothing }).title).toBe(SCHEDULED_LESSON_TITLE);
    expect(changeRowText({ ...bare, from: { discipline: 'ФіА', teacher: 'Грабенко' } }).title).toBe('ФіА, Грабенко');
  });

  it('рядки групи — за порядком пар, підгрупи після всієї групи, однакові — як у документі', () => {
    const items = [
      row({ pairLabel: '1' }),
      row({ pairLabel: '2', rowType: 'CANCELLATION' }),
      row({ pairLabel: '5', rowType: 'ADDITIONAL' }),
      row({ pairLabel: '4', rowType: 'ROOM_CHANGE', room: '404' }),
      row({ pairLabel: '3', subgroupNote: '2 підгрупа' }),
      row({ pairLabel: '3', subgroupNote: '1 підгрупа' }),
      row({ pairLabel: '1-4', rowType: 'BLOCK', room: 'a' }),
      row({ pairLabel: '1-4', rowType: 'BLOCK', room: 'b' }),
    ];
    const label = (i: ChangeView) => `${i.pairLabel}${i.subgroupNote ? `/${i.subgroupNote.charAt(0)}` : ''}${i.rowType === 'BLOCK' ? (i.room ?? '') : ''}`;
    expect(sortByPair(items).map(label)).toEqual(['1', '1-4a', '1-4b', '2', '3/1', '3/2', '4', '5']);
  });

  it('перенесена пара: скасування й заміна того самого заняття підказують одна на одну', () => {
    const placed = row({ pairLabel: '1' });
    const vacated = row({ pairLabel: '2', rowType: 'CANCELLATION', from: { discipline: 'ФіА', teacher: 'Грабенко' }, to: { discipline: 'Пари не буде', teacher: null } });
    const other = row({ pairLabel: '4', rowType: 'CANCELLATION', from: { discipline: 'ЕУІТ', teacher: 'Щегоцька' } });
    const hints = movedPairHints([placed, vacated, other]);
    expect(hints.get(placed)).toBe('перенесено з 2\u2011ї пари');
    expect(hints.get(vacated)).toBe('перенесено на 1\u2011шу пару');
    expect(hints.has(other)).toBe(false);
  });

  it('перенесення не вгадуємо: дві заміни того самого заняття чи інша підгрупа — без підказки', () => {
    const vacated = row({ pairLabel: '3', rowType: 'CANCELLATION', from: { discipline: 'ФіА', teacher: 'Грабенко' } });
    expect(movedPairHints([row({ pairLabel: '1' }), row({ pairLabel: '2' }), vacated]).size).toBe(0);
    expect(movedPairHints([row({ pairLabel: '1', subgroupNote: '1 підгрупа' }), vacated]).size).toBe(0);
    expect(movedPairHints([row({ pairLabel: '1-2' }), vacated]).size).toBe(0);
  });
});

describe('пара всієї групи, поділена на підгрупи', () => {
  // розпорядження друкує обох через «/», як core (ChangeRows.bySubgroup)
  const split = row({ from: { discipline: 'ЕУ', teacher: 'Алексєєнко О. А.' }, to: { discipline: 'Ін.мова', teacher: 'Гарболінська І. В./Прокопчук М. О.' }, room: '11/12' });

  it('підписуємо, хто яку підгрупу веде', () => {
    expect(splitTeacherText(split)).toBe('Гарболінська І. В. (1\u00a0п.) / Прокопчук М. О. (2\u00a0п.)');
    expect(changeRowText(split)).toEqual({
      title: 'Ін.мова, Гарболінська І. В. (1\u00a0п.) / Прокопчук М. О. (2\u00a0п.)',
      old: 'ЕУ, Алексєєнко О. А.',
      oldRoom: null,
    });
  });

  it('обʼєднані підгрупи, рядок однієї підгрупи й неповний поділ — як надруковано', () => {
    expect(splitTeacherText({ ...split, rowType: 'MERGE_SUBGROUPS' })).toBeNull();
    expect(splitTeacherText({ ...split, subgroupNote: '1 підгрупа' })).toBeNull();
    expect(splitTeacherText({ ...split, to: { discipline: 'Ін.мова', teacher: 'Гарболінська І. В./' } })).toBeNull();
    expect(splitTeacherText(row({}))).toBeNull();
  });

  it('«лише мої»: рядок знаходить кожного з двох викладачів', () => {
    const groups = [{ group: { id: 'g', code: '4КІ1', course: 4 }, items: [split] }] as unknown as ChangeGroup[];
    const filter = { query: '', courses: [], mineOnly: true };
    const mine = (label: string) => myTargets([{ type: 'TEACHER', id: 't', label, url: '/t/t' }]);
    expect(filterChangeGroups(groups, filter, mine('Прокопчук М.О.'))).toHaveLength(1);
    expect(filterChangeGroups(groups, filter, mine('Гарболінська'))).toHaveLength(1);
    expect(filterChangeGroups(groups, filter, mine('Крисак Л.'))).toHaveLength(0);
  });
});

describe('пари обох підгруп, обʼєднані в одну пару всієї групи', () => {
  // як ChangeRows у core: ліворуч обидві підгрупи через «/», праворуч — нова пара групи
  const joined = row({ from: { discipline: 'Ін.мова', teacher: 'Крисак Л./Харченко О.' }, to: { discipline: 'ТМС', teacher: 'Довгань' }, room: '21' });

  it('пара групи — головний рядок, а замість — обидва викладачі підгруп', () => {
    expect(isJoinRow(joined)).toBe(true);
    expect(changeRowText(joined)).toEqual({ title: 'ТМС, Довгань', old: 'Ін.мова, Крисак Л. / Харченко О.', oldRoom: null });
  });

  it('поділ, рядок підгрупи й звичайна заміна — не обʼєднання', () => {
    expect(isJoinRow({ ...joined, to: { discipline: 'Ін.мова', teacher: 'А./Б.' } })).toBe(false);
    expect(isJoinRow({ ...joined, subgroupNote: '1 підгрупа' })).toBe(false);
    expect(isJoinRow({ ...joined, rowType: 'CANCELLATION' })).toBe(false);
    expect(isJoinRow(row({}))).toBe(false);
  });
});
