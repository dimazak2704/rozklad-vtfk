/**
 * Чиста логіка сторінки «Стан журналів» (J-10): речення підсумку, тексти проблем, сегменти смужки дисципліни,
 * посилання на дії. Без React — усе перевіряється юніт-тестами (`model.test.ts`).
 */
import type {
  JournalHealthDto,
  JournalHealthEmptyPairDto,
  JournalHealthIssue,
  JournalHealthOrphanDto,
  JournalHealthRowDto,
  JournalHealthScope,
} from '@/api/journal-health';
import { formatShortWeekdayDate } from '@/lib/date';
import { countLabel, formatCount, plural } from '@/lib/labels';

const JOURNAL_FORMS = ['журнал', 'журнали', 'журналів'] as const;
const JOURNAL_FORMS_GEN = ['журналу', 'журналів', 'журналів'] as const;
const COLUMN_FORMS = ['стовпець', 'стовпці', 'стовпців'] as const;
const EMPTY_PAIR_FORMS = ['пара без відмітки', 'пари без відмітки', 'пар без відмітки'] as const;
const ENTRY_FORMS = ['запис', 'записи', 'записів'] as const;
const LAG_FORMS = ['пара без теми', 'пари без теми', 'пар без теми'] as const;
const NEED_FORMS = ['Потребує', 'Потребують', 'Потребують'] as const;

/** Підсумок угорі: одне речення й пояснення (DESIGN §2.4 «Say it in a sentence»). */
export function summary(dto: JournalHealthDto): { title: string; detail: string | null } {
  const { totals } = dto;
  if (totals.rows === 0) return { title: 'Журналів у семестрі ще немає', detail: null };
  if (totals.rowsWithIssues === 0) {
    return {
      title: totals.rows === 1 ? 'Журнал у порядку' : `Усі ${countLabel(totals.rows, JOURNAL_FORMS)} у порядку`,
      detail: 'Проведені пари відмічені, а журнал збігається з розкладом і обліком годин.',
    };
  }
  const parts: string[] = [];
  if (totals.emptyPairs > 0) parts.push(countLabel(totals.emptyPairs, EMPTY_PAIR_FORMS));
  if (totals.orphanColumns > 0) parts.push(`${countLabel(totals.orphanColumns, COLUMN_FORMS)} без пари`);
  if (totals.outOfSync > 0) parts.push(`${formatCount(totals.outOfSync)} не збігається з розкладом`);
  if (totals.topicLagPairs > 0) parts.push(countLabel(totals.topicLagPairs, LAG_FORMS));
  if (totals.behindPlan > 0) parts.push(`${formatCount(totals.behindPlan)} відстає від плану`);
  return {
    title: `${plural(totals.rowsWithIssues, NEED_FORMS)} уваги ${formatCount(totals.rowsWithIssues)} з ${countLabel(totals.rows, JOURNAL_FORMS_GEN)}`,
    detail: parts.length > 0 ? `${capitalize(parts.join(', '))}.` : null,
  };
}

/** «пт, 20.11 · 1 пара», для підгрупи — «· підгр. 2». */
export function pairLabel(pair: Pick<JournalHealthEmptyPairDto, 'date' | 'pair' | 'subgroup'>): string {
  const base = `${formatShortWeekdayDate(pair.date)} · ${pair.pair}\u00a0пара`;
  return pair.subgroup > 0 ? `${base} · підгр.\u00a0${pair.subgroup}` : base;
}

/**
 * Рядок під назвою дисципліни. З обліком — «Проведено 34 з 64 год»; у заміні — мої пари; без навантаження — лише
 * журнал.
 */
export function progressLine(row: JournalHealthRowDto): string {
  const { journal, ledger } = row;
  if (journal.scope === 'OWN_PAIRS') {
    return journal.heldPairs === 0 ? 'Ваших пар у заміні ще не було' : `Ваших пар у заміні: ${journal.heldPairs}, відмічено ${journal.markedPairs}`;
  }
  if (!ledger) return `Проведено ${countLabel(journal.heldPairs, ['пару', 'пари', 'пар'])}, дисципліни немає в навантаженні`;
  return `Проведено ${ledger.fact} з ${ledger.plan}\u00a0год`;
}

/**
 * Смужка дисципліни в годинах: відмічені проведені пари, проведені без відмітки (бурштин), заплановані попереду й
 * позначка плану. Шкала — більше з плану й прогнозу. `null` — плану немає (заміна, поза навантаженням).
 */
export interface HealthBar {
  /** Частки ширини 0..100. */
  marked: number;
  unmarked: number;
  ahead: number;
  /** Де стоїть план, 0..100. */
  planAt: number;
}

