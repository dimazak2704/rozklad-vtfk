import { describe, expect, it } from 'vitest';
import type { JournalTodayDto, TodayPairDto } from '@/api/attendance';
import { nextPair, pairSummary, quickActions } from './CommandPaletteActions';

function pair(number: number, state: TodayPairDto['state'], codes: string[] = ['4КІ1']): TodayPairDto {
  return {
    date: '2026-11-20',
    number,
    startsAt: null,
    endsAt: null,
    state,
    discipline: { id: 'd', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
    lessonKind: null,
    lessons: codes.map((code, index) => ({
      gradebookId: `gb-${number}-${index}`,
      columnId: `col-${number}-${index}`,
      group: { id: `g-${code}`, code, course: 4 },
      discipline: { id: 'd', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
      subgroupNumber: 0,
      role: 'OWNER',
      lessonKind: null,
      online: false,
      topic: null,
      writable: true,
      readOnlyReason: null,
      revision: 1,
      columnVersion: 0,
      entryCount: 0,
    })),
    studentCount: 20,
    absentCount: 0,
    attendanceTaken: false,
  };
}

const today = (...pairs: TodayPairDto[]): JournalTodayDto => ({ serverTime: '2026-11-20T08:00:00Z', date: '2026-11-20', pairs });
const base = { isTeacher: true, isStudent: false, telegramEnabled: false, telegramBound: undefined };

describe('quickActions', () => {
  it('поточна пара веде на її стовпець, наступна — у журнал', () => {
    const actions = quickActions({ ...base, today: today(pair(1, 'PAST'), pair(2, 'CURRENT', ['4КІ1', '4КІ2']), pair(3, 'NEXT')) });
    expect(actions.map((a) => a.id)).toEqual(['attendance-now', 'next-journal']);
    expect(actions[0]).toMatchObject({ to: '/me/journal/now?columnId=col-2-0', sublabel: '2 пара · 4КІ1, 4КІ2 · СТП' });
    expect(actions[1]).toMatchObject({ to: '/me/journal/gb-3-0', sublabel: '3 пара · 4КІ1 · СТП' });
  });

  it('без поточної пари перекличка відкриє наступну, а після останньої журналу наступної пари немає', () => {
    expect(quickActions({ ...base, today: today(pair(1, 'NEXT')) })[0]).toMatchObject({
      to: '/me/journal/now',
      sublabel: 'Зараз пари немає: відкриється наступна',
    });
    expect(quickActions({ ...base, today: today(pair(1, 'PAST')) }).map((a) => a.id)).toEqual(['attendance-now']);
    // ще не прочитано: без уточнення
    expect(quickActions({ ...base, today: undefined })[0]?.sublabel).toBeNull();
  });

  it('Telegram пропонується лише непривʼязаним, коли бот увімкнено', () => {
    expect(quickActions({ ...base, isTeacher: false, isStudent: true, today: undefined, telegramEnabled: true, telegramBound: false })).toEqual([
      expect.objectContaining({ id: 'telegram', to: '/s/profile' }),
    ]);
    expect(quickActions({ ...base, today: undefined, telegramEnabled: true, telegramBound: false }).at(-1)).toMatchObject({ id: 'telegram', to: '/me/profile' });
    expect(quickActions({ ...base, today: undefined, telegramEnabled: true, telegramBound: true }).some((a) => a.id === 'telegram')).toBe(false);
    expect(quickActions({ ...base, today: undefined, telegramEnabled: true, telegramBound: undefined }).some((a) => a.id === 'telegram')).toBe(false);
    expect(quickActions({ ...base, today: undefined, telegramEnabled: false, telegramBound: false }).some((a) => a.id === 'telegram')).toBe(false);
    // диспетчер без ролі викладача: ні перекличок, ні Telegram
    expect(quickActions({ ...base, isTeacher: false, today: undefined, telegramEnabled: true, telegramBound: false })).toEqual([]);
  });

  it('nextPair бере NEXT, інакше першу пізнішу', () => {
    expect(nextPair(today(pair(2, 'LATER'), pair(3, 'LATER')))?.number).toBe(2);
    expect(nextPair(today(pair(1, 'CURRENT'), pair(4, 'NEXT')))?.number).toBe(4);
    expect(nextPair(undefined)).toBeNull();
    expect(pairSummary(pair(5, 'LATER', []))).toBe('5 пара · СТП');
  });
});
