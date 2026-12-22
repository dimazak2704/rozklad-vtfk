import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { User } from 'oidc-client-ts';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/api/queryClient';
import { AbsenceList } from '@/components/teacher/AbsenceList';
import { SubstitutionRequests } from '@/components/teacher/SubstitutionRequests';
import { useDeferredDelete } from '@/components/teacher/useDeferredDelete';
import { notify } from '@/components/ui/toast';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { teacherNamed } from '@/mocks/fixtures';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { ForbiddenPage } from '@/pages/system/ForbiddenPage';
import { renderWithProviders } from '@/test/render';
import { AuthHost } from './AuthHost';
import { OIDC_USER_KEY } from './session';
import { useCurrentUser } from './useCurrentUser';
import { userManager } from './userManager';

/** Справжні AuthHost, AuthProvider і UserManager; замінено лише відповіді сервісу входу й сам перехід. */
const DISCOVERY = '*/auth/.well-known/openid-configuration';
const LEAVE = 'Увійти іншим обліковим записом';

function Viewer() {
  const { status, user } = useCurrentUser();
  return <output data-testid="viewer">{`${status} ${user?.id ?? ''}`.trim()}</output>;
}

async function renderSignedIn(page?: ReactNode) {
  const now = Math.floor(Date.now() / 1000);
  await userManager.storeUser(
    new User({
      access_token: 'x.e30.y',
      token_type: 'Bearer',
      profile: { sub: 'u-1', iss: 'http://localhost/auth', aud: 'rozklad-web', iat: now, exp: now + 3600 },
      expires_at: now + 3600,
    }),
  );
  renderWithProviders(
    <AuthHost active onSigninCallback={() => undefined}>
      <Viewer />
      {page}
      <ForbiddenPage />
      <ToasterHost />
    </AuthHost>,
  );
  await waitFor(() => expect(screen.getByTestId('viewer')).toHaveTextContent('authenticated u-1'));
}

const answer = () =>
  HttpResponse.json({ issuer: 'http://localhost/auth', end_session_endpoint: 'http://localhost/auth/connect/logout' });

beforeEach(() => {
  queryClient.clear();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(() => userManager.removeUser());
});