export function healthBar(row: JournalHealthRowDto, hoursPerPair: number): HealthBar | null {
  const { ledger, journal } = row;
  if (!ledger || ledger.plan <= 0 && ledger.forecast <= 0) return null;
  const scale = Math.max(ledger.plan, ledger.forecast, ledger.fact, 1);
  const unmarkedHours = Math.min(ledger.fact, journal.emptyCount * hoursPerPair);
  const markedHours = Math.max(0, ledger.fact - unmarkedHours);
  const aheadHours = Math.max(0, ledger.forecast - ledger.fact);
  const pct = (hours: number) => (hours / scale) * 100;
  return { marked: pct(markedHours), unmarked: pct(unmarkedHours), ahead: pct(aheadHours), planAt: pct(ledger.plan) };
}

/** Речення смужки для читача екрана. */
export function barLabel(row: JournalHealthRowDto, hoursPerPair: number): string {
  const { ledger, journal } = row;
  if (!ledger) return progressLine(row);
  const parts = [`План ${ledger.plan}\u00a0год`, `проведено ${ledger.fact}`];
  if (journal.emptyCount > 0) parts.push(`з них без відмітки ${Math.min(ledger.fact, journal.emptyCount * hoursPerPair)}`);
  if (ledger.forecast > ledger.fact) parts.push(`за розкладом ще ${ledger.forecast - ledger.fact}`);
  return `${parts.join(', ')}.`;
}

/** Що не так, одним реченням, для рядка проблеми. */
export function issueText(row: JournalHealthRowDto, issue: JournalHealthIssue): string {
  const { journal, ledger, topics } = row;
  switch (issue) {
    case 'EMPTY_PAIRS':
      return `${capitalize(countLabel(journal.emptyCount, EMPTY_PAIR_FORMS))}: жодної позначки чи оцінки. Якщо всі були присутні, натисніть «Усі присутні» в перекличці.`;
    case 'ORPHANED_COLUMNS':
      return journal.orphanCount === 1
        ? 'Стовпець без пари: пару скасували чи перенесли, а записи лишились. Перенесіть їх або видаліть стовпець.'
        : `${capitalize(countLabel(journal.orphanCount, COLUMN_FORMS))} без пари: пари скасували чи перенесли, а записи лишились.`;
    case 'OUT_OF_SYNC': {
      if (!ledger) return 'Журнал не збігається з розкладом.';
      const diff = journal.heldHours - ledger.fact;
      return diff < 0
        ? `У журналі ${journal.heldHours}\u00a0год, в обліку ${ledger.fact}: бракує стовпців для ${-diff}\u00a0год пар із розкладу.`
        : `У журналі ${journal.heldHours}\u00a0год, в обліку ${ledger.fact}: у журналі на ${diff}\u00a0год більше, ніж у розкладі.`;
    }
    case 'TOPIC_LAG':
      return topics
        ? `${capitalize(countLabel(topics.lagPairs, LAG_FORMS))}, хоча в плані вони є. Пройдено ${topics.coveredTopics} з ${topics.topics} тем.`
        : 'Пари без теми.';
    case 'BEHIND_PLAN':
      return ledger
        ? `Розклад не покриває план: до кінця семестру бракує ${ledger.hoursBehind}\u00a0год.`
        : 'Розклад не покриває план.';
    case 'NO_GRADEBOOK':
      return 'Дисципліна є в навантаженні, а журналу ще немає.';
  }
}

/** Куди веде «Відкрити журнал»: кабінет викладача чи адмінка; `col` — підсвітити стовпець. */
export function gradebookHref(scope: JournalHealthScope, gradebookId: string, columnId?: string): string {
  const base = scope === 'admin' ? `/admin/journals/${gradebookId}` : `/me/journal/${gradebookId}`;
  return columnId ? `${base}?col=${encodeURIComponent(columnId)}` : base;
}

/** «Відмітити»: перекличка саме цієї пари. */
export function rollCallHref(pair: JournalHealthEmptyPairDto): string {
  return `/me/journal/now?columnId=${encodeURIComponent(pair.columnId)}`;
}

/** «пн, 16.11 · 3 пара, 12 записів». */
export function orphanLabel(orphan: JournalHealthOrphanDto): string {
  return `${pairLabel(orphan)}, ${countLabel(orphan.entries, ENTRY_FORMS)}`;
}

/** «Мій журнал / Заміна / Куратор» — як у списку журналів; власник без підпису. */
export function roleLabel(row: JournalHealthRowDto): string | null {
  switch (row.role) {
    case 'SUBSTITUTE':
      return 'Заміна';
    case 'CURATOR':
      return 'Куратор';
    case 'OWNER':
    case 'ADMIN':
    case 'VIEWER':
    case null:
      return null;
  }
}

/** Рядки, які показати: усі чи лише з проблемами. */
export function visibleRows(dto: JournalHealthDto, show: 'issues' | 'all'): JournalHealthRowDto[] {
  return show === 'all' ? dto.rows : dto.rows.filter((row) => row.issues.length > 0);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
