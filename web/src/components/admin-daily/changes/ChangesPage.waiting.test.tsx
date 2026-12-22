/**
 * Окрема зміна (додаткова пара, ручна заміна), що чекає відповіді викладача, — теж невирішена пара дня: «Заміни»
 * рахують її за тим самим правилом, що й «Сьогодні».
 */
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { GroupRef, TeacherRef } from '@/api/types';
import { DISCIPLINES } from '@/mocks/fixtures';
import { createChange } from '@/mocks/handlers/admin-daily/change-commands';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import DashboardPage from '@/pages/admin/DashboardPage';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';

const WAIT = { timeout: 10_000 };
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => vi.useRealTimers());

/** Додаткова пара (одна чи кілька поспіль), яку викладач ще не підтвердив. */
async function extraLesson(date: string, pairFrom: number, pairTo = pairFrom) {
  const teacher = (await api.get<TeacherRef[]>('/public/teachers')).find((t) => t.shortName.startsWith('Алексєєнко'));
  const group = (await api.get<GroupRef[]>('/public/groups')).find((g) => g.code === '1ЕА1');
  return createChange(
    { kind: 'ADDITIONAL', date, pairFrom, pairTo, groupId: group?.id, newTeacherId: teacher?.id, newDisciplineId: DISCIPLINES[0]?.id, reasonCode: 'OTHER', reasonText: 'Додаткова пара', acceptWarnings: true },
    new Date(),
  );
}

/** «Вирішено 0 з 1 пари · 1 чекає відповіді» зі шапки сторінки. */
const headerText = async () => (await screen.findByRole('progressbar', { name: 'Вирішено пар' }, WAIT)).parentElement?.textContent;

describe('«Заміни»: окремі зміни, що чекають відповіді, — у лічильнику', () => {
  it('відсутніх немає, додаткова пара чекає: шапка каже про неї, а не мовчить', async () => {
    await extraLesson('2026-11-12', 6);
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-12' });
    expect(await headerText()).toMatch(/^Вирішено 0 з 1 пари · 1 чекає відповіді$/);
    expect(await screen.findByRole('heading', { name: 'Інші зміни' }, WAIT)).toBeInTheDocument();
  });

  it('є й відсутні: числа дня ті самі, що й на «Сьогодні»; кожна пара блоку рахується', async () => {
    const before = renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    const [, done, total, waiting] = /Вирішено (\d+) з (\d+).*?(\d+) чека/.exec((await headerText()) ?? '') ?? [];
    before.unmount();
    await extraLesson('2026-11-09', 6, 7);

    const changes = renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    const onChanges = await headerText();
    expect(onChanges).toMatch(new RegExp(`^Вирішено ${done} з ${Number(total) + 2} пар.* · ${Number(waiting) + 2} чекають відповіді$`));
    changes.unmount();
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    await waitFor(async () => expect(await headerText()).toBe(onChanges), WAIT);
  });

  it('тиждень: рахуються зміни всіх його днів', async () => {
    const before = renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-12&period=week' });
    const max = async () => Number((await screen.findByRole('progressbar', { name: 'Вирішено пар' }, WAIT)).getAttribute('aria-valuemax'));
    const total = await max();
    before.unmount();
    await extraLesson('2026-11-12', 6);
    await extraLesson('2026-11-13', 6);
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-12&period=week' });
    expect(await max()).toBe(total + 2);
  });
});
