import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import GenerationPage from './GenerationPage';
import TimetablePage from './TimetablePage';

const LONG = { timeout: 10_000 };

// сторінки важкі (тисяча пар, перший прогін компілює модулі) — більше часу на тест
vi.setConfig({ testTimeout: 30_000 });

/** Телефон: збігаються запити сторінок (767.98) і редактора (767), як на екрані 360 px. */
function phone() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query === '(max-width: 767.98px)' || query === '(max-width: 767px)' || query === '(max-width: 639.98px)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );
}

/** Компʼютер: жоден запит «max-width» не збігається. */
function desktop() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );
}

beforeEach(() => {
  // jsdom не вміє прокручувати вікно, а віртуалізатор дошки це робить
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});

afterEach(() => vi.restoreAllMocks());

describe('DEC-18: широкі інструменти на телефоні', () => {
  it('базовий розклад: спершу зведення версії й «Відкрийте на компʼютері», сітка — кнопкою', async () => {
    phone();
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });

    const summary = await screen.findByRole('region', { name: 'Зведення версії' }, LONG);
    expect(within(summary).getByText(/^Чернетка, /)).toBeInTheDocument();
    expect(within(summary).getByText(/жорстк.+ не да(є|ють) опублікувати цю чернетку\./)).toBeInTheDocument();
    expect(within(summary).getByText(/^Зараз діє «/)).toBeInTheDocument();
    expect(within(summary).getByText('Пар у шаблоні')).toBeInTheDocument();
    expect(within(summary).getByRole('note', { name: 'Відкрийте на компʼютері' })).toHaveTextContent('публікація');
    // лише читання: ні публікації, ні меню дій у шапці
    expect(screen.queryByRole('button', { name: 'Опублікувати' })).not.toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();

    await user.click(within(summary).getByRole('button', { name: 'Переглянути сітку по днях' }));
    expect(await screen.findByRole('grid', { name: /4КІ3/ }, LONG)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Зведення версії' })).not.toBeInTheDocument();
  });

  it('базовий розклад на компʼютері: одразу редактор, без зведення', async () => {
    desktop();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    expect(await screen.findByRole('grid', { name: /4КІ3/ }, LONG)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Зведення версії' })).not.toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Відкрийте на компʼютері' })).not.toBeInTheDocument();
  });

  it('базовий розклад: збій сервера на телефоні — та сама помилка зі «Спробувати ще раз», не порожнє зведення', async () => {
    phone();
    server.use(http.get(apiPath('/admin/timetable/versions'), () => problem({ status: 503 })));
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable' });
    expect(await screen.findByText(/Версії розкладу не завантажено/, undefined, LONG)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Зведення версії' })).not.toBeInTheDocument();
  });

  it('генератор: параметри сховано за «Показати параметри», а хід і результат лишаються', async () => {
    phone();
    const user = userEvent.setup();
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });

    const note = await screen.findByRole('note', { name: 'Відкрийте на компʼютері' }, LONG);
    expect(note).toHaveTextContent('запуск генерації');
    expect(await screen.findByText('Генератор у цьому семестрі ще не запускали.', undefined, LONG)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Запустити генерацію' })).not.toBeInTheDocument();

    await user.click(within(note).getByRole('button', { name: 'Показати параметри' }));
    expect(await screen.findByRole('button', { name: 'Запустити генерацію' }, LONG)).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Відкрийте на компʼютері' })).not.toBeInTheDocument();
  });

  it('генератор на компʼютері: форма одразу, без примітки', async () => {
    desktop();
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });
    expect(await screen.findByRole('button', { name: 'Запустити генерацію' }, LONG)).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Відкрийте на компʼютері' })).not.toBeInTheDocument();
  });
});
