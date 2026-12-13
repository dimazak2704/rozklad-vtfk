/**
 * Чиста логіка сторінки «Питання» (A-02): фішки запиту з чернетки DSL, правки фішок, речення над результатом,
 * клітинки таблиці й рядки експорту. Без React — легко перевірити тестами.
 */
import {
  ASK_LIMIT_MAX,
  COMPARATOR_LABEL,
  formatAskNumber,
  formatAskPeriod,
  GROUP_BY_LABEL,
  METRIC_LABEL,
  ORDER_LABEL,
  type AskColumn,
  type AskOptions,
  type AskResultDto,
  type AskResultRow,
  type ChipField,
  type QueryDsl,
  type QueryGroupBy as CompleteGroupBy,
  type QueryMetric,
} from '@/api/ask';
import { plural } from '@/lib/labels';

/** Фішка на екрані: що вона редагує, що на ній написано і чи це порожнє місце («оберіть групу», «+ поріг»). */
export interface ChipView {
  field: ChipField;
  /** Текст на фішці. */
  label: string;
  /** Що це за частина питання — для читача екрана: «Група: 4КІ1». */
  name: string;
  /**
   * `set` — частина є; `missing` — обовʼязкова частина, без якої рахувати не можна;
   * `optional` — необовʼязкова, яку можна додати («+ поріг»).
   */
  state: 'set' | 'missing' | 'optional';
}

const FIELD_NAME: Record<ChipField, string> = {
  metric: 'Що рахуємо',
  group: 'Група',
  discipline: 'Дисципліна',
  student: 'Студент',
  period: 'Період',
  threshold: 'Поріг',
  groupBy: 'Рядки',
  order: 'Порядок',
  limit: 'Кількість рядків',
};

export function fieldName(field: ChipField): string {
  return FIELD_NAME[field];
}

export interface ChipNames {
  /** «Прізвище Імʼя» студента з відповіді сервера (у DSL лише id). */
  student: string | null;
}

/**
 * Фішки чернетки в порядку речення: що, де, хто, коли, умова, як показати. Обовʼязкові порожні частини стоять
 * на своєму місці як «оберіть…», необовʼязкові відсутні — у кінці як «+ …».
 */
export function chipsFor(dsl: QueryDsl, options: AskOptions | null, names: ChipNames): ChipView[] {
  const chips: ChipView[] = [];
  const add = (field: ChipField, label: string, state: ChipView['state']) => chips.push({ field, label, name: FIELD_NAME[field], state });

  add('metric', dsl.metric ? METRIC_LABEL[dsl.metric] : 'оберіть, що рахувати', dsl.metric ? 'set' : 'missing');
  const groupId = dsl.scope?.groupId ?? null;
  const groupCode = groupId ? (options?.groups.find((g) => g.id === groupId)?.code ?? 'група') : null;
  add('group', groupCode ?? 'оберіть групу', groupCode ? 'set' : 'missing');
  const disciplineId = dsl.scope?.disciplineId ?? null;
  if (disciplineId) add('discipline', options?.disciplines.find((d) => d.id === disciplineId)?.shortName ?? 'дисципліна', 'set');
  if (dsl.scope?.studentId) add('student', names.student ?? 'студент', 'set');
  const from = dsl.period?.from ?? null;
  const to = dsl.period?.to ?? null;
  add('period', from && to ? formatAskPeriod(from, to) : 'оберіть період', from && to ? 'set' : 'missing');
  if (dsl.comparator && dsl.threshold !== null) add('threshold', `${COMPARATOR_LABEL[dsl.comparator]} ${formatAskNumber(dsl.threshold)}`, 'set');
  add('groupBy', dsl.groupBy ? GROUP_BY_LABEL[dsl.groupBy] : 'оберіть рядки', dsl.groupBy ? 'set' : 'missing');
  add('order', ORDER_LABEL[dsl.order ?? 'DESC'], 'set');
  if (dsl.limit !== null && dsl.limit < ASK_LIMIT_MAX) add('limit', `перші ${dsl.limit}`, 'set');

  if (!disciplineId && !dsl.scope?.studentId) add('discipline', '+ дисципліна', 'optional');
  if (!(dsl.comparator && dsl.threshold !== null)) add('threshold', '+ поріг', 'optional');
  if (dsl.limit === null || dsl.limit >= ASK_LIMIT_MAX) add('limit', '+ кількість рядків', 'optional');
  return chips;
}

/** Порожній запит, з якого починається ручне налаштування фішок. */
export function emptyDsl(): QueryDsl {
  return { metric: null, scope: null, period: null, comparator: null, threshold: null, groupBy: 'STUDENT', order: 'DESC', limit: ASK_LIMIT_MAX };
}

/** Інша група: дисципліна й студент належали старій групі — прибираємо їх. */
export function withGroup(dsl: QueryDsl, groupId: string): QueryDsl {
  if (dsl.scope?.groupId === groupId) return dsl;
  return { ...dsl, scope: { groupId, disciplineId: null, studentId: null } };
}

