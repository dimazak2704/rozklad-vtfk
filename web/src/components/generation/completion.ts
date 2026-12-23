/** Сповіщення про завершену задачу генератора. Окремо від model.ts: його показує макет панелі, а не лише сторінка генератора. */
import { jobHardScore, solvedWithConflicts } from '@/api/generation';
import type { GenerationJobDto, Uuid } from '@/api/types';
import { countLabel } from '@/lib/labels';

/** Диспетчер зупинив задачу, і найкращий варіант на той момент став чернеткою (core: SOLVED + `STOPPED`). */
export function stoppedManually(job: Pick<GenerationJobDto, 'status' | 'stopReason'>): boolean {
  return job.status === 'SOLVED' && job.stopReason === 'STOPPED';
}

/**
 * Один id сповіщень задачі: «запущено» → «зупиняємо» → «зупинено / завершено» замінюють одне одне,
 * а не складаються стосом над результатом.
 */
export function generationToastId(jobId: Uuid): string {
  return `generation-job-${jobId}`;
}

export interface CompletionNotice {
  level: 'success' | 'warning' | 'error';
  title: string;
  description: string;
  /** `generationToastId` задачі: заміняє її «запущено» чи «зупиняємо». */
  id: string;
}

/**
 * Сповіщення про завершену задачу (SSE `generation.completed`). Готово без конфліктів — успіх; готово з
 * жорсткими конфліктами — попередження з їх кількістю, а не зелена галочка поруч із «Готово з конфліктами»
 * (genfix B6). Скасування сповіщення не має, а про помилку — `failureNotice`.
 */
export function completionNotice(job: GenerationJobDto): CompletionNotice | null {
  if (job.status !== 'SOLVED') return null;
  const id = generationToastId(job.id);
  if (solvedWithConflicts(job)) {
    const hard = Math.abs(jobHardScore(job) ?? 0);
    return {
      id,
      level: 'warning',
      title: stoppedManually(job) ? 'Генерацію зупинено з конфліктами' : 'Генерацію завершено з конфліктами',
      description: `Чернетку збережено, але в ній ${countLabel(hard, ['жорсткий конфлікт', 'жорсткі конфлікти', 'жорстких конфліктів'])}: виправте їх перед публікацією.`,
    };
  }
  if (job.stopReason === 'STOPPED') {
    return {
      id,
      level: 'success',
      title: 'Генерацію зупинено',
      description: 'Найкращий варіант на момент зупинки збережено як нову чернетку — відкрийте й перегляньте її.',
    };
  }
  return {
    id,
    level: 'success',
    title: 'Генерацію завершено',
    description: 'Результат збережено як нову чернетку — відкрийте й перегляньте її.',
  };
}

/** Сповіщення про невдалу задачу для того, хто пішов зі сторінки генератора: чекати результату вже нема чого. */
export function failureNotice(job: GenerationJobDto): CompletionNotice | null {
  if (job.status !== 'FAILED') return null;
  return {
    id: generationToastId(job.id),
    level: 'error',
    title: 'Генерація не вдалася',
    description: 'Чернетку не створено. Причина — на сторінці генератора.',
  };
}
