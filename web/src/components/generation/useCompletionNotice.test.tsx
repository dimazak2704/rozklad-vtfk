import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';
import { useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenerationJobDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { Toaster } from '@/components/ui/Toaster';
import { useCompletionNotice } from './useCompletionNotice';

const page = vi.hoisted(() => ({ isOffice: true, complete: (_job: unknown): void => undefined }));
vi.mock('@/auth/useCurrentUser', () => ({ useCurrentUser: () => ({ isOffice: page.isOffice }) }));
vi.mock('@/api/live', () => ({
  useServerEvent: (type: string, handler: (job: unknown) => void) => {
    if (type === 'generation.completed') page.complete = handler;
  },
}));

function Panel() {
  useCompletionNotice();
  const { pathname, search } = useLocation();
  return <p>{pathname + search}</p>;
}

const job = { id: 'j-1', status: 'SOLVED', stopReason: 'NO_IMPROVEMENT', hardScore: 0, softScore: -5, progress: [] } as unknown as GenerationJobDto;

function open(route: string) {
  return renderWithProviders(
    <>
      <Panel />
      <Toaster />
    </>,
    { route },
  );
}

beforeEach(() => {
  page.isOffice = true;
});
afterEach(() => {
  toast.dismiss();
});

describe('сповіщення про завершену генерацію', () => {
  it('на іншій сторінці панелі — одне, з «Відкрити», що веде до результату', async () => {
    open('/admin/calendar');
    act(() => page.complete(job));
    expect(await screen.findAllByText('Генерацію завершено')).toHaveLength(1);
    // fireEvent: жест змахування sonner потребує setPointerCapture, якого jsdom не має
    fireEvent.click(screen.getByRole('button', { name: 'Відкрити' }));
    expect(screen.getByText('/admin/generation?job=j-1')).toBeInTheDocument();
  });

  it('на самій сторінці генератора — теж одне, але без «Відкрити»', async () => {
    open('/admin/generation');
    act(() => page.complete({ ...job, id: 'j-2', hardScore: -2 }));
    expect(await screen.findAllByText('Генерацію завершено з конфліктами')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Відкрити' })).not.toBeInTheDocument();
  });

  it('невдала задача поза генератором — помилка з «Відкрити»', async () => {
    open('/admin/calendar');
    act(() => page.complete({ ...job, id: 'j-3', status: 'FAILED' }));
    const notice = (await screen.findByText('Генерація не вдалася')).closest<HTMLElement>('[data-sonner-toast]');
    fireEvent.click(within(notice as HTMLElement).getByRole('button', { name: 'Відкрити' }));
    expect(screen.getByText('/admin/generation?job=j-3')).toBeInTheDocument();
  });

  it('невдала задача на сторінці генератора — без сповіщення: помилку показує панель задачі', async () => {
    open('/admin/generation');
    act(() => page.complete({ ...job, id: 'j-5', status: 'FAILED' }));
    // успішна після неї зʼявляється, а невдалої так і немає
    act(() => page.complete({ ...job, id: 'j-8' }));
    expect(await screen.findByText('Генерацію завершено')).toBeInTheDocument();
    expect(screen.queryByText('Генерація не вдалася')).not.toBeInTheDocument();
  });

  it('скасована задача й людина без доступу до генератора — без сповіщення', async () => {
    open('/admin');
    act(() => page.complete({ ...job, id: 'j-6', status: 'CANCELLED' }));
    page.isOffice = false;
    act(() => page.complete({ ...job, id: 'j-4' }));
    act(() => page.complete({ ...job, id: 'j-7', status: 'FAILED' }));
    await waitFor(() => expect(document.querySelector('[data-sonner-toast]')).toBeNull());
  });
});
