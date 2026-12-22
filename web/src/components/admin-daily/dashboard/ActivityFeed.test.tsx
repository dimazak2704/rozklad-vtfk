import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { reasonWords } from '../format';
import type { FeedItem } from '../model';
import { ActivityFeed } from './ActivityFeed';

const item = (id: string, at: string, text: string): FeedItem => ({ id, sourceId: id, at, kind: 'absence', text, href: null });

describe('ActivityFeed: події через північ', () => {
  it('reveals the whole history without discarding older events', async () => {
    const user = userEvent.setup();
    const items = ['1', '2', '3', '4'].map((id) => item(id, '2026-11-12T10:00:00Z', `Подія ${id}`));
    renderWithProviders(<ActivityFeed items={items} fresh={new Set()} today="2026-11-12" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Ще 1 подія' }));
    expect(screen.getByText('Подія 4')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Згорнути' }));
    expect(screen.queryByText('Подія 4')).toBeNull();
  });

  it('події вчорашнього дня відділяє рядок «Вчора», сьогоднішні згори — без рядка', () => {
    // 00:30 і 00:03 — сьогодні за Києвом (12.11), 23:50 — ще 11.11
    const items = [
      item('a', '2026-11-11T22:30:00Z', 'Сьогоднішня подія'),
      item('b', '2026-11-11T22:03:00Z', 'Ще сьогодні'),
      item('c', '2026-11-11T21:50:00Z', 'Вчорашня подія'),
    ];
    renderWithProviders(<ActivityFeed items={items} fresh={new Set()} today="2026-11-12" />);
    const rows = within(screen.getByRole('list', { name: 'Останні дії' })).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(['00:30Сьогоднішня подія', '00:03Ще сьогодні', 'Вчора', '23:50Вчорашня подія']);
  });

  it('усі події — учора: рядок дня стоїть першим', () => {
    renderWithProviders(<ActivityFeed items={[item('a', '2026-11-11T15:00:00Z', 'Подія')]} fresh={new Set()} today="2026-11-12" />);
    const rows = within(screen.getByRole('list', { name: 'Останні дії' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/^Вчора$/);
  });
});

describe('ActivityFeed: розгорнута стрічка після «Назад»', () => {
  it('відкрив пʼяту подію, повернувся — стрічка так само розгорнута, подія на місці', async () => {
    const user = userEvent.setup();
    const items: FeedItem[] = ['1', '2', '3', '4', '5'].map((id) => ({
      ...item(id, '2026-11-12T10:00:00Z', `Подія ${id}`),
      href: `/admin/changes?date=2026-11-12&absence=a-${id}`,
    }));
    const router = createMemoryRouter(
      [
        { path: '/admin', element: <ActivityFeed items={items} fresh={new Set()} today="2026-11-12" /> },
        { path: '/admin/changes', element: <p>Заміни</p> },
      ],
      { initialEntries: ['/admin'] },
    );
    render(<RouterProvider router={router} />);
    await user.click(screen.getByRole('button', { name: 'Ще 2 події' }));
    await user.click(screen.getByRole('link', { name: /Подія 5/ }));
    expect(await screen.findByText('Заміни')).toBeInTheDocument();
    await act(() => router.navigate(-1));
    expect(await screen.findByRole('link', { name: /Подія 5/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Згорнути' })).toHaveAttribute('aria-expanded', 'true');
    // згорнути — так само лише в цьому записі історії, без нового кроку «Назад»
    await user.click(screen.getByRole('button', { name: 'Згорнути' }));
    expect(screen.queryByRole('link', { name: /Подія 5/ })).toBeNull();
    expect(router.state.historyAction).toBe('REPLACE');
  });
});

describe('reasonWords: причина словами, а не скороченням з аркуша', () => {
  it('«Зв.зам.» читається як «взаємна заміна», інша причина — текстом диспетчера', () => {
    expect(reasonWords('MUTUAL', null)).toBe('взаємна заміна');
    expect(reasonWords('ABSENT', null)).toBe('викладач відсутній');
    expect(reasonWords('OTHER', 'Конф.')).toBe('Конф.');
    expect(reasonWords('OTHER', '  ')).toBe('інша причина');
  });
});