export function withDiscipline(dsl: QueryDsl, disciplineId: string | null): QueryDsl {
  return { ...dsl, scope: { groupId: dsl.scope?.groupId ?? null, studentId: dsl.scope?.studentId ?? null, disciplineId } };
}

/** Без студента: питання знову про всю групу, рядки — по студентах. */
export function withoutStudent(dsl: QueryDsl): QueryDsl {
  return { ...dsl, scope: { groupId: dsl.scope?.groupId ?? null, disciplineId: dsl.scope?.disciplineId ?? null, studentId: null }, groupBy: 'STUDENT' };
}

/** Одиниця значення метрики для речень і полів порогу. */
export function metricUnit(metric: QueryMetric | null): 'год' | 'бал' | '' {
  if (metric === 'ABSENCE_HOURS' || metric === 'UNEXCUSED_HOURS') return 'год';
  if (metric === 'AVERAGE_GRADE') return 'бал';
  return '';
}

// ───────────────────────── Результат ─────────────────────────

const ROW_NOUN: Record<CompleteGroupBy, [string, string, string]> = {
  STUDENT: ['студент', 'студенти', 'студентів'],
  DISCIPLINE: ['дисципліна', 'дисципліни', 'дисциплін'],
  STUDENT_DISCIPLINE: ['рядок', 'рядки', 'рядків'],
  GROUP: ['рядок', 'рядки', 'рядків'],
};

/**
 * Одне речення над таблицею: «3 студенти більше 20 год» / «Нікого не знайдено…» / «Показано перші 10 з 24».
 * Число — з іменником, нуль словами (DESIGN §7).
 */
export function resultSentence(result: AskResultDto): string {
  const { dsl, total, rows, truncated } = result;
  const nouns = ROW_NOUN[dsl.groupBy];
  if (total === 0) {
    return dsl.comparator ? 'За цією умовою нікого не знайдено.' : 'За цей період даних немає.';
  }
  const unit = metricUnit(dsl.metric);
  const condition =
    dsl.comparator && dsl.threshold !== null ? ` — ${COMPARATOR_LABEL[dsl.comparator]} ${formatAskNumber(dsl.threshold)}${unit ? ` ${unit}` : ''}` : '';
  const head = `${total} ${plural(total, nouns)}${condition}`;
  return truncated ? `${head}. Показано перші ${rows.length}.` : `${head}.`;
}

/** Текст клітинки результату (для таблиці, CSV і XLSX). `—` — порожньо. */
export function cellText(row: AskResultRow, key: AskColumn['key']): string {
  switch (key) {
    case 'student':
      return row.student?.name ?? '—';
    case 'discipline':
      return row.discipline?.shortName ?? '—';
    case 'group':
      return row.group?.code ?? '—';
    case 'value':
      return formatAskNumber(row.value);
    case 'secondary':
      return row.secondary === null ? '—' : formatAskNumber(row.secondary);
  }
}

/** Значення для файлу: числа — числами (XLSX рахує їх), решта — текстом. */
export function cellValue(row: AskResultRow, key: AskColumn['key']): string | number | null {
  if (key === 'value') return row.value;
  if (key === 'secondary') return row.secondary;
  const text = cellText(row, key);
  return text === '—' ? null : text;
}

export const rowKey = (row: AskResultRow, index: number) =>
  [row.student?.id, row.discipline?.id, row.group?.id].filter(Boolean).join('|') || String(index);

/** Таблиця для файлу: шапка з підписів стовпців і рядки значень. */
export function exportTable(result: AskResultDto): { header: string[]; rows: Array<Array<string | number | null>> } {
  return {
    header: result.columns.map((c) => c.label),
    rows: result.rows.map((row) => result.columns.map((c) => cellValue(row, c.key))),
  };
}

/** Назва файлу: «Питання 4КІ1 2026-12-12». Без символів, які не любить файлова система. */
export function exportName(result: AskResultDto, options: AskOptions | null, today: string): string {
  const code = options?.groups.find((g) => g.id === result.dsl.scope.groupId)?.code ?? '';
  return `Питання ${code} ${today}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The group the example questions name: the first curated group, else the first group the person teaches. `null`
 * (an admin without classes) — the examples name no group, so a tap never asks about a group the person cannot read.
 */
export function exampleGroup(curated: ReadonlyArray<{ code: string }>, owned: ReadonlyArray<{ role: string; group: { code: string } }> | undefined): string | null {
  const first = curated[0];
  if (first) return first.code;
  const codes = (owned ?? []).filter((row) => row.role === 'OWNER').map((row) => row.group.code);
  return codes.sort((a, b) => a.localeCompare(b, 'uk'))[0] ?? null;
}

/** Three tappable example questions (with the group when one is known). */
export function exampleQuestions(group: string | null): string[] {
  if (group === null) {
    return ['хто має більше 20 год пропусків за жовтень', 'середній бал по дисциплінах', 'топ 5 за пропусками без поважної причини минулого тижня'];
  }
  return [
    `хто має більше 20 год пропусків у ${group} за жовтень`,
    `середній бал ${group} по дисциплінах`,
    `топ 5 за пропусками без поважної причини в ${group} минулого тижня`,
  ];
}
