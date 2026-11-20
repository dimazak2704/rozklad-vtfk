import { describe, expect, it } from 'vitest';
import { commitRedo, commitUndo, dropStep, EMPTY_HISTORY, HISTORY_LIMIT, pushStep, redoChanges, undoChanges, type CellEdit } from './edit-history';

const five = { grade: 5, markCode: null, comment: null, labelId: null };
const absent = { grade: null, markCode: 'н', comment: 'хворів', labelId: null };
const paste: CellEdit[] = [
  { columnId: 'c1', studentId: 's1', before: null, after: five },
  { columnId: 'c2', studentId: 's1', before: absent, after: five },
];

describe('стек скасування журналу', () => {
  it('вставка — один крок: скасування пише значення «до» всіх клітинок, повтор — «після»', () => {
    const history = pushStep(EMPTY_HISTORY, 'Вставлено 2 клітинки', paste);
    expect(history.undo).toHaveLength(1);
    const step = history.undo[0]!;
    expect(undoChanges(step)).toEqual([
      { columnId: 'c1', studentId: 's1', patch: null },
      { columnId: 'c2', studentId: 's1', patch: absent },
    ]);
    expect(redoChanges(step)).toEqual([
      { columnId: 'c1', studentId: 's1', patch: five },
      { columnId: 'c2', studentId: 's1', patch: five },
    ]);
  });

  it('крок переходить між стеками лише після запису; нова дія очищує «повернути»', () => {
    let history = pushStep(EMPTY_HISTORY, 'перша', paste);
    history = pushStep(history, 'друга', paste.slice(0, 1));
    const second = history.undo.at(-1)!;
    history = commitUndo(history, second.id);
    expect(history.undo.map((s) => s.label)).toEqual(['перша']);
    expect(history.redo.map((s) => s.label)).toEqual(['друга']);
    history = commitRedo(history, second.id);
    expect(history.undo.map((s) => s.label)).toEqual(['перша', 'друга']);
    history = commitUndo(history, second.id);
    history = pushStep(history, 'третя', paste);
    expect(history.redo).toEqual([]);
  });

  it('дія без змін не додає кроку; спірний крок зникає; старі кроки відкидаються', () => {
    expect(pushStep(EMPTY_HISTORY, 'нічого', [])).toBe(EMPTY_HISTORY);
    const history = pushStep(EMPTY_HISTORY, 'крок', paste);
    expect(dropStep(history, history.undo[0]!.id)).toEqual({ undo: [], redo: [] });
    let long = EMPTY_HISTORY;
    for (let i = 0; i < HISTORY_LIMIT + 5; i += 1) long = pushStep(long, `крок ${i}`, paste);
    expect(long.undo).toHaveLength(HISTORY_LIMIT);
    expect(long.undo[0]!.label).toBe('крок 5');
  });
});