describe('вихід', () => {
  it('сервіс входу недоступний: людина лишається у вході, сповіщення пропонує повторити, і повтор виходить', async () => {
    server.use(http.get(DISCOVERY, () => HttpResponse.error()));
    window.sessionStorage.setItem('rozklad.journal', '{}');
    const user = userEvent.setup();
    await renderSignedIn();
    await user.click(screen.getByRole('button', { name: LEAVE }));

    expect(await screen.findByText('Не вдалося вийти, спробуйте ще раз')).toBeInTheDocument();
    expect(screen.getByTestId('viewer')).toHaveTextContent('authenticated u-1');
    expect(window.sessionStorage.getItem(OIDC_USER_KEY)).not.toBeNull();
    expect(window.sessionStorage.getItem('rozklad.journal')).not.toBeNull();

    server.use(http.get(DISCOVERY, answer));
    const redirect = vi.spyOn(userManager, 'signoutRedirect').mockResolvedValue();
    // з клавіатури: jsdom не має setPointerCapture, який викликає sonner
    screen.getByRole('button', { name: 'Повторити' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(redirect).toHaveBeenCalledOnce());
    expect(window.sessionStorage.getItem('rozklad.journal')).toBeNull();
  });

  it('опис сервісу входу вже в памʼяті, але сервіс зараз відповідає 502: теж не виходить', async () => {
    server.use(http.get(DISCOVERY, answer));
    await userManager.metadataService.getMetadata();
    server.use(http.get(DISCOVERY, () => new HttpResponse(null, { status: 502 })));
    const redirect = vi.spyOn(userManager, 'signoutRedirect').mockResolvedValue();
    await renderSignedIn();
    await userEvent.click(screen.getByRole('button', { name: LEAVE }));
    expect(await screen.findByText('Не вдалося вийти, спробуйте ще раз')).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('подвійний клік — один вихід, а кнопка показує роботу', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((done) => (release = done));
    server.use(http.get(DISCOVERY, async () => (await gate, answer())));
    const redirect = vi.spyOn(userManager, 'signoutRedirect').mockResolvedValue();
    await renderSignedIn();
    const button = screen.getByRole('button', { name: LEAVE });
    await userEvent.dblClick(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    release();
    await waitFor(() => expect(redirect).toHaveBeenCalledOnce());
    await waitFor(() => expect(button).not.toHaveAttribute('aria-busy', 'true'));
    expect(redirect).toHaveBeenCalledOnce();
  });

  it('«Повторити»: доки сервіс входу не відповів, видно «Виходимо…», а кнопка зайнята; новий збій знову пропонує повторити', async () => {
    server.use(http.get(DISCOVERY, () => HttpResponse.error()));
    const user = userEvent.setup();
    await renderSignedIn();
    const button = screen.getByRole('button', { name: LEAVE });
    await user.click(button);
    let fail: () => void = () => undefined;
    const gate = new Promise<void>((done) => (fail = done));
    server.use(http.get(DISCOVERY, async () => (await gate, HttpResponse.error())));
    (await screen.findByRole('button', { name: 'Повторити' })).focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByText('Виходимо…')).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-busy', 'true');
    fail();
    await waitFor(() => expect(screen.queryByText('Виходимо…')).toBeNull());
    expect(await screen.findByRole('button', { name: 'Повторити' })).toBeInTheDocument();
    expect(button).not.toHaveAttribute('aria-busy', 'true');
  });

  it('користувача забуто: його дані зникають з кешу запитів', async () => {
    await renderSignedIn();
    queryClient.setQueryData(['me', 'absences'], [{ id: 'a-1' }]);
    await act(() => userManager.removeUser());
    expect(screen.getByTestId('viewer')).toHaveTextContent('anonymous');
    expect(queryClient.getQueryData(['me', 'absences'])).toBeUndefined();
  });
});

function Absences() {
  return <AbsenceList today="2026-11-09" deletion={useDeferredDelete()} />;
}

describe('вихід, коли дія ще чекає вікна «Скасувати»', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
    server.use(http.get(DISCOVERY, answer));
  });
  afterEach(() => {
    vi.useRealTimers();
    // інакше sonner покаже їх і в наступному тесті
    act(() => void notify.dismiss());
  });

  /** Порядок: запити зі своїм токеном і перехід на сервіс входу. */
  function trackSteps() {
    const steps: string[] = [];
    const redirect = vi.spyOn(userManager, 'signoutRedirect').mockImplementation(() => {
      steps.push('вихід');
      return Promise.resolve();
    });
    return { steps, redirect, note: (request: Request) => steps.push(`${request.method} ${request.headers.get('Authorization')}`) };
  }

  it('відповідь на заміну йде з токеном до виходу, рівно раз', async () => {
    const { steps, note } = trackSteps();
    server.use(http.post(apiPath('/me/changes/:id/confirm'), ({ request }) => void note(request)));
    await renderSignedIn(<SubstitutionRequests teacherId={teacherNamed('Кренцін').id} />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Підтверджую' }))[0]!);
    expect(steps).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: LEAVE }));
    await waitFor(() => expect(steps).toContain('вихід'));
    expect(steps).toEqual(['POST Bearer x.e30.y', 'вихід']);
    expect(window.sessionStorage.getItem('rozklad.auth.unsavedChange')).toBeNull();
  });

  it('видалення відсутності йде з токеном до виходу, рівно раз', async () => {
    const { steps, note } = trackSteps();
    server.use(http.delete(apiPath('/me/absences/:id'), ({ request }) => void note(request)));
    await renderSignedIn(<Absences />);
    await userEvent.click(await screen.findByRole('button', { name: /^Видалити відсутність/ }));
    await userEvent.click(screen.getByRole('button', { name: LEAVE }));
    await waitFor(() => expect(steps).toContain('вихід'));
    expect(steps).toEqual(['DELETE Bearer x.e30.y', 'вихід']);
  });

  it('сервер не зберіг: людина лишається у вході, бачить, що саме, рядок повертається, а «Вийти» виходить', async () => {
    const { steps, redirect } = trackSteps();
    window.sessionStorage.setItem('rozklad.journal', '{}');
    server.use(http.delete(apiPath('/me/absences/:id'), () => problem({ status: 503, detail: 'Збій' })));
    await renderSignedIn(<Absences />);
    const row = await screen.findByRole('button', { name: /^Видалити відсутність/ });
    const range = (row.getAttribute('aria-label') ?? '').replace('Видалити відсутність ', '');
    await userEvent.click(row);
    await userEvent.click(screen.getByRole('button', { name: LEAVE }));

    const title = await screen.findByText('Ви ще не вийшли: останню дію не збережено');
    const toast = title.closest<HTMLElement>('[data-sonner-toast]')!;
    expect(within(toast).getByText(`Видалення відсутності ${range.replaceAll('\u00a0', ' ')}.`)).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
    expect(screen.getByTestId('viewer')).toHaveTextContent('authenticated u-1');
    expect(window.sessionStorage.getItem('rozklad.journal')).not.toBeNull();
    expect(screen.getByRole('button', { name: `Видалити відсутність ${range}` })).toBeInTheDocument();

    within(toast).getByRole('button', { name: 'Вийти' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(steps).toEqual(['вихід']));
  });

  it('сервер мовчить: після попередження «Вийти» виходить одразу, а не чекає того самого запиту знову', { timeout: 15_000 }, async () => {
    const { steps, redirect } = trackSteps();
    server.use(http.delete(apiPath('/me/absences/:id'), () => new Promise<Response>(() => {})));
    await renderSignedIn(<Absences />);
    await userEvent.click(await screen.findByRole('button', { name: /^Видалити відсутність/ }));
    await userEvent.click(screen.getByRole('button', { name: LEAVE }));
    const title = await screen.findByText('Ви ще не вийшли: останню дію не збережено', {}, { timeout: 7000 });
    expect(redirect).not.toHaveBeenCalled();
    within(title.closest<HTMLElement>('[data-sonner-toast]')!).getByRole('button', { name: 'Вийти' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(steps).toEqual(['вихід']));
  });
});
