import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { User } from 'oidc-client-ts';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubstitutionRequests } from '@/components/teacher/SubstitutionRequests';
import { teacherNamed } from '@/mocks/fixtures';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { AuthHost } from './AuthHost';
import { announceSignOut, noteLeaving } from './otherTabs';
import { OIDC_USER_KEY } from './session';
import { useCurrentUser } from './useCurrentUser';
import { useSignOut } from './useSignOut';
import { userManager } from './userManager';

const LEAVING = 'rozklad.auth.leaving';

/** Канал між вкладками: повідомлення чують усі, крім того, хто його надіслав. */
class FakeChannel {
  static open: FakeChannel[] = [];
  static sent: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
    FakeChannel.open.push(this);
  }
  postMessage(data: unknown) {
    if (this.name === 'rozklad.session') FakeChannel.sent.push(data);
    for (const other of [...FakeChannel.open]) if (other !== this && other.name === this.name) other.onmessage?.({ data });
  }
  close() {
    FakeChannel.open = FakeChannel.open.filter((channel) => channel !== this);
  }
}

function Viewer() {
  const { status, user } = useCurrentUser();
  const { leave } = useSignOut();
  return (
    <>
      <output data-testid="viewer">{`${status} ${user?.id ?? ''}`.trim()}</output>
      <button type="button" onClick={() => void leave()}>
        Вийти
      </button>
    </>
  );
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
    </AuthHost>,
  );
  await waitFor(() => expect(screen.getByTestId('viewer')).toHaveTextContent('authenticated u-1'));
}

/** Інша вкладка браузера зі своїм sessionStorage: людина вийшла, і вкладка повернулася з сервісу входу. */
function otherTabSignsOut(sub: string) {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  } as unknown as Storage;
  noteLeaving(sub, storage);
  act(() => announceSignOut(storage));
}

beforeEach(() => {
  FakeChannel.open = [];
  FakeChannel.sent = [];
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  server.use(
    http.get('*/auth/.well-known/openid-configuration', () =>
      HttpResponse.json({ issuer: 'http://localhost/auth', end_session_endpoint: 'http://localhost/auth/connect/logout' }),
    ),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(() => userManager.removeUser());
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe('вихід діє на всі вкладки', () => {
  it('у сусідній вкладці та сама людина стає гостем, її записи прибрано, і вкладка нікому нічого не повторює', async () => {
    await renderSignedIn();
    window.sessionStorage.setItem('rozklad.journal', '{}');
    otherTabSignsOut('u-1');
    await waitFor(() => expect(screen.getByTestId('viewer')).toHaveTextContent('anonymous'));
    expect(window.sessionStorage.getItem(OIDC_USER_KEY)).toBeNull();
    expect(window.sessionStorage.getItem('rozklad.journal')).toBeNull();
    expect(FakeChannel.sent).toEqual([{ signedOut: 'u-1' }]);
  });

  it('вкладку з іншим обліковим записом вихід не зачіпає', async () => {
    await renderSignedIn();
    window.sessionStorage.setItem('rozklad.journal', '{}');
    otherTabSignsOut('u-2');
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(screen.getByTestId('viewer')).toHaveTextContent('authenticated u-1');
    expect(window.sessionStorage.getItem('rozklad.journal')).not.toBeNull();
  });

  it('відповідь, що чекала «Скасувати», іде з токеном, перш ніж вкладка забуде людину', async () => {
    const tokens: Array<string | null> = [];
    server.use(http.post(apiPath('/me/changes/:id/confirm'), ({ request }) => void tokens.push(request.headers.get('Authorization'))));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
    try {
      await renderSignedIn(<SubstitutionRequests teacherId={teacherNamed('Кренцін').id} />);
      await userEvent.click((await screen.findAllByRole('button', { name: 'Підтверджую' }))[0]!);
      expect(tokens).toEqual([]);
      otherTabSignsOut('u-1');
      await waitFor(() => expect(screen.getByTestId('viewer')).toHaveTextContent('anonymous'));
      expect(tokens).toEqual(['Bearer x.e30.y']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('свій вихід: інші дізнаються, коли вкладка повернулася з сервісу входу, і лише раз', async () => {
    // справжній перехід не завершується: сторінку замінює сервіс входу
    let replaced: () => void = () => undefined;
    const redirect = vi.spyOn(userManager, 'signoutRedirect').mockReturnValue(new Promise((done) => (replaced = done)));
    await renderSignedIn();
    await userEvent.click(screen.getByRole('button', { name: 'Вийти' }));
    await waitFor(() => expect(redirect).toHaveBeenCalledOnce());
    // сесія входу ще жива: сусідня вкладка, що пішла б на вхід, тихо ввійшла б знову
    expect(FakeChannel.sent).toEqual([]);
    expect(window.sessionStorage.getItem(LEAVING)).toBe('u-1');

    for (let open = 0; open < 2; open += 1) {
      renderWithProviders(<AuthHost active={false} onSigninCallback={() => undefined}>{null}</AuthHost>);
    }
    expect(FakeChannel.sent).toEqual([{ signedOut: 'u-1' }]);
    expect(window.sessionStorage.getItem(LEAVING)).toBeNull();
    act(() => replaced());
  });

  it('вихід не відбувся — інші вкладки нічого не почують', async () => {
    vi.spyOn(userManager, 'signoutRedirect').mockRejectedValue(new Error('збій'));
    await renderSignedIn();
    await userEvent.click(screen.getByRole('button', { name: 'Вийти' }));
    await waitFor(() => expect(userManager.signoutRedirect).toHaveBeenCalled());
    await waitFor(() => expect(window.sessionStorage.getItem(LEAVING)).toBeNull());
    renderWithProviders(<AuthHost active={false} onSigninCallback={() => undefined}>{null}</AuthHost>);
    expect(FakeChannel.sent).toEqual([]);
  });

  it('браузер без BroadcastChannel: вхід і вихід працюють, як раніше', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const redirect = vi.spyOn(userManager, 'signoutRedirect').mockResolvedValue();
    await renderSignedIn();
    await userEvent.click(screen.getByRole('button', { name: 'Вийти' }));
    await waitFor(() => expect(redirect).toHaveBeenCalledOnce());
    otherTabSignsOut('u-1');
    expect(screen.getByTestId('viewer')).toHaveTextContent('authenticated u-1');
  });
});
