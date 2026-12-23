import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeDto } from '@/api/types';
import { teacherNamed } from '@/mocks/fixtures';
import { changesForTeacher } from '@/mocks/handlers/public';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { MyUpcomingChanges } from './MyUpcomingChanges';

const krentsin = teacherNamed('Кренцін');
/** Понеділок, 9 листопада, 10:05 за Києвом: запит — на завтра, 1 пара. */
const NOW = new Date('2026-11-09T08:05:00Z');

function confirmed(patch: Partial<ChangeDto> = {}): ChangeDto {
  const found = changesForTeacher(krentsin.id, NOW).find((change) => change.status === 'PENDING_CONFIRMATION' && change.date === '2026-11-10');
  if (!found) throw new Error('у демо-даних немає запиту на завтра');
  return { ...found, status: 'CONFIRMED', teacherAnswer: 'CONFIRM', ...patch };
}

function serve(...changes: ChangeDto[]) {
  server.use(http.get(apiPath('/me/changes'), () => Response.json(changes)));
}

describe('«Мої заміни»: рядок відкриває деталі', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('після підтвердження рядок каже коли, о котрій, що, де, замість кого і стан — і виглядає як кнопка', async () => {
    const change = confirmed();
    serve(change);
    renderWithProviders(<MyUpcomingChanges />);
    const mine = await screen.findByRole('region', { name: 'Мої заміни' });
    const row = await within(mine).findByRole('button', { name: /^Деталі заміни:/ });
    expect(row).toHaveAttribute('aria-haspopup', 'dialog');
    expect(row).toHaveTextContent('Завтра');
    expect(row).toHaveTextContent(/1\s+пара/);
    expect(await within(row).findByText('08:30')).toBeInTheDocument();
    expect(row).toHaveTextContent(/ауд\. 14 · замість Непийвода/);
    expect(within(row).getByText('Підтверджено')).toBeInTheDocument();
    // усередині кнопки — лише текст: ні вкладених кнопок, ні посилань
    expect(row.querySelectorAll('a, button, [tabindex]')).toHaveLength(0);
  });

  it('кілька пар: рядок, його підпис і картка називають усі пари й час від першої до останньої', async () => {
    serve(confirmed({ kind: 'ADDITIONAL', pairFrom: 1, pairTo: 2 }));
    const user = userEvent.setup();
    renderWithProviders(<MyUpcomingChanges />, { route: '/me' });
    const row = await screen.findByRole('button', { name: /^Деталі додаткової пари:/ });
    expect(await within(row).findByText('08:30–10:40')).toBeInTheDocument();
    expect(row).toHaveTextContent(/1–2\s+пари/);
    await user.click(row);
    const card = await screen.findByRole('dialog', { name: /^Деталі додаткової пари: 4КІ2, завтра, 10\s+листопада, 1–2\s+пари$/ });
    expect(within(card).getByText(/^Вівторок, 10\s+листопада, 1–2\s+пари · 08:30–10:40$/)).toBeInTheDocument();
  });

  it('клік відкриває картку з датою, часом, групою й аудиторією на день заміни; Escape закриває й повертає фокус', async () => {
    const change = confirmed();
    serve(change);
    const user = userEvent.setup();
    renderWithProviders(<MyUpcomingChanges />, { route: '/me' });
    const row = await screen.findByRole('button', { name: /^Деталі заміни:/ });
    await screen.findByText('08:30');
    await user.click(row);
    const card = await screen.findByRole('dialog', { name: /^Деталі заміни: 4КІ2, завтра, 10\s+листопада, 1\s+пара$/ });
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(within(card).getByText(/^Вівторок, 10\s+листопада, 1\u2011ша пара · 08:30–09:30$/)).toBeInTheDocument();
    const group = within(card).getByRole('link', { name: /^4КІ2/ });
    expect(group).toHaveAttribute('href', `/g/${encodeURIComponent('4КІ2')}?view=day&date=2026-11-10`);
    const room = within(card).getByRole('link', { name: /^ауд\.\s*14/ });
    expect(room.getAttribute('href')).toMatch(/^\/r\/[^?]+\?view=day&date=2026-11-10$/);
    // «Веде» — я сам: не посилання на власний розклад
    expect(within(card).queryByRole('link', { name: /Кренцін/ })).not.toBeInTheDocument();
    expect(within(card).getByText('Підтверджено')).toBeInTheDocument();
    expect(within(card).getByText(/^Розпорядження ще не опубліковано/)).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(row).toHaveFocus();
  });

  it('з клавіатури: Tab до рядка, Enter відкриває картку', async () => {
    serve(confirmed());
    const user = userEvent.setup();
    renderWithProviders(<MyUpcomingChanges />);
    const row = await screen.findByRole('button', { name: /^Деталі заміни:/ });
    await user.tab();
    expect(row).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: /^Деталі заміни:/ })).toBeInTheDocument();
  });

  it('до публікації картка не бере пару з публічного розкладу групи — лише дані кабінету', async () => {
    serve(confirmed());
    const requested: string[] = [];
    const onRequest = ({ request }: { request: Request }) => requested.push(new URL(request.url).pathname);
    server.events.on('request:start', onRequest);
    try {
      const user = userEvent.setup();
      renderWithProviders(<MyUpcomingChanges />);
      await user.click(await screen.findByRole('button', { name: /^Деталі заміни:/ }));
      const card = await screen.findByRole('dialog', { name: /^Деталі заміни:/ });
      // нова дисципліна й закреслене «було» — із заміни, а не стара пара Непийводи як чинна
      expect(within(card).getByText('Заміна')).toBeInTheDocument();
      expect(within(card).getByText(/НДЕКСМ · Непийвода/).tagName).toBe('S');
      expect(requested.some((path) => path.includes('/public/schedule'))).toBe(false);
    } finally {
      server.events.removeListener('request:start', onRequest);
    }
  });

  it('аудиторію не вказано: у рядку її немає, а картка каже «не вказано» і не дає посилання на аудиторію', async () => {
    const base = confirmed();
    serve({ ...base, new: { ...base.new, room: null }, original: { ...base.original, room: null } });
    const user = userEvent.setup();
    renderWithProviders(<MyUpcomingChanges />);
    const row = await screen.findByRole('button', { name: /^Деталі заміни:/ });
    expect(row).not.toHaveTextContent(/ауд\./);
    expect(row).toHaveTextContent('замість Непийвода');
    await user.click(row);
    const card = await screen.findByRole('dialog', { name: /^Деталі заміни:/ });
    expect(within(card).getByText('не вказано')).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: /^ауд\./ })).not.toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /^4КІ2/ })).toBeInTheDocument();
  });

  it('заміна, яку виправлення передало іншому: рядок і картка кажуть це, без кнопок відповіді', async () => {
    serve(confirmed({ status: 'APPLIED', supersededBy: { changeId: '00000000-0000-4000-8000-0000000000c2', kind: 'REPLACE_TEACHER', orderId: null } }));
    const user = userEvent.setup();
    renderWithProviders(<MyUpcomingChanges />);
    const row = await screen.findByRole('button', { name: /^Деталі заміни:/ });
    expect(within(row).getByText('Передано іншому')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Підтверджую|Не можу/ })).not.toBeInTheDocument();
    await user.click(row);
    const card = await screen.findByRole('dialog', { name: /^Деталі заміни:/ });
    // найперше — що пара вже не моя; колишні подробиці з «Веде» — нижче, під підписом
    expect(card).toHaveTextContent(/^Стан\s*Передано іншому\s*Розпорядження виправили: вести цю пару вам уже не потрібно\./);
    const former = within(card).getByRole('region', { name: 'До виправлення' });
    expect(former).toHaveTextContent('Веде');
    expect(former).toHaveTextContent('Непийвода');
  });

  it('«Не можу» після публікації: стан, пояснення і мій коментар у картці', async () => {
    serve(confirmed({ status: 'APPLIED', approvalMode: 'NOTIFY', teacherAnswer: 'DECLINE', responseComment: 'Маю пару в іншому корпусі' }));
    const user = userEvent.setup();
    renderWithProviders(<MyUpcomingChanges />);
    const row = await screen.findByRole('button', { name: /^Деталі заміни:/ });
    expect(within(row).getByText('Ви повідомили, що не можете')).toBeInTheDocument();
    await user.click(row);
    const card = await screen.findByRole('dialog', { name: /^Деталі заміни:/ });
    expect(within(card).getByText('Маю пару в іншому корпусі')).toBeInTheDocument();
    expect(within(card).getByText(/Диспетчер вирішить/)).toBeInTheDocument();
  });

  it('виправлення перенесло пару: у рядку й картці — чинна аудиторія, і сказано, що розпорядження виправили', async () => {
    serve(confirmed({ status: 'APPLIED', currentRoom: { id: 'room-304', name: '304', type: 'CLASSROOM' } }));
    const user = userEvent.setup();
    renderWithProviders(<MyUpcomingChanges />);
    const row = await screen.findByRole('button', { name: /^Деталі заміни:/ });
    expect(row).toHaveTextContent(/ауд\.\s304 · замість Непийвода/);
    expect(within(row).getByText('Виправлено: інша аудиторія')).toBeInTheDocument();
    await user.click(row);
    const card = await screen.findByRole('dialog', { name: /^Деталі заміни:/ });
    expect(within(card).getByRole('link', { name: /^ауд\.\s*304/ })).toBeInTheDocument();
    expect(within(card).getByText('Розпорядження виправили, решта без змін.')).toBeInTheDocument();
    expect(card).not.toHaveTextContent('та в розкладі групи');
  });

  it('пару забрав блок із виправлення: заміна позначена зміненою, а не чинною', async () => {
    serve(confirmed({ status: 'APPLIED', supersededBy: { changeId: 'c2', kind: 'BLOCK', orderId: null } }));
    const user = userEvent.setup();
    renderWithProviders(<MyUpcomingChanges />);
    const row = await screen.findByRole('button', { name: /^Деталі заміни:/ });
    expect(within(row).getByText('Змінено виправленням')).toBeInTheDocument();
    await user.click(row);
    // блок може вести той самий викладач: «вам уже не потрібно» було б неправдою
    expect(await screen.findByRole('dialog')).toHaveTextContent(/замість цієї пари тепер блок пар\. Чинний розклад — у «Моїх парах»\./);
  });
});
