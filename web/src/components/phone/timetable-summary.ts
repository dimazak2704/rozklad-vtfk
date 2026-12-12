import type { TimetableVersionDto } from '@/api/types';
import { formatNumericDate } from '@/lib/date';
import { countLabel } from '@/lib/labels';

const HARD_FORMS = ['жорсткий конфлікт', 'жорсткі конфлікти', 'жорстких конфліктів'] as const;

/** Рядок зведення «назва — число». */
export interface SummaryFact {
  key: string;
  label: string;
  value: number;
}

/**
 * Речення про якість версії для телефона: головне — чи можна її опублікувати. Опублікована чи архівна версія
 * публікацію не чекає, тож для неї конфлікти — просто факт.
 */
export function qualitySentence(version: Pick<TimetableVersionDto, 'status'>, hardCount: number): { text: string; blocking: boolean } {
  if (hardCount <= 0) return { text: 'Жорстких конфліктів немає.', blocking: false };
  const count = countLabel(hardCount, HARD_FORMS);
  // «1 / 21 конфлікт не дає», «2 / 75 конфліктів не дають»
  const verb = hardCount % 10 === 1 && hardCount % 100 !== 11 ? 'не дає' : 'не дають';
  if (version.status === 'DRAFT') return { text: `${count} ${verb} опублікувати цю чернетку.`, blocking: true };
  return { text: `У версії ${count}.`, blocking: false };
}

/** «Зараз діє «…» з 01.09.2026» — коли переглядають не ту версію, що діє. */
export function publishedNote(version: Pick<TimetableVersionDto, 'id'>, published: TimetableVersionDto | null): string | null {
  if (!published || published.id === version.id) return null;
  const from = published.effectiveFrom ? ` з ${formatNumericDate(published.effectiveFrom)}` : '';
  return `Зараз діє «${published.name}»${from}.`;
}

/**
 * Числа зведення: пари й попередження є завжди, показники якості — лише коли версію вже проаналізовано
 * (`metrics` може бути null у щойно створеної порожньої версії; тоді їх не вигадуємо).
 */
export function summaryFacts(version: TimetableVersionDto): SummaryFact[] {
  const facts: SummaryFact[] = [
    { key: 'lessons', label: 'Пар у шаблоні', value: version.lessonCount },
    { key: 'soft', label: 'Попередження', value: version.softWarnings },
  ];
  const metrics = version.metrics;
  if (metrics) {
    facts.push(
      { key: 'groupWindows', label: 'Вікна груп', value: metrics.groupWindows },
      { key: 'teacherWindows', label: 'Вікна викладачів', value: metrics.teacherWindows },
      { key: 'brokenDays', label: 'Рвані дні', value: metrics.brokenDays },
    );
  }
  return facts;
}
