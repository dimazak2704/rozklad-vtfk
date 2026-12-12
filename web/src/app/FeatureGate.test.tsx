import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { setMockTelegram } from '@/mocks/features';
import { apiPath } from '@/mocks/kit';
import { publicMetaNow } from '@/mocks/handlers/meta';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { FeatureGate } from './FeatureGate';

function renderGate() {
  return renderWithProviders(
    <FeatureGate feature="telegram">
      <h1>Сторінка бота</h1>
    </FeatureGate>,
    { route: '/admin/telegram' },
  );
}

describe('FeatureGate: сторінка лише з ботом', () => {
  it('бота немає (курсова) — «Такої сторінки немає» замість сторінки', async () => {
    renderGate();
    expect(await screen.findByRole('heading', { name: 'Такої сторінки немає' })).toBeInTheDocument();
    expect(screen.queryByText('Сторінка бота')).not.toBeInTheDocument();
  });

  it('бота немає — і вкладка каже «Сторінку не знайдено», а не назву сторінки бота', async () => {
    document.title = 'Telegram — Розклад ВТФК';
    renderGate();
    await screen.findByRole('heading', { name: 'Такої сторінки немає' });
    expect(document.title).toBe('Сторінку не знайдено — Розклад ВТФК');
  });

  it('бот працює — сторінка як є', async () => {
    setMockTelegram(true);
    renderGate();
    expect(await screen.findByRole('heading', { name: 'Сторінка бота' })).toBeInTheDocument();
  });

  it('старіший core без `features` — бот у ньому був, сторінка як є', async () => {
    server.use(
      http.get(apiPath('/public/meta'), () => {
        const { features: _omitted, ...meta } = publicMetaNow();
        return HttpResponse.json(meta);
      }),
    );
    renderGate();
    expect(await screen.findByRole('heading', { name: 'Сторінка бота' })).toBeInTheDocument();
  });

  it('meta не завантажилась — бота не показуємо', async () => {
    server.use(http.get(apiPath('/public/meta'), () => HttpResponse.json({ status: 500 }, { status: 500 })));
    renderGate();
    expect(await screen.findByRole('heading', { name: 'Такої сторінки немає' }, { timeout: 5000 })).toBeInTheDocument();
  });

  it('поки meta вантажиться — ні сторінки, ні «немає»: порожнє місце', () => {
    server.use(http.get(apiPath('/public/meta'), () => new Promise<Response>(() => undefined)));
    const { container } = renderGate();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
