import { describe, expect, it } from 'vitest';
import type { AccountingRow } from '@/api/accounting';
import {
  accountingSummary,
  barScale,
  barSegments,
  changesLink,
  matchesFilter,
  missingFromTimetable,
  monthLabel,
  needsAttention,
  shiftMonth,
  STATUS_TEXT,
  STATUS_TONE,
  segmentAt,
  statusLabel,
  statusSentence,
  statusTextClass,
  surplusHours,
  suggestionAction,
  teacherStatsCaption,
  timetableLink,
} from './model';

const base: AccountingRow = {
  group: { id: 'g-4ki1', code: '4КІ1', course: 4 },
  discipline: {
    id: 'd-stp',
    shortName: 'СТП',
    name: 'Сучасні технології проєктування',
    color: null,
  },
  plan: 48,
  fact: 38,
  remaining: 32,
  forecast: 70,
  status: 'WILL_OVERRUN',
  forecastFinishDate: '2026-11-23',
  suggestion: {
    kind: 'DISCIPLINE_FINISHED',
    text: 'Вичитано 23 листопада: зняти 11 пар після цієї дати',
    fromDate: '2026-11-24',
    lessons: 11,
    lessonIds: [],
  },
  hoursPerWeek: 3,
  planSource: 'FIXED',
};

