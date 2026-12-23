/**
 * Облік годин у інтерфейсі: стани, їхня важливість, посилання на «Заміни» для пропозицій і місяці
 * статистики викладачів. Розрахунки плану/факту робить сервер (DOMAIN §9) — тут лише подання.
 */
import type { AccountingRow } from '@/api/accounting';
import type { AccountingStatus, TeacherStatsDto } from '@/api/types';
import type { BadgeTone } from '@/components/ui';
import { formatNumericDate } from '@/lib/date';
import { countLabel, MONTHS_NOMINATIVE, PAIR_FORMS_ACC, plural } from '@/lib/labels';

/**
 * «Не вистачить» посеред семестру — прогноз, а не помилка: нейтральне чорнило. Найсильніший тон —
 * у перевищення, бо зайві години треба оформити розпорядженням.
 */
export const STATUS_TONE: Record<AccountingStatus, BadgeTone> = {
  FINISHED: 'accent',
  WILL_OVERRUN: 'change',
  WILL_UNDERRUN: 'neutral',
  ON_TRACK: 'neutral',
};

/** Від найважливішого: що перевищить і що не встигне — першими. */
export const STATUS_ORDER: Record<AccountingStatus, number> = {
  WILL_OVERRUN: 0,
  WILL_UNDERRUN: 1,
  FINISHED: 2,
  ON_TRACK: 3,
};

type StatusRow = Pick<AccountingRow, 'status' | 'plan' | 'forecast'> & Partial<Pick<AccountingRow, 'suggestion'>>;

/** План уже вичитано, а в розкладі ще стоять пари: стільки годин зайві. */
export function surplusHours(row: StatusRow): number {
  return row.status === 'FINISHED' && row.forecast > row.plan ? row.forecast - row.plan : 0;
}

const SURPLUS_PAIR_FORMS = ['пара зайва', 'пари зайві', 'пар зайвих'] as const;

/**
 * Підпис стану з числом: «Перевищить на 22 год», «Не вистачить 6 год». Вичитана дисципліна з парами після плану —
 * «Вичитано · 2 пари зайві» (число пар — з пропозиції сервера, бо годин у парі він знає сам).
 */
export function statusLabel(row: StatusRow): string {
  switch (row.status) {
    case 'FINISHED': {
      const hours = surplusHours(row);
      if (hours === 0) return 'Вичитано';
      const pairs = row.suggestion?.kind === 'DISCIPLINE_FINISHED' ? row.suggestion.lessons : 0;
      return pairs > 0 ? `Вичитано · ${countLabel(pairs, SURPLUS_PAIR_FORMS)}` : `Вичитано · ${hours}\u00a0год понад план`;
    }
    case 'WILL_OVERRUN':
      return `Перевищить на ${row.forecast - row.plan}\u00a0год`;
    case 'WILL_UNDERRUN':
      return `Не вистачить ${row.plan - row.forecast}\u00a0год`;
    case 'ON_TRACK':
      return 'За планом';
  }
}

/**
 * Стан одним реченням для читача екрана: «Вичитано 03.12.2026 · 2 пари зайві», «За планом; буде вичитано 18.12.2026».
 * Минулий час — для вже вичитаного, майбутній — для прогнозу.
 */
export function statusSentence(row: StatusRow & Pick<AccountingRow, 'forecastFinishDate'>): string {
  const label = statusLabel(row);
  const date = row.forecastFinishDate ? formatNumericDate(row.forecastFinishDate) : null;
  if (!date) return label;
  if (row.status === 'FINISHED') return label.replace('Вичитано', `Вичитано ${date}`);
  return `${label}; план буде вичитано ${date}`;
}

export type StatusFilter = 'attention' | 'all' | AccountingStatus;

/** Колір слова стану в рядку (крапка + слово, без «таблички»). */
export const STATUS_TEXT: Record<AccountingStatus, string> = {
  FINISHED: 'text-add',
  WILL_OVERRUN: 'text-change',
  WILL_UNDERRUN: 'text-muted',
  ON_TRACK: 'text-secondary',
};

