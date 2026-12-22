import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GenerationJobDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { JobPanel } from './JobPanel';

const job = (patch: Partial<GenerationJobDto>): GenerationJobDto => ({
  id: 'j',
  semesterId: 's',
  status: 'SOLVED',
  createdAt: '2026-11-11T10:00:00Z',
  startedAt: '2026-11-11T10:00:00Z',
  finishedAt: '2026-11-11T10:00:15Z',
  bestScore: '0hard/-18soft',
  progress: [],
  resultVersionId: 'v2',
  baseVersionId: 'v1',
  timeLimitSeconds: null,
  analysis: null,
  metricsBefore: null,
  metricsAfter: null,
  error: null,
  requestedBy: null,
  ...patch,
});

const show = (patch: Partial<GenerationJobDto>) =>
  renderWithProviders(<JobPanel job={job(patch)} publishedId="v1" cancelling={false} onCancel={vi.fn()} />);

const DELETED = 'Чернетку цього запуску видалено. Щоб отримати нову, запустіть генерацію ще раз.';

// w10 planning-5: кнопок просто не було, а текст далі казав «збережено»
describe('чернетку запуску видалили', () => {
  it.each([
    ['запуск, що дійшов до кінця', { stopReason: 'NO_IMPROVEMENT' }],
    ['зупинений вручну', { stopReason: 'STOPPED' }],
    ['з жорсткими конфліктами', { stopReason: 'STOPPED', bestScore: '-3hard/-18soft', hardScore: -3 }],
  ] as const)('%s: каже про це й не обіцяє збереженого', (_name, patch) => {
    show({ ...patch, resultVersionId: null });
    expect(screen.getByText(DELETED)).toBeInTheDocument();
    expect(screen.queryByText(/збережено/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Відкрити чернетку' })).not.toBeInTheDocument();
  });

  it('чернетка на місці — посилання, як і раніше', () => {
    show({ stopReason: 'STOPPED' });
    expect(screen.getByRole('link', { name: 'Відкрити чернетку' })).toBeInTheDocument();
    expect(screen.getByText(/збережено найкращий варіант/)).toBeInTheDocument();
    expect(screen.queryByText(DELETED)).not.toBeInTheDocument();
  });

  it.each(['QUEUED', 'RUNNING', 'CANCELLED', 'FAILED'] as const)('%s без версії — чернетки й не було', (status) => {
    show({ status, resultVersionId: null });
    expect(screen.queryByText(DELETED)).not.toBeInTheDocument();
  });
});