describe('облік годин у інтерфейсі', () => {
  it('підписує стан числом розбіжності', () => {
    // число й «год» не розриваються між рядками (рядок обліку на телефоні)
    expect(statusLabel(base)).toBe('Перевищить на 22\u00a0год');
    expect(statusLabel({ ...base, status: 'WILL_UNDERRUN', plan: 40, forecast: 34 })).toBe('Не вистачить 6\u00a0год');
    expect(statusLabel({ ...base, status: 'FINISHED', forecast: 48 })).toBe('Вичитано');
    expect(statusLabel({ ...base, status: 'ON_TRACK' })).toBe('За планом');
  });

  it('«потребують уваги» — розбіжність з планом або пропозиція дії', () => {
    expect(needsAttention(base)).toBe(true);
    expect(needsAttention({ ...base, status: 'FINISHED', suggestion: null })).toBe(false);
    expect(needsAttention({ ...base, status: 'FINISHED' })).toBe(true);
    expect(matchesFilter({ ...base, status: 'ON_TRACK', suggestion: null }, 'attention')).toBe(false);
    expect(matchesFilter(base, 'WILL_OVERRUN')).toBe(true);
    expect(matchesFilter(base, 'all')).toBe(true);
  });

  it('пропозиція веде в «Заміни» з датою першої зайвої пари, групою й дисципліною', () => {
    expect(changesLink(base)).toBe('/admin/changes?group=g-4ki1&discipline=d-stp&suggest=DISCIPLINE_FINISHED&date=2026-11-24');
    expect(
      changesLink({
        ...base,
        suggestion: {
          kind: 'ADDITIONAL',
          text: 'Додати 3 пари',
          fromDate: null,
          lessons: 3,
        },
      }),
    ).toBe('/admin/changes?group=g-4ki1&discipline=d-stp&suggest=ADDITIONAL&lessons=3');
    expect(changesLink({ ...base, suggestion: null })).toBeNull();
  });

  it('план без жодної пари — «немає в розкладі»; хоч одна проведена чи майбутня — ні', () => {
    expect(missingFromTimetable({ plan: 30, forecast: 0 })).toBe(true);
    expect(missingFromTimetable({ plan: 30, forecast: 2 })).toBe(false);
    expect(missingFromTimetable({ plan: 0, forecast: 0 })).toBe(false);
    expect(new URL(timetableLink(base), 'http://x').searchParams.get('q')).toBe('4КІ1');
  });

  it('гортання місяців і шкала смуги', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(monthLabel('2026-10')).toBe('жовтень 2026');
    expect(barScale(base)).toBeCloseTo(72.8);
    expect(barScale({ plan: 0, forecast: 0 })).toBeCloseTo(1.04);
  });

  it('підсумок — одне речення тим самим числом, що й фільтр «Потребують уваги»', () => {
    expect(accountingSummary([], 0)).toBe('Плану годин у цьому семестрі ще немає.');
    expect(accountingSummary([{ ...base, status: 'ON_TRACK' }, { ...base, status: 'FINISHED', forecast: 48 }], 0)).toBe('Усі дисципліни йдуть за планом.');
    expect(accountingSummary([{ ...base, status: 'WILL_UNDERRUN' }, { ...base, status: 'WILL_UNDERRUN' }], 2)).toBe('2\u00a0дисципліни потребують уваги.');
    // 1 перевищить + 1 не встигне + 1 вичитана з пропозицією «Оформити «Вичит.»» = 3, як у фільтрі
    expect(accountingSummary([{ ...base }, { ...base, status: 'WILL_UNDERRUN' }, { ...base, status: 'FINISHED', forecast: 48 }], 3)).toBe(
      '3\u00a0дисципліни потребують уваги, з них 1 перевищить план.',
    );
    expect(accountingSummary([{ ...base, status: 'FINISHED', forecast: 48 }], 1)).toBe('1\u00a0дисципліна потребує уваги.');
    // зайві пари після вичитаного плану — окремим числом, щоб підсумок збігався з бурштиновими рядками
    expect(
      accountingSummary(
        [{ ...base }, { ...base }, { ...base, status: 'FINISHED', forecast: 52 }, { ...base, status: 'FINISHED', forecast: 50 }, { ...base, status: 'FINISHED', forecast: 52 }],
        5,
      ),
    ).toBe('5\u00a0дисциплін потребують уваги, з них 2 перевищать план, 3 мають зайві пари.');
    expect(accountingSummary([{ ...base, status: 'FINISHED', forecast: 52 }], 1)).toBe('1\u00a0дисципліна потребує уваги, з них 1 має зайві пари.');
  });

  it.each([
    [1, 'дисципліна потребує'],
    [2, 'дисципліни потребують'],
    [5, 'дисциплін потребують'],
    [11, 'дисциплін потребують'],
    [14, 'дисциплін потребують'],
    [21, 'дисципліна потребує'],
    [22, 'дисципліни потребують'],
    [101, 'дисципліна потребує'],
  ])('форми слів для %i', (n, words) => {
    expect(accountingSummary([{ ...base, status: 'WILL_UNDERRUN' }], n)).toBe(`${n}\u00a0${words} уваги.`);
  });

  it('21 перевищить план', () => {
    expect(accountingSummary(Array.from({ length: 21 }, () => ({ ...base })), 21)).toBe('21\u00a0дисципліна потребує уваги, з них 21 перевищить план.');
  });

  it('дія з пропозиції — без повтору стану', () => {
    expect(
      suggestionAction({
        kind: 'ADDITIONAL',
        text: 'Не вистачає 4 год: додати 2 пари',
      }),
    ).toBe('Додати 2 пари');
    // дата зі стану переходить у дію: «після цієї дати» без дати ні на що не вказує
    expect(suggestionAction(base.suggestion!)).toBe('Зняти 11 пар після 23 листопада');
    expect(suggestionAction({ kind: 'DISCIPLINE_FINISHED', text: 'Години не заплановані: зняти 2 пари' })).toBe('Зняти 2 пари');
    expect(suggestionAction({ kind: 'ADDITIONAL', text: 'Додати 3 пари' })).toBe('Додати пари');
  });

  it('вичитано без зайвих пар — зелена крапка, із зайвими — бурштин і число пар', () => {
    const done = { ...base, status: 'FINISHED' as const, plan: 48, fact: 48, remaining: 0, forecast: 48, forecastFinishDate: '2026-12-03', suggestion: null };
    expect(surplusHours(done)).toBe(0);
    expect(statusLabel(done)).toBe('Вичитано');
    expect(statusTextClass(done)).toBe('text-add');
    expect(statusSentence(done)).toBe('Вичитано 03.12.2026');

    const extra = {
      ...done,
      remaining: 4,
      forecast: 52,
      suggestion: { kind: 'DISCIPLINE_FINISHED' as const, text: 'Вичитано 3 грудня: зняти 2 пари після цієї дати', fromDate: '2026-12-04', lessons: 2 },
    };
    expect(surplusHours(extra)).toBe(4);
    expect(statusLabel(extra)).toBe('Вичитано · 2\u00a0пари зайві');
    expect(statusLabel({ ...extra, suggestion: { ...extra.suggestion, lessons: 1 } })).toBe('Вичитано · 1\u00a0пара зайва');
    expect(statusLabel({ ...extra, suggestion: { ...extra.suggestion, lessons: 5 } })).toBe('Вичитано · 5\u00a0пар зайвих');
    // без пропозиції сервера годин у парі не знаємо — кажемо годинами
    expect(statusLabel({ ...extra, suggestion: null })).toBe('Вичитано · 4\u00a0год понад план');
    expect(statusTextClass(extra)).toBe('text-change');
    expect(statusSentence(extra)).toBe('Вичитано 03.12.2026 · 2\u00a0пари зайві');
    // прогноз — майбутнім часом
    expect(statusSentence({ ...base, status: 'ON_TRACK', forecast: 48 })).toBe('За планом; план буде вичитано 23.11.2026');
    expect(statusTextClass(base)).toBe('text-change');
    expect(statusTextClass({ ...base, status: 'ON_TRACK', forecast: 50 })).toBe('text-secondary');
  });

  it('«не вистачить» — нейтральний прогноз, найсильніший тон лише в перевищення', () => {
    expect(STATUS_TEXT.WILL_UNDERRUN).toBe('text-muted');
    expect(STATUS_TONE.WILL_UNDERRUN).toBe('neutral');
    expect(STATUS_TEXT.WILL_OVERRUN).toBe('text-change');
  });

  it('заміни викладача на телефоні — одним реченням з відмінками', () => {
    expect(teacherStatsCaption({ substitutionsCount: 2, substitutionsHours: 4, missedCount: 1 })).toBe('2\u00a0заміни · 4\u00a0год · пропустив 1\u00a0пару');
    expect(teacherStatsCaption({ substitutionsCount: 5, substitutionsHours: 10, missedCount: 0 })).toBe('5\u00a0замін · 10\u00a0год');
    expect(teacherStatsCaption({ substitutionsCount: 0, substitutionsHours: 0, missedCount: 3 })).toBe('замін не було · пропустив 3\u00a0пари');
  });
});

