import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import { renderWithProviders } from '@/test/render';
import AccountingPage from './AccountingPage';
import CalendarPage from './CalendarPage';
import GroupsPage from './catalog/GroupsPage';
import StructurePage from './catalog/StructurePage';
import GenerationPage from './GenerationPage';
import ImportPage from './ImportPage';
import LoadPage from './LoadPage';
import PeriodKindsPage from './PeriodKindsPage';
import TimetablePage from './TimetablePage';

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'authenticated', isTeacher: false, isOffice: true, canManageSystem: true, hasRole: () => true }),
}));

vi.setConfig({ testTimeout: 30_000 });
const WAIT = { timeout: 15_000 };

afterEach(() => act(() => onlineManager.setOnline(true)));

const PAGES: ReadonlyArray<[string, string, ComponentType, () => Promise<unknown>]> = [
  ['Календар', '/admin/calendar', CalendarPage, () => screen.findByRole('tab', { name: 'Тижні й періоди' }, WAIT)],
  ['Групи', '/admin/catalog/groups', GroupsPage, () => screen.findAllByRole('rowheader', undefined, WAIT)],
  ['Структура', '/admin/catalog/structure', StructurePage, () => screen.findAllByText('Компʼютерне відділення', undefined, WAIT)],
  ['Види періодів', '/admin/period-kinds', PeriodKindsPage, () => screen.findAllByRole('button', { name: /^НС/ }, WAIT)],
  ['Навантаження', '/admin/load', LoadPage, () => screen.findByRole('table', { name: /^Навантаження: / }, WAIT)],
  ['Облік годин', '/admin/accounting', AccountingPage, () => screen.findByRole('table', { name: /^Облік годин: / }, WAIT)],
  ['Генератор', '/admin/generation', GenerationPage, () => screen.findByRole('button', { name: 'Запустити генерацію' }, WAIT)],
  ['Імпорт', '/admin/import', ImportPage, () => screen.findAllByRole('rowheader', undefined, WAIT)],
  ['Базовий розклад', '/admin/timetable', TimetablePage, () => screen.findByRole('combobox', { name: 'Версія розкладу' }, WAIT)],
];

it.each(PAGES)('«%s» без мережі каже про звʼязок замість вічного завантаження, а з мережею відкривається сама', async (_, route, Page, loaded) => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  onlineManager.setOnline(false);
  renderWithProviders(<Page />, { route });
  await waitFor(() => expect(screen.getAllByText('Немає звʼязку з сервером').length).toBeGreaterThan(0));
  expect(screen.getAllByText(/щойно відновиться звʼязок/).length).toBeGreaterThan(0);
  expect(screen.queryByText(/на цю дату/)).not.toBeInTheDocument();
  expect(screen.queryByText(/^Завантажуємо/)).not.toBeInTheDocument();

  act(() => onlineManager.setOnline(true));
  await loaded();
  await waitFor(() => expect(screen.queryByText('Немає звʼязку з сервером')).not.toBeInTheDocument(), WAIT);
});

it('«Базовий розклад»: версії вже є, а сітки ще немає — без мережі про це сказано, а не вічне завантаження', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = renderWithProviders(<TimetablePage />, { route: '/admin/timetable', queryClient });
  await screen.findByRole('combobox', { name: 'Версія розкладу' }, WAIT);
  await waitFor(() => expect(screen.queryByText(/^Завантажуємо сітку/)).not.toBeInTheDocument(), WAIT);
  first.unmount();
  queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey.includes('lessons') });

  onlineManager.setOnline(false);
  renderWithProviders(<TimetablePage />, { route: '/admin/timetable', queryClient });
  expect(await screen.findByText(/^Сітку розкладу ще не завантажено/)).toBeInTheDocument();
  expect(screen.queryByText(/^Завантажуємо сітку/)).not.toBeInTheDocument();

  act(() => onlineManager.setOnline(true));
  await waitFor(() => expect(screen.queryByText('Немає звʼязку з сервером')).not.toBeInTheDocument(), WAIT);
});
