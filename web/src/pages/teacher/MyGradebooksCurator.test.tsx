import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { GradebookSummaryDto } from '@/api/types';
import { gradebooksForView } from '@/components/gradebook/grid-model';
import { groupNamed } from '@/mocks/fixtures';
import { meFor } from '@/mocks/handlers/me';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { testGradebook } from '@/test/gradebook';
import MyGradebooksPage from './MyGradebooksPage';

function summary(id: string, group: { id: string; code: string }, role: GradebookSummaryDto['role'], name: string): GradebookSummaryDto {
  const base = testGradebook().gradebook;
  return { ...base, id, role, group: { ...base.group, ...group }, discipline: { ...base.discipline, id: `d-${id}`, name, shortName: name } };
}

/** Група кураторства з профілю моку (`extensions.curatedGroups`: 4КІ1). */
const CURATED_GROUP = { id: groupNamed('4КІ1').id, code: '4КІ1' };
const OWN = summary('g-own', { id: 'group-a', code: '3КІ1' }, 'OWNER', 'Бази даних');
const MINE_IN_CURATED = summary('g-mine-cur', CURATED_GROUP, 'OWNER', 'Сучасні технології проєктування');
const CURATED = summary('g-cur', CURATED_GROUP, 'CURATOR', 'Компʼютерні мережі');

describe('gradebooksForView', () => {
  it('«Моя група» — усі журнали груп кураторства, «Мої журнали» — без ролі куратора', () => {
    const list = [OWN, MINE_IN_CURATED, CURATED];
    expect(gradebooksForView(list, 'group', new Set()).map((g) => g.id)).toEqual(['g-mine-cur', 'g-cur']);
    expect(gradebooksForView(list, 'group', new Set([CURATED_GROUP.id])).map((g) => g.id)).toEqual(['g-mine-cur', 'g-cur']);
    expect(gradebooksForView(list, 'mine', new Set()).map((g) => g.id)).toEqual(['g-own', 'g-mine-cur']);
    expect(gradebooksForView(list, 'group', new Set(['group-a'])).map((g) => g.id)).toEqual(['g-own']);
  });
});

function renderList(list: GradebookSummaryDto[], route = '/me/journal') {
  server.use(http.get(apiPath('/me/journal/gradebooks'), () => HttpResponse.json(list)));
  return renderWithProviders(
    <Routes>
      <Route path="/me/journal" element={<MyGradebooksPage />} />
    </Routes>,
    { route },
  );
}

describe('«Журнал» куратора: «Мої журнали | Моя група»', () => {
  it('перемикач показує журнали групи з посиланням на картку групи', async () => {
    const user = userEvent.setup();
    renderList([OWN, MINE_IN_CURATED, CURATED]);
    const switcher = await screen.findByRole('radiogroup', { name: 'Які журнали показати' }, { timeout: 5000 });
    expect(screen.getByRole('region', { name: '3КІ1' })).toBeInTheDocument();
    expect(screen.queryByText('Компʼютерні мережі')).not.toBeInTheDocument();

    await user.click(within(switcher).getByRole('radio', { name: 'Моя група' }));
    const group = await screen.findByRole('region', { name: '4КІ1' });
    expect(within(group).getAllByRole('link', { name: /Сучасні технології|Компʼютерні мережі/ })).toHaveLength(2);
    expect(within(group).getByRole('link', { name: 'Картка групи' })).toHaveAttribute('href', `/me/curator/${CURATED_GROUP.id}`);
    expect(screen.queryByRole('region', { name: '3КІ1' })).not.toBeInTheDocument();
  });

  it('куратор без власних журналів одразу бачить свою групу, без перемикача', async () => {
    renderList([CURATED]);
    expect(await screen.findByRole('region', { name: '4КІ1' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Які журнали показати' })).not.toBeInTheDocument();
  });

  it('викладач без кураторства — список як раніше, без перемикача', async () => {
    server.use(http.get(apiPath('/me'), () => HttpResponse.json(meFor(['TEACHER']))));
    renderList([OWN]);
    expect(await screen.findByRole('region', { name: '3КІ1' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Які журнали показати' })).not.toBeInTheDocument();
  });
});
