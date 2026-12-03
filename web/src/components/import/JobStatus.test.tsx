import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { JobSummary } from './JobStatus';

const applied = (recognized: number, unknown: number) =>
  ({ status: 'APPLIED', summary: { recognized, unknown, conflicts: 0, warnings: 3 } }) as const;

describe('підсумок завдання в списку імпорту', () => {
  it('`recognized` називає збігами з каталогом, а не розпізнаними рядками', () => {
    renderWithProviders(<JobSummary job={applied(74, 0)} />);
    expect(screen.getByText('74 назви з каталогу')).toBeInTheDocument();
  });

  it('без збігів і нових назв — не «0 рядків», а повний підсумок', () => {
    renderWithProviders(<JobSummary job={applied(0, 0)} />);
    expect(screen.getByText('3 попередження')).toBeInTheDocument();
    expect(screen.queryByText(/рядк/)).not.toBeInTheDocument();
  });
});
