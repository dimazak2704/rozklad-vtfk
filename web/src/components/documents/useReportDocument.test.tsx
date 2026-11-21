import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReportCatalogEntryDto, ReportJobDto } from '@/api/reports';
import { notify } from '@/components/ui';
import type * as files from '@/lib/files';
import { downloadFile } from '@/lib/files';
import { reportCatalog } from '@/mocks/handlers/reports';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { groupNamed } from '@/mocks/fixtures/catalog';
import { useReportDocument } from './useReportDocument';

vi.mock('@/lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof files>()),
  downloadFile: vi.fn(() => Promise.resolve()),
  saveFile: vi.fn(() => Promise.resolve()),
}));
vi.setConfig({ testTimeout: 20_000 });

const GROUP = groupNamed('4КІ1');

/** Той самий список групи, але фоновий (202 + задача): так поводитимуться великі звіти наступних хвиль. */
function asyncRoster(): ReportCatalogEntryDto {
  const roster = reportCatalog.get().admin[0]!;
  const entry = { ...roster, async: true };
  reportCatalog.update((all) => ({ ...all, admin: [entry] }));
  return entry;
}

function setup(entry: ReportCatalogEntryDto) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useReportDocument('admin', entry, { groupId: GROUP.id }), { wrapper });
}

afterEach(() => vi.restoreAllMocks());

describe('useReportDocument з фоновими задачами', () => {
  it('формат, сформований раніше, завантажується й після того, як переглядом став інший формат', async () => {
    const entry = asyncRoster();
    const info = vi.spyOn(notify, 'info');
    const { result } = setup(entry);

    await act(() => result.current.generate());
    await waitFor(() => expect(result.current.readyFormat).toBe('docx'), { timeout: 10_000 });

    // XLSX — нова фонова задача, вона стає переглядом
    await act(() => result.current.download('xlsx'));
    await waitFor(() => expect(result.current.readyFormat).toBe('xlsx'), { timeout: 10_000 });
    info.mockClear();

    await act(() => result.current.download('docx'));
    expect(info).not.toHaveBeenCalled();
    expect(downloadFile).toHaveBeenLastCalledWith(expect.stringMatching(/\/jobs\/[^/]+\/file$/), expect.stringMatching(/\.docx$/));
  });

  it('збій фонової задачі — один тост із текстом сервера', async () => {
    const entry = asyncRoster();
    const error = vi.spyOn(notify, 'error');
    server.use(
      http.get(apiPath('/admin/reports/jobs/:id'), ({ params }) =>
        HttpResponse.json({
          id: String(params.id),
          kind: entry.kind,
          title: entry.title,
          format: 'docx',
          status: 'FAILED',
          fileName: null,
          sizeBytes: null,
          pageCount: null,
          dataRevision: null,
          createdAt: '2026-11-21T08:00:00Z',
          finishedAt: '2026-11-21T08:00:01Z',
          expiresAt: '2026-11-28T08:00:00Z',
          error: { code: 'REPORT_FAILED', message: 'Конвертер недоступний.' },
        } satisfies ReportJobDto),
      ),
    );
    const { result, rerender } = setup(entry);

    await act(() => result.current.generate());
    await waitFor(() => expect(error).toHaveBeenCalledWith('Конвертер недоступний.', undefined, expect.objectContaining({ id: expect.any(String) })));
    rerender();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
