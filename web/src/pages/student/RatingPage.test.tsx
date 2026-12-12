import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { MyClaimsDto } from '@/api/rating';
import { Toaster } from '@/components/ui/Toaster';
import { apiPath, problem } from '@/mocks/kit';
import { setMockStandTime } from '@/mocks/handlers/meta';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import RatingPage from './RatingPage';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));

/**
 * jsdom replaces File and FormData with its own, which Node's fetch cannot serialise: put the native ones back
 * (as StudentsImportPage.test.tsx does). `URL.createObjectURL` for the photo preview is missing in jsdom.
 */
beforeEach(async () => {
  setMockStandTime('2026-11-19T08:00:00Z');
  const nodeBuffer = 'node:buffer';
  const { File: NodeFile } = (await import(/* @vite-ignore */ nodeBuffer)) as { File: typeof File };
  const native = await new Request('http://localhost/', { method: 'POST', body: new URLSearchParams('a=1') }).formData();
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', native.constructor);
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

function renderPage() {
  return renderWithProviders(
    <>
      <RatingPage />
      <Toaster />
    </>,
    { route: '/s/rating' },
  );
}

const total = () => screen.getByTestId('score-total').textContent;
const slow = { timeout: 3000 };

describe('student «Рейтинг»', () => {
  it('moves the forecast when a stepper changes a grade and marks the tried grade', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByTestId('target-sentence', undefined, slow)).toHaveTextContent(/^До цілі 80 бракує/);
    const before = total();
    const list = screen.getByRole('list', { name: 'Оцінки для розрахунку' });
    const up = within(list).getAllByRole('button', { name: /^Більше: / }).find((b) => !(b as HTMLButtonElement).disabled)!;
    await user.click(up);
    // the stepper shows the old grade struck through at once; the score follows from the server
    expect(within(list).getByLabelText(/^було /)).toBeInTheDocument();
    await waitFor(() => expect(total()).not.toBe(before), slow);
    expect(screen.getByText('ваш варіант')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Повернути прогноз' }));
    await waitFor(() => expect(total()).toBe(before), slow);
    expect(within(list).queryByLabelText(/^було /)).not.toBeInTheDocument();
  });

  it('applies the shortest path in one tap and crosses the target', async () => {
    const user = userEvent.setup();
    renderPage();
    const steps = await screen.findByRole('list', { name: 'Що підтягнути' }, slow);
    expect(within(steps).getAllByRole('listitem').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Спробувати цей шлях' }));
    await waitFor(() => expect(screen.getByTestId('target-sentence')).toHaveTextContent(/^(Ви вище цілі|Рівно на цілі)/), slow);
    expect(screen.getByTestId('path-sentence')).toHaveTextContent('Ціль досягнута: підтягувати нічого не треба.');
  });

  it('remembers the chosen target on this device', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('target-sentence', undefined, slow);
    await user.click(screen.getByRole('button', { name: 'Більше: ціль, балів' }));
    await waitFor(() => expect(screen.getByTestId('target-sentence')).toHaveTextContent(/цілі 81/), slow);
    expect(window.localStorage.getItem('rozklad.rating.target')).toBe('81');
  });

  it('submits a claim with a photo in three steps', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Подати заявку' }, slow));
    const dialog = await screen.findByRole('dialog', { name: 'За що бали?' });
    // a step cannot be skipped
    await user.click(within(dialog).getByRole('button', { name: 'Далі' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Оберіть, за що просите бали.');
    await user.click(within(dialog).getByRole('radio', { name: /Доповідь на конференції/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Далі' }));

    const details = await screen.findByRole('dialog', { name: 'Що саме і коли' });
    await user.type(within(details).getByRole('textbox', { name: /^Що саме/ }), 'Конференція «Молодь і ІТ» (демо)');
    await user.click(within(details).getByRole('button', { name: 'Далі' }));

    const evidence = await screen.findByRole('dialog', { name: 'Доказ' });
    await user.click(within(evidence).getByRole('button', { name: 'Надіслати заявку' }));
    expect(within(evidence).getByRole('alert')).toHaveTextContent(/потрібне фото/);
    fireEvent.change(screen.getByTestId('evidence-file'), { target: { files: [new File([PNG], 'dyplom.png', { type: 'image/png' })] } });
    expect(within(evidence).getByText('dyplom.png')).toBeInTheDocument();
    await user.click(within(evidence).getByRole('button', { name: 'Надіслати заявку' }));

    expect(await screen.findByText('Заявку надіслано куратору')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const mine = screen.getByRole('list', { name: 'Мої заявки' });
    expect(within(mine).getByText('Конференція «Молодь і ІТ» (демо)')).toBeInTheDocument();
    const stored = await api.get<MyClaimsDto>('/student/me/rating/claims');
    expect(stored.items[0]).toMatchObject({ title: 'Конференція «Молодь і ІТ» (демо)', evidence: { contentType: 'image/png' } });
  });

  it('refuses a too large photo before sending and shows the deadline error on the date step', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(apiPath('/student/me/rating/claims'), () =>
        problem({ status: 422, slug: 'business-rule', code: 'RATING_CLAIM_DEADLINE_PASSED', detail: 'Заявки за цей семестр приймалися до 13.01.2027 включно.' }),
      ),
    );
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Подати заявку' }, slow));
    await user.click(await screen.findByRole('radio', { name: /Олімпіада/ }));
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await user.type(await screen.findByRole('textbox', { name: /^Що саме/ }), 'Олімпіада (демо)');
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await screen.findByRole('dialog', { name: 'Доказ' });
    fireEvent.change(screen.getByTestId('evidence-file'), { target: { files: [new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/завеликий/);
    fireEvent.change(screen.getByTestId('evidence-file'), { target: { files: [new File([PNG], 'dyplom.png', { type: 'image/png' })] } });
    await user.click(screen.getByRole('button', { name: 'Надіслати заявку' }));
    // the server's answer goes back to the step it is about
    const details = await screen.findByRole('dialog', { name: 'Що саме і коли' });
    expect(within(details).getByText('Заявки за цей семестр приймалися до 13.01.2027 включно.')).toBeInTheDocument();
  });

  it('explains when there is no semester to rate', async () => {
    server.use(
      http.get(apiPath('/student/me/rating'), () =>
        problem({ status: 422, slug: 'business-rule', code: 'RATING_NO_SEMESTER', detail: 'Немає семестру для рейтингу.' }),
      ),
    );
    renderPage();
    expect(await screen.findByText('Зараз немає активного семестру.', undefined, slow)).toBeInTheDocument();
    expect(screen.queryByTestId('score-ring')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Подати заявку' })).toBeInTheDocument();
  });

  it('says so when the what-if limit is hit, without losing the forecast', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('target-sentence', undefined, slow);
    server.use(
      http.post(apiPath('/student/me/rating/simulate'), () =>
        problem({ status: 429, slug: 'too-many-requests', code: 'RATING_SIMULATION_LIMIT', detail: 'Забагато розрахунків поспіль.' }),
      ),
    );
    const list = screen.getByRole('list', { name: 'Оцінки для розрахунку' });
    await user.click(within(list).getAllByRole('button', { name: /^Більше: / }).find((b) => !(b as HTMLButtonElement).disabled)!);
    expect(await screen.findByText(/Забагато розрахунків|зачекайте/i, undefined, slow)).toBeInTheDocument();
    expect(screen.getByTestId('score-ring')).toBeInTheDocument();
  });
});
