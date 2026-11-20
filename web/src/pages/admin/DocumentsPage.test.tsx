import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notify } from '@/components/ui';
import { groupNamed } from '@/mocks/fixtures/catalog';
import { reportCatalog } from '@/mocks/handlers/reports';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import DocumentsPage from './DocumentsPage';

vi.setConfig({ testTimeout: 20_000 });

const GROUP = groupNamed('4КІ1');
const ROSTER = `/admin/documents?report=group-roster&groupId=${GROUP.id}`;

const originalMatchMedia = window.matchMedia;
const saved: Array<{ name: string; type: string }> = [];

function setPhone(phone: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: phone && query === '(max-width: 767.98px)',
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

beforeEach(() => {
  let n = 0;
  saved.length = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    if (blob instanceof File) saved.push({ name: blob.name, type: blob.type });
    return `blob:test/${++n}`;
  });
  URL.revokeObjectURL = vi.fn();
  // jsdom не переходить за посиланням — лише фіксуємо натискання
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  setPhone(false);
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  vi.restoreAllMocks();
});

describe('Документи', () => {
  it('lists the catalog with formats', async () => {
    renderWithProviders(<DocumentsPage />, { route: '/admin/documents' });
    expect(await screen.findByRole('heading', { name: 'Документи' })).toBeInTheDocument();
    const item = await screen.findByRole('button', { name: /Список групи/ });
    expect(item).toHaveTextContent('DOCX, XLSX, PDF');
  });

  it('asks for the group before generating', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentsPage />, { route: '/admin/documents?report=group-roster' });
    await user.click(await screen.findByRole('button', { name: 'Сформувати' }));
    expect(await screen.findByText('Оберіть групу.')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('generates the roster, shows the live page and downloads the ready DOCX instantly', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentsPage />, { route: ROSTER });
    await user.click(await screen.findByRole('button', { name: 'Сформувати' }));
    const page = await screen.findByRole('img', { name: 'Список групи 4КІ1' });
    expect(page).toHaveAttribute('src', expect.stringMatching(/^blob:test\//));

    const downloads = screen.getByRole('group', { name: 'Завантажити документ' });
    const buttons = within(downloads).getAllByRole('button');
    // готовий формат іде першим
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Завантажити DOCX', 'Завантажити XLSX', 'Завантажити PDF']);
    await user.click(buttons[0]!);
    await waitFor(() => expect(saved.map((f) => f.name)).toContain('Список групи 4КІ1.docx'));

    await user.click(within(downloads).getByRole('button', { name: 'Завантажити XLSX' }));
    await waitFor(() => expect(saved.map((f) => f.name)).toContain('Список групи 4КІ1.xlsx'));
  });

  it('shows the Ukrainian 503 toast for PDF while DOCX keeps working', async () => {
    const error = vi.spyOn(notify, 'error');
    const user = userEvent.setup();
    server.use(
      http.post(apiPath('/admin/reports/:kind'), ({ request }) =>
        new URL(request.url).searchParams.get('format') === 'pdf'
          ? problem({ status: 503, slug: 'service-unavailable', code: 'CONVERTER_UNAVAILABLE', detail: 'Конвертер PDF зараз недоступний. Завантажте DOCX або XLSX чи спробуйте пізніше.' })
          : undefined,
      ),
    );
    renderWithProviders(<DocumentsPage />, { route: ROSTER });
    await user.click(await screen.findByRole('button', { name: 'Сформувати' }));
    await screen.findByRole('img', { name: 'Список групи 4КІ1' });
    await user.click(screen.getByRole('button', { name: 'Завантажити PDF' }));
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'CONVERTER_UNAVAILABLE', status: 503 }), 'Не вдалося завантажити PDF'));
    expect(saved.map((f) => f.name)).not.toContain('Список групи 4КІ1.pdf');
    await user.click(screen.getByRole('button', { name: 'Завантажити DOCX' }));
    await waitFor(() => expect(saved.map((f) => f.name)).toContain('Список групи 4КІ1.docx'));
  });

  it('explains a preview failure without hiding the download buttons', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(apiPath('/admin/reports/jobs/:id/preview.png'), () =>
        problem({ status: 503, slug: 'service-unavailable', code: 'CONVERTER_UNAVAILABLE', detail: 'Конвертер PDF зараз недоступний.' }),
      ),
    );
    renderWithProviders(<DocumentsPage />, { route: ROSTER });
    await user.click(await screen.findByRole('button', { name: 'Сформувати' }));
    expect(await screen.findByText(/Перегляд недоступний: конвертер сторінок зараз не працює/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Завантажити DOCX' })).toBeEnabled();
  });

  it('marks the preview stale when the parameters change', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentsPage />, { route: ROSTER });
    await user.click(await screen.findByRole('button', { name: 'Сформувати' }));
    await screen.findByRole('img', { name: 'Список групи 4КІ1' });
    await user.type(screen.getByLabelText('Станом на'), '2026-09-01');
    expect(await screen.findByText(/Параметри змінено/)).toBeInTheDocument();
  });

  it('shows server field errors next to the fields', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentsPage />, { route: '/admin/documents?report=group-roster&groupId=missing' });
    await user.click(await screen.findByRole('button', { name: 'Сформувати' }));
    expect(await screen.findByText('Такої групи немає.')).toBeInTheDocument();
  });

  it('says so when the catalog is empty and offers retry on error', async () => {
    reportCatalog.update((all) => ({ ...all, admin: [] }));
    const { unmount } = renderWithProviders(<DocumentsPage />, { route: '/admin/documents' });
    expect(await screen.findByText('Документів для вас поки немає.')).toBeInTheDocument();
    unmount();
    server.use(http.get(apiPath('/admin/reports/catalog'), () => problem({ status: 500, detail: 'Збій.' })));
    renderWithProviders(<DocumentsPage />, { route: '/admin/documents' });
    expect(await screen.findByText(/Не вдалося завантажити список документів/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Спробувати/ })).toBeInTheDocument();
  });

  it('on a phone opens the parameters in a bottom sheet', async () => {
    setPhone(true);
    // шторка (vaul) захоплює вказівник, а jsdom цього не вміє
    Element.prototype.setPointerCapture ??= () => {};
    const user = userEvent.setup();
    renderWithProviders(<DocumentsPage />, { route: '/admin/documents' });
    await user.click(await screen.findByRole('button', { name: /Список групи/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Список групи' });
    await user.click(within(sheet).getByRole('button', { name: 'Сформувати' }));
    expect(await within(sheet).findByText('Оберіть групу.')).toBeInTheDocument();
  });
});
