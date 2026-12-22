import { act, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Live from '@/api/live';
import type { GenerationJobDto } from '@/api/types';
import { Toaster } from '@/components/ui/Toaster';
import GenerationPage from '@/pages/admin/GenerationPage';
import { renderWithProviders } from '@/test/render';
import { AdminLayout } from './AdminLayout';

const live = vi.hoisted(() => ({ completed: new Map<object, (job: unknown) => void>() }));
vi.mock('@/api/live', async (original) => {
  const { useEffect } = await import('react');
  return {
    ...(await original<typeof Live>()),
    useLiveConnection: () => ({ status: 'open', failures: 0, tooManyTabs: false }),
    useServerEvent: (type: string, handler: (job: unknown) => void) =>
      useEffect(() => {
        if (type !== 'generation.completed') return;
        const key = {};
        live.completed.set(key, handler);
        return () => void live.completed.delete(key);
      }),
  };
});
vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Марія Тестова', username: 'testova' },
    isAdmin: true,
    isDispatcher: false,
    isOffice: true,
    isTeacher: false,
    isDevBypass: false,
    hasRole: () => true,
  }),
}));

const job = { id: 'job-7', status: 'SOLVED', stopReason: 'NO_IMPROVEMENT', hardScore: 0, softScore: -5, progress: [] } as unknown as GenerationJobDto;
const complete = () => act(() => [...live.completed.values()].forEach((handler) => handler(job)));

function open(route: string) {
  renderWithProviders(
    <>
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="/admin/generation" element={<GenerationPage />} />
          <Route path="*" element={<p>Інша сторінка</p>} />
        </Route>
      </Routes>
      <Toaster />
    </>,
    { route },
  );
}

afterEach(() => {
  toast.dismiss();
});

describe('завершення генерації в панелі', () => {
  it('сповіщає і тоді, коли людина пішла на іншу сторінку', async () => {
    open('/admin/calendar');
    await screen.findByText('Інша сторінка');
    complete();
    expect(await screen.findAllByText('Генерацію завершено')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Відкрити' })).toBeInTheDocument();
  });

  it('на сторінці генератора — рівно одне сповіщення, без «Відкрити»', async () => {
    open('/admin/generation');
    await screen.findByRole('heading', { level: 1 });
    complete();
    expect(await screen.findAllByText('Генерацію завершено')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Відкрити' })).not.toBeInTheDocument();
  });
});
