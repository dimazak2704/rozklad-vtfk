import { describe, expect, it } from 'vitest';
import type { TopicItemDto, TopicSuggestionDto } from '@/api/topics';
import type { GradebookColumnDto, GradebookLessonLogDto } from '@/api/types';
import {
  addTopic,
  coverageText,
  draftOf,
  draftSummary,
  isDirty,
  lessonLogGroups,
  moveTopic,
  pairsFor,
  partText,
  planRequestItems,
  progressSentence,
  removeTopic,
  sectionBefore,
  topicCaption,
  updateTopic,
} from './topic-model';

const item = (id: string, position: number, extra: Partial<TopicItemDto> = {}): TopicItemDto => ({
  id,
  position,
  section: null,
  title: `Тема ${id}`,
  kind: 'LECTURE',
  hours: 2,
  source: 'MANUAL',
  pairs: 1,
  coveredPairs: 0,
  ...extra,
});

describe('тексти', () => {
  it('прогрес реченням: з відставанням і без нього; порожній план — нічого', () => {
    expect(progressSentence({ topics: 32, coveredTopics: 18, plannedHours: 64, coveredHours: 36, lagPairs: 2 })).toBe(
      'Пройдено 18 з 32 тем · відставання 2 пари',
    );
    expect(progressSentence({ topics: 21, coveredTopics: 1, plannedHours: 42, coveredHours: 2, lagPairs: 0 })).toBe('Пройдено 1 з 21 теми');
    expect(progressSentence({ topics: 5, coveredTopics: 0, plannedHours: 10, coveredHours: 0, lagPairs: 5 })).toBe('Пройдено 0 з 5 тем · відставання 5 пар');
    expect(progressSentence({ topics: 0, coveredTopics: 0, plannedHours: 0, coveredHours: 0, lagPairs: 0 })).toBeNull();
  });

  it('підпис і стан теми', () => {
    expect(topicCaption({ kind: 'LAB', hours: 4, pairs: 2 })).toBe('Лабораторна · 4\u00a0години · 2\u00a0пари');
    expect(topicCaption({ kind: 'LECTURE', hours: 2, pairs: 1 })).toBe('Лекція · 2\u00a0години');
    expect(coverageText({ pairs: 2, coveredPairs: 0 })).toBeNull();
    expect(coverageText({ pairs: 2, coveredPairs: 1 })).toBe('пройдено 1 з 2 пари');
    expect(coverageText({ pairs: 2, coveredPairs: 2 })).toBe('пройдено');
    expect(partText({ part: 1, parts: 2 })).toBe('ч. 1/2');
    expect(partText({ part: 1, parts: 1 })).toBeNull();
  });

  it('пари теми як у core: ceil(годин / годин у парі), щонайменше одна', () => {
    expect(pairsFor(4, 2)).toBe(2);
    expect(pairsFor(3, 2)).toBe(2);
    expect(pairsFor(1, 2)).toBe(1);
    expect(pairsFor(4, 0)).toBe(4);
  });
});

describe('чернетка плану', () => {
  const plan = { items: [item('b', 1), item('a', 0, { section: 'Розділ 1' }), item('c', 2, { section: 'Розділ 1' })] };

  it('читається за позицією; додавання, зміна, видалення й переміщення; PUT несе id наявних тем', () => {
    const draft = draftOf(plan);
    expect(draft.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(isDirty(draft, plan)).toBe(false);

    const added = addTopic(draft, { section: '  ', title: '  Нова  ', kind: 'LAB', hours: 4 }, 2, 1);
    expect(added[1]).toMatchObject({ id: null, section: null, title: 'Нова', pairs: 2, coveredPairs: 0 });
    expect(isDirty(added, plan)).toBe(true);
    expect(draftSummary(added, plan)).toBe('Не збережено: додано 1.');

    const moved = moveTopic(draft, 0, 2);
    expect(moved.map((t) => t.id)).toEqual(['b', 'c', 'a']);
    expect(draftSummary(moved, plan)).toBe('Не збережено: змінено порядок чи теми.');
    expect(moveTopic(draft, 0, 5)).toEqual(draft);

    const removed = removeTopic(draft, 'b');
    expect(draftSummary(removed, plan)).toBe('Не збережено: видалено 1.');

    const updated = updateTopic(draft, 'a', { section: 'Розділ 1', title: 'Інша', kind: 'PRACTICE', hours: 6 }, 2);
    expect(updated[0]).toMatchObject({ title: 'Інша', kind: 'PRACTICE', pairs: 3 });
    expect(planRequestItems(updated)[0]).toEqual({ id: 'a', section: 'Розділ 1', title: 'Інша', kind: 'PRACTICE', hours: 6 });
  });

  it('заголовок розділу — лише там, де розділ починається', () => {
    const draft = draftOf(plan);
    expect([0, 1, 2].map((i) => sectionBefore(draft, i))).toEqual(['Розділ 1', null, 'Розділ 1']);
  });
});

describe('панель «Теми пар»', () => {
  const column = (id: string, date: string, pair: number, extra: Partial<GradebookColumnDto> = {}): GradebookColumnDto => ({
    id,
    kind: 'LESSON',
    state: 'ACTIVE',
    subgroupNumber: 0,
    date,
    pair,
    startsAt: null,
    endsAt: null,
    title: null,
    shortTitle: null,
    position: pair,
    lesson: null,
    movedFrom: null,
    labelId: null,
    countsInAverage: true,
    writable: true,
    readOnlyReason: null,
    entryCount: 0,
    version: 0,
    ...extra,
  });
  const log = (columnId: string, topic: string | null): GradebookLessonLogDto => ({ columnId, topic, version: 0, updatedAt: null, updatedBy: null });
  const ghost = (columnId: string, date: string): TopicSuggestionDto => ({
    columnId,
    date,
    pair: 1,
    subgroup: 0,
    planItemId: 'p',
    part: 1,
    parts: 1,
    title: 'Т',
    topic: 'Т',
  });

  it('ділить пари: без теми до сьогодні, наступні з привидом, записані (новіші спершу), без підказки', () => {
    const columns = [
      column('w1', '2026-11-02', 1),
      column('w2', '2026-11-09', 1),
      column('d1', '2026-11-16', 1),
      column('t1', '2026-11-19', 2),
      column('u1', '2026-11-23', 1),
      column('b1', '2026-11-17', 1),
      column('gone', '2026-11-18', 1, { state: 'ORPHANED' }),
      column('hidden', '2026-11-18', 2, { state: 'HIDDEN' }),
      column('kp', '2026-11-20', 0, { kind: 'CONTROL_PERIOD' }),
    ];
    const groups = lessonLogGroups(
      columns,
      [log('w1', 'Вступ'), log('w2', 'Основи'), log('d1', '  ')],
      [ghost('d1', '2026-11-16'), ghost('t1', '2026-11-19'), ghost('u1', '2026-11-23'), ghost('w1', '2026-11-02')],
      '2026-11-19',
    );
    expect(groups.due.map((r) => r.column.id)).toEqual(['d1', 't1']);
    expect(groups.upcoming.map((r) => r.column.id)).toEqual(['u1']);
    expect(groups.written.map((r) => r.column.id)).toEqual(['w2', 'w1']);
    expect(groups.written[1]?.suggestion).toBeUndefined();
    expect(groups.bare.map((r) => r.column.id)).toEqual(['b1']);
  });
});
