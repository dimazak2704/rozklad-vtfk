import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/errors';
import { setMockAiProvider } from '@/mocks/handlers/assist';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { AiBadge } from './AiBadge';
import { AiSuggestionPanel } from './AiSuggestionPanel';

describe('AiSuggestionPanel', () => {
  it('режим цілі береться з /api/capabilities: демо-стенд показує «Демо-ШІ» і кнопку пропозиції', async () => {
    const user = userEvent.setup();
    const onRequest = vi.fn();
    renderWithProviders(
      <AiSuggestionPanel purpose="STUDENT_LIST_LAYOUT" title="Стовпці списку групи" state="idle" onRequest={onRequest} />,
    );
    const panel = await screen.findByRole('region', { name: 'Стовпці списку групи' });
    expect(within(panel).getByText('Демо-ШІ: відповіді-зразки, ключ не налаштовано')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Запропонувати з ШІ' }));
    expect(onRequest).toHaveBeenCalledOnce();
  });

  it('з ключем — чесна позначка «імена студентів не передаються»', async () => {
    setMockAiProvider('LIVE');
    renderWithProviders(
      <AiSuggestionPanel purpose="PROGRAM_TOPICS" title="Теми з програми" state="idle" onRequest={() => undefined} />,
    );
    expect(await screen.findByText('ШІ-пропозиція · імена студентів не передаються')).toBeInTheDocument();
  });

  it('ціль вимкнено (DEC-10: дані студентів) — тихе речення замість кнопки, або нічого', async () => {
    const first = renderWithProviders(
      <AiSuggestionPanel purpose="GROUP_SUMMARY" title="Огляд групи" state="idle" onRequest={() => undefined} />,
    );
    expect(await screen.findByText('ШІ для цього вимкнено, працюють звичайні правила.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    first.unmount();

    const hidden = renderWithProviders(
      <AiSuggestionPanel purpose="GROUP_SUMMARY" title="Огляд групи" state="idle" whenOff="hidden" onRequest={() => undefined} />,
    );
    await vi.waitFor(() => expect(hidden.queryClient.getQueryState(['assist', 'capabilities'])?.status).toBe('success'));
    expect(hidden.container).toBeEmptyDOMElement();
  });

  it('поки можливості невідомі або не завантажились — нічого не обіцяє', async () => {
    server.use(http.get(apiPath('/capabilities'), () => HttpResponse.json({ title: 'x' }, { status: 500 })));
    const { container, queryClient } = renderWithProviders(
      <AiSuggestionPanel purpose="PROGRAM_TOPICS" title="Теми" state="idle" onRequest={() => undefined} />,
    );
    expect(container).toBeEmptyDOMElement();
    await vi.waitFor(() => expect(queryClient.getQueryState(['assist', 'capabilities'])?.status).toBe('error'));
    expect(container).toBeEmptyDOMElement();
  });

  it('ШІ думає: статус для читача екрана, aria-busy і «Скасувати»', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    renderWithProviders(<AiSuggestionPanel purpose="PROGRAM_TOPICS" mode="DEMO" title="Теми" state="loading" onCancel={onCancel} />);
    const panel = screen.getByRole('region', { name: 'Теми' });
    expect(panel).toHaveAttribute('aria-busy', 'true');
    expect(within(panel).getByRole('status')).toHaveTextContent('ШІ готує пропозицію…');
    await user.click(within(panel).getByRole('button', { name: 'Скасувати' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('готова пропозиція: дії і що бачив ШІ — з позначками замість імен', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn();
    const onDismiss = vi.fn();
    const onRequest = vi.fn();
    renderWithProviders(
      <AiSuggestionPanel
        purpose="STUDENT_LIST_LAYOUT"
        mode="LIVE"
        title="Стовпці списку групи"
        state="ready"
        onAccept={onAccept}
        onDismiss={onDismiss}
        onRequest={onRequest}
        masked="Стовпець A: [S1], [S2]; стовпець C: [EMAIL]"
      >
        <p>A — ПІБ, C — e-mail</p>
      </AiSuggestionPanel>,
    );
    expect(screen.getByText('A — ПІБ, C — e-mail')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Застосувати' }));
    await user.click(screen.getByRole('button', { name: 'Відхилити' }));
    await user.click(screen.getByRole('button', { name: 'Інша пропозиція' }));
    expect([onAccept, onDismiss, onRequest].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);

    await user.click(screen.getByText('Що бачив ШІ'));
    expect(screen.getByText('[студент 1]')).toBeInTheDocument();
    expect(screen.getByText('[e-mail]')).toBeInTheDocument();
  });

  it('застосовуємо: решта дій недоступна', () => {
    renderWithProviders(
      <AiSuggestionPanel
        purpose="PROGRAM_TOPICS"
        mode="LIVE"
        title="Теми"
        state="ready"
        accepting
        onAccept={() => undefined}
        onDismiss={() => undefined}
      >
        текст
      </AiSuggestionPanel>,
    );
    expect(screen.getByRole('button', { name: 'Відхилити' })).toBeDisabled();
  });

  it('відмова через персональні дані: без «Спробувати ще раз», лише «Продовжити вручну»', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    renderWithProviders(
      <AiSuggestionPanel
        purpose="TEXT_DRAFT"
        mode="LIVE"
        title="Чернетка"
        state="error"
        error={new ApiError({ status: 422, code: 'AI_PAYLOAD_REJECTED' })}
        onRequest={() => undefined}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/персональні дані/);
    expect(screen.queryByRole('button', { name: 'Спробувати ще раз' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Продовжити вручну' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('відповідь не за форматом — можна повторити', async () => {
    const user = userEvent.setup();
    const onRequest = vi.fn();
    renderWithProviders(
      <AiSuggestionPanel
        purpose="PROGRAM_TOPICS"
        mode="DEMO"
        title="Теми"
        state="error"
        error={new ApiError({ status: 502, code: 'AI_ANSWER_INVALID' })}
        onRequest={onRequest}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(onRequest).toHaveBeenCalledOnce();
  });
});

describe('AiBadge', () => {
  it('коротка позначка для рядків; OFF і невідомий режим — без позначки', () => {
    const { rerender, container } = renderWithProviders(<AiBadge mode="DEMO" variant="short" />);
    expect(screen.getByText('Демо-ШІ')).toBeInTheDocument();
    rerender(<AiBadge mode="OFF" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<AiBadge />);
    expect(container).toBeEmptyDOMElement();
  });
});