describe('смуга «Хід» по частинах', () => {
  const kinds = (row: Parameters<typeof barSegments>[0]) => barSegments(row).map((s) => `${s.kind}:${s.from}-${s.to}${s.emphasis ? '!' : ''}`);
  const row = { plan: 46, fact: 40, forecast: 48, status: 'ON_TRACK' as const, forecastFinishDate: '2026-12-14' };

  it('«За планом» з прогнозом на 2 год більше: без бурштину, різниця — у підказці риски', () => {
    expect(kinds(row)).toEqual(['fact:0-40', 'planned:40-48', 'plan:46-46']);
    const tick = barSegments(row).find((s) => s.kind === 'plan');
    expect(tick?.hint).toBe('Буде вичитано 14.12.2026; прогноз на 2\u00a0год більший — у межах допуску');
  });

  it('«За планом» з нестачею до 1 пари: проміжок без штрихування, пояснено допуском', () => {
    const segments = barSegments({ ...row, forecast: 44 });
    expect(segments.map((s) => `${s.kind}${s.emphasis ? '!' : ''}`)).toEqual(['fact', 'planned', 'shortfall', 'plan']);
    expect(segments.find((s) => s.kind === 'shortfall')).toMatchObject({ hours: 2, emphasis: false, hint: expect.stringContaining('допуску') });
  });

  it('«Не вистачить»: штрихування лише тут, з числом нестачі', () => {
    const segments = barSegments({ ...row, forecast: 42, status: 'WILL_UNDERRUN', forecastFinishDate: null });
    expect(segments.find((s) => s.kind === 'shortfall')).toMatchObject({ from: 42, to: 46, hours: 4, emphasis: true, label: 'Бракує до плану' });
    expect(segments.find((s) => s.kind === 'plan')?.hint).toBe('За розкладом план не буде вичитано');
  });

  it('«Перевищить»: зайві майбутні пари після плану — бурштином', () => {
    expect(kinds({ ...row, plan: 48, fact: 38, forecast: 70, status: 'WILL_OVERRUN' })).toEqual(['fact:0-38', 'planned:38-48', 'plan:48-48', 'surplus:48-70!']);
  });

  it('«Вичитано» з зайвими парами: уже вичитане понад план не зняти, зайві — лише майбутні', () => {
    const segments = barSegments({ plan: 46, fact: 48, forecast: 52, status: 'FINISHED', forecastFinishDate: '2026-11-30' });
    expect(segments.map((s) => `${s.kind}:${s.from}-${s.to}`)).toEqual(['fact:0-48', 'plan:46-46', 'surplus:48-52']);
    expect(segments.find((s) => s.kind === 'fact')?.hint).toContain('на 2\u00a0год більше за план');
    expect(segments.find((s) => s.kind === 'plan')?.hint).toBe('Вичитано 30.11.2026');
  });

  it('точка смуги → частина: риска має запас, поза проміжками — найближча', () => {
    const segments = barSegments({ ...row, forecast: 42, status: 'WILL_UNDERRUN' });
    const kindAt = (hours: number) => segments[segmentAt(segments, hours, 1) ?? -1]?.kind;
    expect(kindAt(10)).toBe('fact');
    expect(kindAt(41)).toBe('planned');
    expect(kindAt(43)).toBe('shortfall');
    expect(kindAt(45.5)).toBe('plan');
    expect(kindAt(47.5)).toBe('shortfall');
    expect(segmentAt([], 3, 1)).toBeNull();
  });
});
