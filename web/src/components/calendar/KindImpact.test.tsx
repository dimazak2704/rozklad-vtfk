import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PeriodKindImpactDto } from '@/api/types';
import { setMockTelegram } from '@/mocks/features';
import { PERIOD_KINDS } from '@/mocks/fixtures/calendar';
import { renderWithProviders } from '@/test/render';
import { KindImpactSummary } from './KindImpact';

const KIND = PERIOD_KINDS[0]!;

const IMPACT: PeriodKindImpactDto = {
  kind: { ...KIND, effect: 'DAY_OFF', usage: 1 },
  effectChanged: true,
  periods: 1,
  dates: ['2026-11-16', '2026-11-17'],
  groups: [],
  lessons: { added: 0, removed: 4, updated: 0 },
  conflicts: [],
  blockers: [],
  canApply: true,
};

describe('KindImpactSummary', () => {
  it('без бота (курсова) не обіцяє, що бот покаже період', async () => {
    renderWithProviders(<KindImpactSummary impact={IMPACT} from="INFO" />);
    expect(await screen.findByText(/^Сайт і розпорядження покажуть період/)).toBeInTheDocument();
    expect(screen.queryByText(/бот/)).not.toBeInTheDocument();
  });

  it('з ботом називає й бота', async () => {
    setMockTelegram(true);
    renderWithProviders(<KindImpactSummary impact={IMPACT} from="INFO" />);
    expect(await screen.findByText(/^Сайт, бот і розпорядження покажуть період/)).toBeInTheDocument();
  });
});
