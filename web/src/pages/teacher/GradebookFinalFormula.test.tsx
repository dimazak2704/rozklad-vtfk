import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { FinalFormulaDto } from '@/api/finals';
import { notify } from '@/components/ui';
import { setMockFinalsClosed } from '@/mocks/finals-state';
import { demoGradebookId, setMockGradebookViewer } from '@/mocks/handlers/gradebook';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import GradebookSettingsPage from './GradebookSettingsPage';

/*
 * Lane 3-1b: the final formula editor in «Налаштування журналу» on the MSW demo gradebook «СТП» (the second student
 * has КП1 4 and КП2 5): presets, weights, rounding, the live preview of what changes, saving with a version.
 */

const STP = () => demoGradebookId('СТП');
const formulaPath = () => `/me/journal/gradebooks/${STP()}/final-formula`;

function renderSettings(query = `?gradebook=${STP()}`) {
  return renderWithProviders(<GradebookSettingsPage />, { route: `/me/journal/settings${query}` });
}

/** Редактор завантажено: видно прапорець «Як у коледжі». */
async function editor() {
  const college = await screen.findByRole('checkbox', { name: 'Як у коледжі' }, { timeout: 5000 });
  return { college };
}

const preview = () => screen.getByRole('heading', { level: 3 });

vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('формула підсумкової', () => {
  it('типово — як у коледжі: розрахунок прикладом, зберігати нічого', async () => {
    renderSettings();
    const { college } = await editor();
    expect(college).toBeChecked();
    expect(screen.getByText(/Типова формула коледжу: середнє КП, округлення до найближчого/)).toBeInTheDocument();
    expect(preview()).toHaveTextContent('Так рахується зараз');
    expect(screen.getByText(/= .* → \d+$/, { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зберегти формулу' })).toBeDisabled();
    expect(screen.queryByRole('radiogroup', { name: 'Як рахувати' })).not.toBeInTheDocument();
  });

  it('ваги порівну нічого не змінюють; округлення «Униз» — «Зміниться в …» з новим розрахунком; зберігається', async () => {
    const user = userEvent.setup();
    const success = vi.spyOn(notify, 'success');
    renderSettings();
    const { college } = await editor();
    await user.click(college);
    await user.click(screen.getByRole('radio', { name: /^КП з вагами/ }));
    expect(screen.getByRole('spinbutton', { name: 'КП1' })).toHaveValue('0,5');
    expect(screen.getByRole('spinbutton', { name: 'КП2' })).toHaveValue('0,5');
    expect(preview()).toHaveTextContent('Підсумкові не зміняться');
    await user.click(screen.getByRole('radio', { name: 'Униз' }));
    expect(preview()).toHaveTextContent(/^Зміниться в \d+ студент/);
    const changed = screen.getByRole('list', { name: 'Студенти, у яких зміниться підсумкова' });
    expect(changed).toHaveTextContent('4 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 4');
    await user.click(screen.getByRole('button', { name: 'Зберегти формулу' }));
    await waitFor(() => expect(success).toHaveBeenCalledWith(expect.stringMatching(/^Формулу збережено\. Змінилась підсумкова в \d+ студент/)));
    const saved = await api.get<FinalFormulaDto>(formulaPath());
    expect(saved).toMatchObject({ scope: 'GRADEBOOK', preset: 'WEIGHTED', rounding: 'FLOOR', weights: expect.arrayContaining([expect.objectContaining({ weight: 0.5 })]) });
    await waitFor(() => expect(preview()).toHaveTextContent('Так рахується зараз'));
  });

  it('ваги не дають 1: сказано, скільки зараз, зберегти не можна', async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click((await editor()).college);
    await user.click(screen.getByRole('radio', { name: /^КП з вагами/ }));
    const kp2 = screen.getByRole('spinbutton', { name: 'КП2' });
    await user.clear(kp2);
    await user.type(kp2, '0,4{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Ваги КП разом мають дати 1, а зараз 0,9.');
    expect(screen.getByRole('button', { name: 'Зберегти формулу' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Порівну' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('екзамен без стовпця екзамену — підказка, де його додати; частки доповнюють одна одну', async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click((await editor()).college);
    await user.click(screen.getByRole('radio', { name: /^Семестр і екзамен/ }));
    expect(screen.getByText(/ще немає стовпця екзамену/)).toBeInTheDocument();
    const semester = screen.getByRole('spinbutton', { name: 'Семестр (середнє КП)' });
    await user.clear(semester);
    await user.type(semester, '0,6{Enter}');
    expect(screen.getByRole('spinbutton', { name: 'Екзамен' })).toHaveValue('0,4');
  });

  it('формулу щойно змінили (409): повідомлення й нова формула замість чернетки', async () => {
    const user = userEvent.setup();
    server.use(
      http.put(apiPath('/me/journal/gradebooks/:id/final-formula'), () =>
        HttpResponse.json(
          { type: 'urn:rozklad:problem:stale-data', title: 'Дані змінилися', status: 409, detail: 'Відомість щойно змінив хтось інший.' },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    renderSettings();
    await user.click((await editor()).college);
    await user.click(screen.getByRole('radio', { name: /^Залік/ }));
    await user.click(screen.getByRole('button', { name: 'Зберегти формулу' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Формулу щойно змінив хтось інший');
  });

  it('закрита відомість: формула лише для перегляду, кнопки збереження немає', async () => {
    setMockFinalsClosed(STP(), { at: '2026-11-19T07:55:00Z', by: 'Кренцін' });
    renderSettings();
    const { college } = await editor();
    expect(screen.getByText(/Відомість закрито: формулу вже не змінити/)).toBeInTheDocument();
    expect(college).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Зберегти формулу' })).not.toBeInTheDocument();
  });

  it('адміністратор зберігає лише з причиною', async () => {
    const user = userEvent.setup();
    setMockGradebookViewer({ teacherId: null, admin: true });
    renderSettings();
    await user.click((await editor()).college);
    await user.click(screen.getByRole('radio', { name: /^Залік/ }));
    const save = screen.getByRole('button', { name: 'Зберегти формулу' });
    expect(save).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: /Причина/ }), 'Залік за навчальним планом');
    await user.click(save);
    await waitFor(async () => expect((await api.get<FinalFormulaDto>(formulaPath())).preset).toBe('CREDIT'));
  });

  it('без ?gradebook= єдиний власний журнал обрано сам', async () => {
    renderSettings('');
    await editor();
    const picker = screen.getByRole('combobox', { name: 'Журнал' });
    expect(within(picker).getByText('4КІ1, СТП')).toBeInTheDocument();
  });
});
