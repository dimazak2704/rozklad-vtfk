import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { OrderDto, OrderRevisionDto } from '@/api/types';
import { order35 } from '@/mocks/handlers/admin-daily/orders';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { OrderVersions } from './Correction';

const order: OrderDto = { ...order35(), revision: 2, correctedAt: '2026-10-17T08:00:00Z', correctedBy: 'admin' };
const revision: OrderRevisionDto = {
  revision: 1,
  title: order.title,
  items: order.items,
  roomChanges: [],
  notes: [],
  signatoryPosition: order.signatoryPosition,
  signatoryName: order.signatoryName,
  publishedAt: '2026-10-16T12:40:00Z',
  publishedBy: 'admin',
  replacedAt: '2026-10-17T08:00:00Z',
  replacedBy: 'admin',
};

describe('OrderVersions: попередні версії розпорядження', () => {
  it('не завантажились — каже про це й дає повторити', async () => {
    server.use(
      http.get(apiPath('/admin/orders/:id/revisions'), () => problem({ status: 503 }), { once: true }),
      http.get(apiPath('/admin/orders/:id/revisions'), () => HttpResponse.json([revision])),
    );
    renderWithProviders(<OrderVersions order={order} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Попередні версії не завантажилися.');
    await userEvent.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByRole('list', { name: 'Попередні версії' })).toHaveTextContent('Версія 1 від');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ще вантажаться — видно, що список у дорозі', async () => {
    server.use(
      http.get(apiPath('/admin/orders/:id/revisions'), async () => {
        await delay('infinite');
        return HttpResponse.json([]);
      }),
    );
    renderWithProviders(<OrderVersions order={order} />);
    expect(await screen.findByText('Завантажуємо попередні версії…')).toBeInTheDocument();
  });
});
