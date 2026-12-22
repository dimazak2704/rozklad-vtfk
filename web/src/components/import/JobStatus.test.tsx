import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { JobStatusBadge, JobSummary } from './JobStatus';

const applied = (recognized: number, unknown: number) =>
  ({ status: 'APPLIED', summary: { recognized, unknown, conflicts: 0, warnings: 3 } }) as const;

describe('підсумок завдання в списку імпорту', () => {
  it('keeps the review count next to the status and shows the full error on hover', () => {
    const error = 'Денний бюджет ШІ вичерпано. Завантажте файл ще раз завтра.';
    const summary = { recognized: 0, unknown: 0, conflicts: 5, warnings: 0 };
    renderWithProviders(
      <>
        <JobStatusBadge status="NEEDS_REVIEW" pending={summary.conflicts} />
        <JobSummary job={{ status: 'NEEDS_REVIEW', summary }} />
        <JobSummary job={{ status: 'FAILED', summary, error }} />
      </>,
    );
    expect(screen.getByText('· 5')).toBeVisible();
    expect(screen.queryByText(/чекають рішення/)).not.toBeInTheDocument();
    expect(screen.getByTitle(error)).toHaveTextContent(error);
  });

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

describe('стан завдання, коли файл нічого не змінить', () => {
  it('у списку — «Змін немає», а не «Готово до застосування»; після позначки — «Перевірено»', () => {
    const { unmount } = renderWithProviders(<JobStatusBadge status="READY" nothingToApply />);
    expect(screen.getByText('Змін немає')).toBeInTheDocument();
    expect(screen.queryByText('Готово до застосування')).not.toBeInTheDocument();
    unmount();
    renderWithProviders(<JobStatusBadge status="APPLIED" nothingToApply />);
    expect(screen.getByText('Перевірено')).toBeInTheDocument();
  });

  it('звичайний файл — як і раніше', () => {
    renderWithProviders(<JobStatusBadge status="READY" />);
    expect(screen.getByText('Готово до застосування')).toBeInTheDocument();
  });
});
