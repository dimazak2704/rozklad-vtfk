import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PathDto } from '@/api/rating';
import { renderWithProviders } from '@/test/render';
import { ShortestPath } from './ShortestPath';

const STEP = {
  gradebookId: 'gb-1',
  discipline: { id: 'd-1', name: 'Кібербезпека', shortName: 'КБ' },
  fromGrade: 4,
  toGrade: 5,
} as unknown as PathDto['steps'][number];

function renderPath(path: PathDto) {
  renderWithProviders(<ShortestPath target={80} totalCap={100} onTarget={vi.fn()} path={path} onApply={vi.fn()} />);
}

describe('ShortestPath', () => {
  it('offers the steps when grades can reach the target', () => {
    renderPath({ target: 80, reachable: true, admitted: true, blockers: [], total: 81, steps: [STEP] });
    expect(screen.getByRole('list', { name: 'Що підтягнути' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Спробувати цей шлях' })).toBeInTheDocument();
  });

  it('offers no grade steps when a blocker keeps the student out of the rating', () => {
    renderPath({ target: 80, reachable: true, admitted: false, blockers: ['FUNDING'], total: 81, steps: [STEP] });
    expect(screen.getByTestId('path-sentence')).toHaveTextContent('Оцінками цього не виправити: ви навчаєтеся не за бюджетом.');
    expect(screen.queryByRole('list', { name: 'Що підтягнути' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Спробувати цей шлях' })).not.toBeInTheDocument();
  });
});
