import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { NoAbsencesState } from './ChangesEmptyStates';

describe('NoAbsencesState: тиждень', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T16:30:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['2026-11-10', /^Цього тижня ніхто не відсутній\.$/],
    ['2026-11-16', /^На тижні 16–20\sлистопада ніхто не відсутній\.$/],
  ])('робоча дата %s', (date, title) => {
    renderWithProviders(<NoAbsencesState date={date} period="week" onNewAbsence={vi.fn()} onNewChange={vi.fn()} others={null} />);
    expect(screen.getByText(title)).toBeInTheDocument();
  });
});
