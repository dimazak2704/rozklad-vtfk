import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { DocumentPreview } from './DocumentPreview';
import { DownloadMenu } from './DownloadMenu';
import { requiredErrors } from './params';
import { documentKey } from './useReportDocument';

vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:test/${++n}`);
  URL.revokeObjectURL = vi.fn();
});

describe('DownloadMenu', () => {
  it('puts the ready format first as the primary button', () => {
    renderWithProviders(<DownloadMenu formats={['docx', 'xlsx', 'pdf']} primary="pdf" onDownload={() => {}} />);
    const labels = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['Завантажити PDF', 'Завантажити DOCX', 'Завантажити XLSX']);
  });

  it('blocks the other formats while one is downloading', async () => {
    const onDownload = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<DownloadMenu formats={['docx', 'xlsx']} busy="docx" onDownload={onDownload} />);
    expect(screen.getByRole('button', { name: 'Завантажити XLSX' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Завантажити XLSX' }));
    expect(onDownload).not.toHaveBeenCalled();
  });

  it('calls back with the chosen format', async () => {
    const onDownload = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<DownloadMenu formats={['docx', 'xlsx']} onDownload={onDownload} />);
    await user.click(screen.getByRole('button', { name: 'Завантажити XLSX' }));
    expect(onDownload).toHaveBeenCalledWith('xlsx');
  });
});

describe('DocumentPreview', () => {
  it('shows one sentence before there is a document', () => {
    renderWithProviders(<DocumentPreview family="admin" jobId={null} title="Список" emptyText="Тут буде сторінка." />);
    expect(screen.getByText('Тут буде сторінка.')).toBeInTheDocument();
  });

  it('shows the A4 silhouette while generating', () => {
    renderWithProviders(<DocumentPreview family="admin" jobId={null} title="Список" generating />);
    expect(screen.getByTestId('preview-skeleton')).toBeInTheDocument();
  });

  it('pages through the document with buttons and arrow keys', async () => {
    const pages: string[] = [];
    server.use(
      http.get(apiPath('/admin/reports/jobs/:id/preview.png'), ({ request }) => {
        pages.push(new URL(request.url).searchParams.get('page') ?? '');
        return new HttpResponse('png', { headers: { 'Content-Type': 'image/png', 'X-Page-Count': '3' } });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<DocumentPreview family="admin" jobId="j1" title="Список групи 4КІ1" />);
    expect(await screen.findByRole('img', { name: 'Список групи 4КІ1, сторінка 1 з 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Попередня сторінка' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Наступна сторінка' }));
    expect(await screen.findByRole('img', { name: 'Список групи 4КІ1, сторінка 2 з 3' })).toBeInTheDocument();
    // назва аркуша доступна читачу екрана лише з роллю (aria-label на div без ролі заборонений)
    const sheet = screen.getByRole('group', { name: /стрілки ← → гортають сторінки/ });
    expect(sheet).toHaveAttribute('aria-roledescription', 'перегляд документа');
    sheet.focus();
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByRole('img', { name: 'Список групи 4КІ1, сторінка 3 з 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Наступна сторінка' })).toBeDisabled();
    await waitFor(() => expect(pages).toEqual(['1', '2', '3']));
  });

  it('dims a stale page and says why', async () => {
    server.use(http.get(apiPath('/admin/reports/jobs/:id/preview.png'), () => new HttpResponse('png', { headers: { 'Content-Type': 'image/png', 'X-Page-Count': '1' } })));
    renderWithProviders(<DocumentPreview family="admin" jobId="j1" title="Список" stale />);
    await screen.findByRole('img', { name: 'Список' });
    expect(screen.getByRole('status')).toHaveTextContent('Параметри змінено');
  });
});

describe('params helpers', () => {
  it('names each missing required field in Ukrainian', () => {
    const entry = {
      params: [
        { name: 'groupId', type: 'GROUP' as const, required: true, label: 'Група' },
        { name: 'month', type: 'MONTH' as const, required: true, label: 'Місяць' },
        { name: 'date', type: 'DATE' as const, required: false, label: 'Дата' },
      ],
    };
    expect(requiredErrors(entry, { month: ' ' })).toEqual({ groupId: 'Оберіть групу.', month: 'Вкажіть місяць.' });
    expect(requiredErrors(entry, { groupId: 'g', month: '2026-11' })).toEqual({});
  });

  it('keys a document by kind and filled parameters regardless of order', () => {
    expect(documentKey('r', { b: '2', a: '1', c: '' })).toBe(documentKey('r', { a: '1', b: '2' }));
    expect(documentKey('r', { a: '1' })).not.toBe(documentKey('r', { a: '2' }));
  });
});
