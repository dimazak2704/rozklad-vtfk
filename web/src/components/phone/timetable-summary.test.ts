import { describe, expect, it } from 'vitest';
import type { TimetableVersionDto } from '@/api/types';
import { publishedNote, qualitySentence, summaryFacts } from './timetable-summary';

function version(patch: Partial<TimetableVersionDto> = {}): TimetableVersionDto {
  return {
    id: 'v-draft',
    semesterId: 's-1',
    name: 'Чернетка',
    status: 'DRAFT',
    source: 'COPY',
    effectiveFrom: null,
    publishedAt: null,
    publishedBy: null,
    generationJobId: null,
    notes: null,
    createdAt: '2026-11-01T08:00:00Z',
    lessonCount: 1077,
    hardConflicts: 3,
    softWarnings: 12,
    metrics: { groupWindows: 4, teacherWindows: 70, brokenDays: 32, latePairs: 0, maxPairsPerDay: 4, perGroup: [] },
    ...patch,
  };
}

/** countLabel ставить нерозривний пробіл між числом і словом: порівнюємо зі звичайним. */
function plain(result: { text: string; blocking: boolean }) {
  return { ...result, text: result.text.replace(/\u00a0/g, ' ') };
}

describe('зведення версії для телефона', () => {
  it('конфлікти в чернетці блокують публікацію, в опублікованій — лише факт, без конфліктів — спокійне речення', () => {
    expect(plain(qualitySentence({ status: 'DRAFT' }, 1))).toEqual({ text: '1 жорсткий конфлікт не дає опублікувати цю чернетку.', blocking: true });
    expect(plain(qualitySentence({ status: 'DRAFT' }, 21)).text).toBe('21 жорсткий конфлікт не дає опублікувати цю чернетку.');
    expect(plain(qualitySentence({ status: 'DRAFT' }, 11)).text).toBe('11 жорстких конфліктів не дають опублікувати цю чернетку.');
    expect(plain(qualitySentence({ status: 'DRAFT' }, 75)).text).toBe('75 жорстких конфліктів не дають опублікувати цю чернетку.');
    expect(plain(qualitySentence({ status: 'PUBLISHED' }, 2))).toEqual({ text: 'У версії 2 жорсткі конфлікти.', blocking: false });
    expect(plain(qualitySentence({ status: 'DRAFT' }, 0))).toEqual({ text: 'Жорстких конфліктів немає.', blocking: false });
  });

  it('«Зараз діє» — лише коли переглядають іншу версію; без дати введення — без «з …»', () => {
    const published = version({ id: 'v-pub', name: 'Розклад І семестру', status: 'PUBLISHED', effectiveFrom: '2026-09-01' });
    expect(publishedNote(version(), published)).toBe('Зараз діє «Розклад І семестру» з 01.09.2026.');
    expect(publishedNote(published, published)).toBeNull();
    expect(publishedNote(version(), null)).toBeNull();
    expect(publishedNote(version(), { ...published, effectiveFrom: null })).toBe('Зараз діє «Розклад І семестру».');
  });

  it('числа якості — лише з метрик, яких без аналізу немає', () => {
    expect(summaryFacts(version()).map((f) => [f.label, f.value])).toEqual([
      ['Пар у шаблоні', 1077],
      ['Попередження', 12],
      ['Вікна груп', 4],
      ['Вікна викладачів', 70],
      ['Рвані дні', 32],
    ]);
    expect(summaryFacts(version({ metrics: null })).map((f) => f.key)).toEqual(['lessons', 'soft']);
  });
});
