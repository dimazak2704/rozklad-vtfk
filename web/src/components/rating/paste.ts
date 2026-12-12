/**
 * Coefficients pasted from Google Sheets (TSV from the clipboard). Two shapes:
 * - «Дисципліна ⇥ Коефіцієнт» rows (a header row is skipped), matched by name — the order does not matter;
 * - one column of numbers, applied to the disciplines in the order the page lists them.
 * Nothing is saved here: the page puts the values into the draft and the admin saves them.
 */
import type { RatingCoefficientRow } from '@/api/rating';
import { COEFFICIENT_MAX, COEFFICIENT_SCALE } from './constants';
import { countLabel } from '@/lib/labels';

export interface PastedValue {
  disciplineId: string;
  disciplineName: string;
  coefficient: number;
}

export interface PasteProblem {
  /** Line number in the pasted text, from 1. */
  line: number;
  text: string;
  message: string;
}

export interface PasteResult {
  mode: 'names' | 'order';
  values: PastedValue[];
  problems: PasteProblem[];
}

/** «Основи програмування», «основи  програмування.», «Основи програмування» with ' or ’ — the same discipline. */
export function normalizeName(name: string): string {
  return name
    .toLocaleLowerCase('uk-UA')
    .replace(/['’`ʹʻ]/g, 'ʼ')
    .replace(/\s+/g, ' ')
    .replace(/[.\s]+$/, '')
    .trim();
}

const NUMBER = /^\d+(?:[.,]\d+)?$/;

/** A coefficient cell: above 0, at most 10, at most three digits after the comma, or the reason it is not. */
export function parseCoefficient(raw: string): { value: number } | { error: string } {
  const text = raw.trim().replace(/\s/g, '');
  if (!NUMBER.test(text)) return { error: `«${raw.trim()}» — не число.` };
  const [, part = ''] = text.split(/[.,]/);
  if (part.length > COEFFICIENT_SCALE) return { error: 'Не більше трьох знаків після коми.' };
  const value = Number(text.replace(',', '.'));
  if (value <= 0 || value > COEFFICIENT_MAX) return { error: 'Коефіцієнт — більше 0 і не більше 10.' };
  return { value };
}

export function parsePastedCoefficients(text: string, rows: readonly RatingCoefficientRow[]): PasteResult {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((raw, index) => ({ line: index + 1, cells: raw.split('\t').map((cell) => cell.trim()), raw: raw.trim() }))
    .filter((entry) => entry.raw !== '');

  const named = lines.some((entry) => entry.cells.filter((cell) => cell !== '').length >= 2);
  return named ? byName(lines, rows) : byOrder(lines, rows);
}

type Line = { line: number; cells: string[]; raw: string };

function byName(lines: Line[], rows: readonly RatingCoefficientRow[]): PasteResult {
  const index = new Map(rows.flatMap((row) => [[normalizeName(row.discipline.shortName), row], [normalizeName(row.discipline.name), row]] as const));
  const seen = new Map<string, number>();
  const values: PastedValue[] = [];
  const problems: PasteProblem[] = [];

  lines.forEach((entry, position) => {
    const cells = entry.cells.filter((cell) => cell !== '');
    const name = cells[0] ?? '';
    const last = cells[cells.length - 1] ?? '';
    if (cells.length < 2) {
      problems.push({ line: entry.line, text: entry.raw, message: 'Потрібні два стовпці: дисципліна й коефіцієнт.' });
      return;
    }
    const parsed = parseCoefficient(last);
    if ('error' in parsed) {
      // the first line with words in both cells is the header row of the sheet
      if (position === 0 && !NUMBER.test(last.replace(/\s/g, ''))) return;
      problems.push({ line: entry.line, text: entry.raw, message: parsed.error });
      return;
    }
    const row = index.get(normalizeName(name));
    if (!row) {
      problems.push({ line: entry.line, text: entry.raw, message: `«${name}» немає серед дисциплін цього курсу.` });
      return;
    }
    const earlier = seen.get(row.discipline.id);
    if (earlier !== undefined) {
      problems.push({ line: entry.line, text: entry.raw, message: `«${row.discipline.name}» уже є в рядку ${earlier}.` });
      return;
    }
    seen.set(row.discipline.id, entry.line);
    values.push({ disciplineId: row.discipline.id, disciplineName: row.discipline.name, coefficient: parsed.value });
  });

  return { mode: 'names', values, problems };
}

function byOrder(lines: Line[], rows: readonly RatingCoefficientRow[]): PasteResult {
  const values: PastedValue[] = [];
  const problems: PasteProblem[] = [];
  // a header cell above a column of numbers («Коефіцієнт»)
  const body = lines.length > 0 && !NUMBER.test((lines[0]!.cells.find((c) => c !== '') ?? '').replace(/\s/g, '')) ? lines.slice(1) : lines;

  if (body.length > rows.length) {
    problems.push({
      line: body[rows.length]!.line,
      text: body[rows.length]!.raw,
      message: `Вставлено ${countLabel(body.length, ['число', 'числа', 'чисел'])}, а дисциплін — ${rows.length}. Скопіюйте й назви, щоб звірити за ними.`,
    });
    return { mode: 'order', values, problems };
  }
  body.forEach((entry, position) => {
    const row = rows[position]!;
    const parsed = parseCoefficient(entry.cells.find((c) => c !== '') ?? '');
    if ('error' in parsed) problems.push({ line: entry.line, text: entry.raw, message: parsed.error });
    else values.push({ disciplineId: row.discipline.id, disciplineName: row.discipline.name, coefficient: parsed.value });
  });
  return { mode: 'order', values, problems };
}