/** Колір крапки рядка: вичитана дисципліна із зайвими парами — бурштин, як перевищення, а не «усе гаразд». */
export function statusTextClass(row: StatusRow): string {
  return surplusHours(row) > 0 ? STATUS_TEXT.WILL_OVERRUN : STATUS_TEXT[row.status];
}

/**
 * Дія з пропозиції сервера одним коротким реченням: «Не вистачає 4 год: додати 2 пари» → «Додати 2 пари».
 * Стан уже сказано словом поруч, тому повторювати «не вистачає» не треба. Дата зі стану лишається в дії:
 * «Вичитано 3 грудня: зняти 2 пари після цієї дати» → «Зняти 2 пари після 3 грудня» (на телефоні й для читача
 * екрана іншої дати в рядку немає).
 */
export function suggestionAction(suggestion: { kind: 'DISCIPLINE_FINISHED' | 'ADDITIONAL'; text: string }): string {
  const [head = '', ...rest] = suggestion.text.split(':');
  let tail = rest.join(':').trim();
  const date = /^Вичитано\s+(.+)$/.exec(head.trim())?.[1];
  if (date) tail = tail.replace('цієї дати', date);
  if (tail) return tail.charAt(0).toLocaleUpperCase('uk') + tail.slice(1);
  return suggestion.kind === 'DISCIPLINE_FINISHED' ? 'Оформити «Вичит.»' : 'Додати пари';
}

const DISCIPLINE_FORMS = ['дисципліна', 'дисципліни', 'дисциплін'] as const;

const NEED_FORMS = ['потребує', 'потребують', 'потребують'] as const;
const OVERRUN_FORMS = ['перевищить', 'перевищать', 'перевищать'] as const;
const HAS_SURPLUS_FORMS = ['має', 'мають', 'мають'] as const;

/**
 * Один підсумок замість ряду лічильників — тим самим числом, що й фільтр «Потребують уваги»:
 * «95 дисциплін потребують уваги, з них 1 перевищить план.» / «Усі дисципліни йдуть за планом.»
 * Перевищення й зайві пари після вичитаного плану — окремо, бо ці години треба зняти або оформити розпорядженням.
 */
export function accountingSummary(rows: ReadonlyArray<StatusRow>, attention: number): string {
  if (rows.length === 0) return 'Плану годин у цьому семестрі ще немає.';
  if (attention === 0) return 'Усі дисципліни йдуть за планом.';
  const over = rows.filter((row) => row.status === 'WILL_OVERRUN').length;
  const surplus = rows.filter((row) => surplusHours(row) > 0).length;
  const head = `${attention}\u00a0${plural(attention, DISCIPLINE_FORMS)} ${plural(attention, NEED_FORMS)} уваги`;
  const parts: string[] = [];
  if (over > 0) parts.push(`${over} ${plural(over, OVERRUN_FORMS)} план`);
  if (surplus > 0) parts.push(`${surplus} ${plural(surplus, HAS_SURPLUS_FORMS)} зайві пари`);
  if (parts.length === 0) return `${head}.`;
  return `${head}, з них ${parts.join(', ')}.`;
}

/** Потребує дії диспетчера: є пропозиція або прогноз розходиться з планом. */
export function needsAttention(row: AccountingRow): boolean {
  return row.status === 'WILL_OVERRUN' || row.status === 'WILL_UNDERRUN' || Boolean(row.suggestion);
}

export function matchesFilter(row: AccountingRow, filter: StatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'attention') return needsAttention(row);
  return row.status === filter;
}

/**
 * План є, а в розкладі групи цієї дисципліни немає зовсім: жодної пари, ні проведеної, ні майбутньої. Тут потрібна одна
 * правка розкладу, а не десятки окремих додаткових пар.
 */
export function missingFromTimetable(row: Pick<AccountingRow, 'plan' | 'forecast'>): boolean {
  return row.plan > 0 && row.forecast === 0;
}

