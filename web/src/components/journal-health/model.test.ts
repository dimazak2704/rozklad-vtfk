import { describe, expect, it } from 'vitest';
import type { JournalHealthDto, JournalHealthRowDto } from '@/api/journal-health';
import { barLabel, gradebookHref, healthBar, issueText, pairLabel, progressLine, roleLabel, rollCallHref, summary, visibleRows } from './model';

const NBSP = ' ';

function healthRow(overrides: Partial<JournalHealthRowDto> = {}): JournalHealthRowDto {
  return {
    gradebookId: 'gb-1',
    group: { id: 'g1', code: '4КІ1', course: 4 },
    discipline: { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
    role: 'OWNER',
    ledger: { plan: 64, fact: 34, forecast: 64, status: 'ON_TRACK', hoursBehind: 0 },
    journal: {
      heldHours: 34,
      heldPairs: 17,
      markedPairs: 15,
      emptyCount: 2,
      emptyPairs: [
        { columnId: 'c1', date: '2026-11-20', pair: 1, subgroup: 0, mine: true },
        { columnId: 'c2', date: '2026-11-18', pair: 3, subgroup: 2, mine: false },
      ],
      orphanCount: 0,
      orphans: [],
      scope: 'GRADEBOOK',
    },
    topics: null,
    issues: ['EMPTY_PAIRS'],
    ...overrides,
  };
}

function dto(rows: JournalHealthRowDto[], totals: Partial<JournalHealthDto['totals']> = {}): JournalHealthDto {
  return {
    semester: { id: 's1', name: '1 семестр 2026/2027', startsOn: '2026-09-01', endsOn: '2026-12-30' },
    today: '2026-11-20',
    hoursPerPair: 2,
    totals: { rows: rows.length, rowsWithIssues: rows.filter((r) => r.issues.length > 0).length, emptyPairs: 0, orphanColumns: 0, outOfSync: 0, topicLagPairs: 0, behindPlan: 0, ...totals },
    rows,
  };
}

describe('підсумок «Стану журналів»', () => {
  it('без проблем — «у порядку», з проблемами — скільки й чого', () => {
    expect(summary(dto([])).title).toBe('Журналів у семестрі ще немає');
    expect(summary(dto([healthRow({ issues: [] })])).title).toBe('Журнал у порядку');
    expect(summary(dto([healthRow({ issues: [] }), healthRow({ issues: [] })])).title).toBe(`Усі 2${NBSP}журнали у порядку`);
    const broken = summary(dto([healthRow(), healthRow({ issues: [] })], { emptyPairs: 5, orphanColumns: 1, outOfSync: 1, behindPlan: 1 }));
    expect(broken.title).toBe(`Потребує уваги 1 з 2${NBSP}журналів`);
    expect(broken.detail).toBe(`5${NBSP}пар без відмітки, 1${NBSP}стовпець без пари, 1 не збігається з розкладом, 1 відстає від плану.`);
  });

  it('дієслово узгоджене з числом, великі числа — з розрядами', () => {
    const rows = [healthRow(), healthRow(), healthRow({ issues: [] })];
    expect(summary(dto(rows)).title).toBe(`Потребують уваги 2 з 3${NBSP}журналів`);
    const admin = summary(dto(rows, { rows: 1623, rowsWithIssues: 1021, emptyPairs: 10502 }));
    expect(admin.title).toBe(`Потребує уваги 1${NBSP}021 з 1${NBSP}623${NBSP}журналів`);
    expect(admin.detail).toBe(`10${NBSP}502${NBSP}пари без відмітки.`);
  });

  it('фільтр «Потребують уваги» лишає рядки з проблемами', () => {
    const clean = healthRow({ issues: [] });
    const data = dto([healthRow(), clean]);
    expect(visibleRows(data, 'issues')).toHaveLength(1);
    expect(visibleRows(data, 'all')).toHaveLength(2);
  });
});

describe('рядок журналу', () => {
  it('пара — день, дата, номер і підгрупа', () => {
    expect(pairLabel({ date: '2026-11-20', pair: 1, subgroup: 0 })).toBe(`Пт, 20.11 · 1${NBSP}пара`);
    expect(pairLabel({ date: '2026-11-18', pair: 3, subgroup: 2 })).toBe(`Ср, 18.11 · 3${NBSP}пара · підгр.${NBSP}2`);
  });

  it('прогрес з обліку, у заміні — лише мої пари, поза навантаженням — журнал', () => {
    expect(progressLine(healthRow())).toBe(`Проведено 34 з 64${NBSP}год`);
    expect(progressLine(healthRow({ ledger: null, journal: { ...healthRow().journal, scope: 'OWN_PAIRS', heldPairs: 3, markedPairs: 1 } }))).toBe(
      'Ваших пар у заміні: 3, відмічено 1',
    );
    expect(progressLine(healthRow({ ledger: null }))).toBe(`Проведено 17${NBSP}пар, дисципліни немає в навантаженні`);
  });

  it('смужка: відмічене, без відмітки, попереду й план; без плану смужки немає', () => {
    const bar = healthBar(healthRow(), 2);
    expect(bar).not.toBeNull();
    expect(bar!.unmarked).toBeCloseTo((4 / 64) * 100);
    expect(bar!.marked).toBeCloseTo((30 / 64) * 100);
    expect(bar!.ahead).toBeCloseTo((30 / 64) * 100);
    expect(bar!.planAt).toBe(100);
    expect(healthBar(healthRow({ ledger: null }), 2)).toBeNull();
    // перебір: шкала — прогноз, план стоїть раніше за кінець
    const over = healthBar(healthRow({ ledger: { plan: 60, fact: 20, forecast: 80, status: 'WILL_OVERRUN', hoursBehind: 0 } }), 2);
    expect(over!.planAt).toBe(75);
    expect(barLabel(healthRow(), 2)).toBe(`План 64${NBSP}год, проведено 34, з них без відмітки 4, за розкладом ще 30.`);
  });

  it('кожна проблема — одним реченням', () => {
    const row = healthRow({
      ledger: { plan: 64, fact: 36, forecast: 40, status: 'WILL_UNDERRUN', hoursBehind: 24 },
      journal: { ...healthRow().journal, heldHours: 32, orphanCount: 2 },
      topics: { topics: 20, coveredTopics: 8, plannedHours: 64, coveredHours: 16, lagPairs: 3 },
    });
    expect(issueText(row, 'EMPTY_PAIRS')).toMatch(/^2.пари без відмітки: жодної позначки чи оцінки\./);
    expect(issueText(row, 'ORPHANED_COLUMNS')).toMatch(/^2.стовпці без пари/);
    expect(issueText(row, 'OUT_OF_SYNC')).toBe(`У журналі 32${NBSP}год, в обліку 36: бракує стовпців для 4${NBSP}год пар із розкладу.`);
    expect(issueText({ ...row, journal: { ...row.journal, heldHours: 40 } }, 'OUT_OF_SYNC')).toMatch(/на 4.год більше/);
    expect(issueText(row, 'TOPIC_LAG')).toBe(`3${NBSP}пари без теми, хоча в плані вони є. Пройдено 8 з 20 тем.`);
    expect(issueText(row, 'BEHIND_PLAN')).toBe(`Розклад не покриває план: до кінця семестру бракує 24${NBSP}год.`);
    expect(issueText(row, 'NO_GRADEBOOK')).toBe('Дисципліна є в навантаженні, а журналу ще немає.');
  });

  it('посилання дій: перекличка пари, журнал викладача чи адмінки зі стовпцем', () => {
    expect(rollCallHref(healthRow().journal.emptyPairs[0]!)).toBe('/me/journal/now?columnId=c1');
    expect(gradebookHref('me', 'gb-1')).toBe('/me/journal/gb-1');
    expect(gradebookHref('admin', 'gb-1', 'c2')).toBe('/admin/journals/gb-1?col=c2');
  });

  it('роль: власник без підпису', () => {
    expect(roleLabel(healthRow())).toBeNull();
    expect(roleLabel(healthRow({ role: 'SUBSTITUTE' }))).toBe('Заміна');
    expect(roleLabel(healthRow({ role: 'CURATOR' }))).toBe('Куратор');
    expect(roleLabel(healthRow({ role: null }))).toBeNull();
  });
});
