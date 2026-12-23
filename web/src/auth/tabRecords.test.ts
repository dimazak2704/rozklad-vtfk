import { describe, expect, it } from 'vitest';
import { useJournal } from '@/lib/undo/journal';
import { useWorkingDateStore } from '@/stores/date';
import { noteTabOwner } from './accountSwitch';
import { dropTabRecords } from './tabRecords';
import { noteUnsavedChange } from './unsavedChange';

describe('dropTabRecords', () => {
  it('прибирає журнал дій, робочу дату, позначку незбереженої зміни й власника вкладки, а записи браузера лишає', () => {
    // справжні сховища: ключ перейменували — тест це помітить
    useJournal.getState().record({ label: 'Змінено доступ', scope: 'access' });
    useWorkingDateStore.getState().setDate('2026-11-10');
    noteUnsavedChange();
    noteTabOwner('u-1');
    window.sessionStorage.setItem('rozklad.sse-tab', 'tab-1');
    expect(window.sessionStorage).toHaveLength(5);

    dropTabRecords();

    expect(Object.keys(window.sessionStorage)).toEqual(['rozklad.sse-tab']);
  });
});

describe('журнал дій після виходу', () => {
  it('редактор розкладу, що закривається вже після прибирання, не записує дії людини назад', () => {
    useJournal.getState().setOwner('u-1');
    useJournal.getState().setScopeOverride('timetable:1');
    useJournal.getState().record({ label: 'Пару Кренціна перенесено' });

    dropTabRecords();
    useJournal.getState().setScopeOverride(null);

    const stored = window.sessionStorage.getItem('rozklad.journal') ?? '';
    expect(stored).not.toContain('Кренціна');
    expect(stored).not.toContain('u-1');
    expect(useJournal.getState().entries).toEqual([]);
  });
});