/** Редактор розкладу з пошуком групи (параметр `q`, useEditorUrlState). */
export function timetableLink(row: Pick<AccountingRow, 'group'>): string {
  return `/admin/timetable?${new URLSearchParams({ q: row.group.code }).toString()}`;
}

/**
 * Посилання на «Заміни» для пропозиції: дата (робоча дата сторінки — параметр `date`), група й
 * дисципліна, яку стосується дія. «Вичитано» — з першої зайвої пари; «додати пари» — без дати.
 */
export function changesLink(row: AccountingRow): string | null {
  const suggestion = row.suggestion;
  if (!suggestion) return null;
  const params = new URLSearchParams({
    group: row.group.id,
    discipline: row.discipline.id,
    suggest: suggestion.kind,
  });
  if (suggestion.fromDate) params.set('date', suggestion.fromDate);
  // скільки пар бракує — форма «Додаткова пара» нагадує про це диспетчеру
  if (suggestion.kind === 'ADDITIONAL' && suggestion.lessons > 0) params.set('lessons', String(suggestion.lessons));
  return `/admin/changes?${params.toString()}`;
}

/** `2026-10` ± n місяців. */
export function shiftMonth(month: string, delta: number): string {
  const [year = 0, mon = 1] = month.split('-').map(Number);
  const index = year * 12 + (mon - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** «жовтень 2026». */
export function monthLabel(month: string): string {
  const [year, mon = 1] = month.split('-').map(Number);
  return `${MONTHS_NOMINATIVE[mon - 1] ?? ''} ${year}`;
}

/** Межі шкали смуги годин: трохи більше за найбільше з плану й прогнозу. */
export function barScale(row: Pick<AccountingRow, 'plan' | 'forecast'>): number {
  return Math.max(row.plan, row.forecast, 1) * 1.04;
}

/** Частина смуги «Хід»: проміжок годин [from, to] або риска плану (from = to = план). */
export type BarSegmentKind = 'fact' | 'planned' | 'shortfall' | 'surplus' | 'plan';

export interface BarSegment {
  kind: BarSegmentKind;
  from: number;
  to: number;
  /** Скільки годин називає підказка. */
  hours: number;
  /** «Бракує до плану» — назва, як у легенді. */
  label: string;
  /** Одна коротка причина: що це означає для диспетчера. */
  hint: string;
  /**
   * Частину виділено кольором чи штрихуванням: лише коли стан теж про це каже. Розбіжність у межах допуску
   * (до 1 пари, стан «За планом») смуга малює нейтрально, щоб не сперечатися зі словом стану.
   */
  emphasis: boolean;
}

/**
 * Смуга «Хід» по частинах, зліва направо: вичитано → заплановано далі → бракує до плану або понад план, і риска
 * плану між ними. Частини не перекриваються, тож під курсором завжди одна. Кольори погоджені зі станом сервера
 * (HoursLedger): штрихування — лише «Не вистачить», бурштин — лише «Перевищить» чи «Вичитано» з зайвими парами.
 */
export function barSegments(row: Pick<AccountingRow, 'plan' | 'fact' | 'forecast' | 'status' | 'forecastFinishDate'>): BarSegment[] {
  const { plan, fact, forecast, status } = row;
  const surplusShown = forecast > Math.max(plan, fact) && (status === 'WILL_OVERRUN' || status === 'FINISHED');
  // зайві — лише майбутні пари після плану: уже вичитане не зняти
  const plannedEnd = surplusShown ? Math.max(fact, plan) : forecast;
  const out: BarSegment[] = [];
  if (fact > 0) {
    out.push({
      kind: 'fact',
      from: 0,
      to: fact,
      hours: fact,
      label: 'Вичитано',
      hint: fact > plan ? `Пари, що вже минули, — на ${fact - plan}\u00a0год більше за план` : 'Пари, що вже минули',
      emphasis: false,
    });
  }
  if (plannedEnd > fact) {
    out.push({
      kind: 'planned',
      from: fact,
      to: plannedEnd,
      hours: plannedEnd - fact,
      label: 'Заплановано далі',
      hint: `Пари в розкладі до кінця семестру; разом буде ${forecast}\u00a0год`,
      emphasis: false,
    });
  }
  if (surplusShown) {
    const from = Math.max(fact, plan);
    out.push({
      kind: 'surplus',
      from,
      to: forecast,
      hours: forecast - from,
      label: 'Понад план',
      hint: status === 'FINISHED' ? 'План уже вичитано: ці пари в розкладі зайві' : 'Ці пари в розкладі зайві: план буде вичитано раніше',
      emphasis: true,
    });
  }
  if (forecast < plan) {
    const emphasis = status === 'WILL_UNDERRUN';
    out.push({
      kind: 'shortfall',
      from: forecast,
      to: plan,
      hours: plan - forecast,
      label: 'Бракує до плану',
      hint: emphasis ? 'До кінця семестру в розкладі замало пар' : 'У межах допуску — до 1 пари, дій не треба',
      emphasis,
    });
  }
  out.push({ kind: 'plan', from: plan, to: plan, hours: plan, label: 'План', hint: planTickHint(row), emphasis: false });
  // риска — у порядку зліва направо, щоб стрілки ходили смугою послідовно
  return out.sort((a, b) => (a.from + a.to) / 2 - (b.from + b.to) / 2 || (a.kind === 'plan' ? 1 : b.kind === 'plan' ? -1 : 0));
}

function planTickHint(row: Pick<AccountingRow, 'plan' | 'fact' | 'forecast' | 'status' | 'forecastFinishDate'>): string {
  const date = row.forecastFinishDate ? formatNumericDate(row.forecastFinishDate) : null;
  const when = date ? (row.status === 'FINISHED' ? `Вичитано ${date}` : `Буде вичитано ${date}`) : null;
  const drift =
    row.status === 'ON_TRACK' && row.forecast > row.plan
      ? `прогноз на ${row.forecast - row.plan}\u00a0год більший — у межах допуску`
      : null;
  if (when && drift) return `${when}; ${drift}`;
  if (when) return when;
  if (drift) return drift.charAt(0).toLocaleUpperCase('uk') + drift.slice(1);
  return row.forecast < row.plan ? 'За розкладом план не буде вичитано' : 'Години на тиждень за тижні теорії групи';
}

/**
 * Яка частина під точкою смуги (у годинах). Риска плану вузька, тож має запас `tickReach` годин з обох боків
 * і перемагає проміжок під собою. За межами всіх проміжків (запас шкали праворуч) — найближча частина.
 */
export function segmentAt(segments: readonly BarSegment[], hours: number, tickReach: number): number | null {
  if (segments.length === 0) return null;
  const tick = segments.findIndex((s) => s.kind === 'plan');
  if (tick >= 0 && Math.abs(hours - (segments[tick] as BarSegment).from) <= tickReach) return tick;
  let nearest: number | null = null;
  let distance = Number.POSITIVE_INFINITY;
  segments.forEach((s, index) => {
    if (s.kind === 'plan') return;
    if (hours >= s.from && hours < s.to) {
      nearest = index;
      distance = -1;
      return;
    }
    const d = Math.min(Math.abs(hours - s.from), Math.abs(hours - s.to));
    if (d < distance) {
      nearest = index;
      distance = d;
    }
  });
  return nearest ?? (tick >= 0 ? tick : null);
}

const SUBSTITUTION_FORMS = ['заміна', 'заміни', 'замін'] as const;

/** Рядок викладача на телефоні одним реченням: «2 заміни · 4 год · пропустив 1 пару». */
export function teacherStatsCaption(s: Pick<TeacherStatsDto, 'substitutionsCount' | 'substitutionsHours' | 'missedCount'>): string {
  const parts = [s.substitutionsCount > 0 ? countLabel(s.substitutionsCount, SUBSTITUTION_FORMS) : 'замін не було'];
  if (s.substitutionsHours > 0) parts.push(`${s.substitutionsHours}\u00a0год`);
  if (s.missedCount > 0) parts.push(`пропустив ${countLabel(s.missedCount, PAIR_FORMS_ACC)}`);
  return parts.join(' · ');
}
