import { UserManager, User, WebStorageStateStore } from 'oidc-client-ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openSwitchedAccount, takeAccountSwitch } from './accountSwitch';
import { forgetRejectedUser, getAccessToken, renewSession, forgetEndedSession } from './userManager';

/**
 * Справжній UserManager бібліотеки; замінено лише мережу: `answers` — чия сесія входу в браузері на кожне тихе
 * оновлення (`null` — сесії немає, помилка — збій мережі).
 */
function token(sub: string, roles: string[]): string {
  const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${encode({ alg: 'RS256' })}.${encode({ sub, roles })}.signature`;
}

function response(sub: string, roles: string[]) {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: token(sub, roles),
    token_type: 'Bearer',
    expires_at: now + 600,
    profile: { sub, iss: 'http://localhost/auth', aud: 'rozklad-web', iat: now, exp: now + 600 },
  };
}

interface Internals {
  _iframeNavigator: { prepare: () => Promise<object> };
  _signinStart: () => Promise<{ url: string }>;
  _client: { processSigninResponse: () => Promise<object> };
}

function managerFor(answers: Array<ReturnType<typeof response> | Error>) {
  const manager = new UserManager({
    authority: 'http://localhost/auth',
    client_id: 'rozklad-web',
    redirect_uri: 'http://localhost/login/callback',
    silent_redirect_uri: 'http://localhost/login/silent.html',
    automaticSilentRenew: false,
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
  });
  const internals = manager as unknown as Internals;
  vi.spyOn(internals._iframeNavigator, 'prepare').mockResolvedValue({});
  vi.spyOn(internals, '_signinStart').mockResolvedValue({ url: 'http://localhost/login/silent.html?code=1' });
  vi.spyOn(internals._client, 'processSigninResponse').mockImplementation(() => {
    const answer = answers.shift() ?? new Error('зайве оновлення');
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  return manager;
}

const TEACHER = () => response('teacher-a', ['TEACHER']);
const OFFICE = () => response('office-b', ['DISPATCHER']);
let managers: UserManager[] = [];

async function signedInAs(first: ReturnType<typeof response>, answers: Array<ReturnType<typeof response> | Error>) {
  const manager = managerFor(answers);
  managers.push(manager);
  await manager.storeUser(new User(first));
  return manager;
}

beforeEach(() => {
  managers = [];
});

afterEach(async () => {
  for (const manager of managers) await manager.removeUser();
  vi.restoreAllMocks();
});

describe('тихе оновлення й обліковий запис сесії входу', () => {
  it('той самий обліковий запис: лише нові токени, сторінка лишається', async () => {
    const m = await signedInAs(TEACHER(), [TEACHER()]);
    const removed = vi.spyOn(m, 'removeUser');
    await renewSession(m);
    expect(removed).not.toHaveBeenCalled();
    expect((await m.getUser())?.profile.sub).toBe('teacher-a');
  });

  it('інший обліковий запис: спершу забуто попередню людину, далі вкладка переходить на нову', async () => {
    // бібліотека відхиляє чужий sub як login_required; друге питання — вже без попереднього користувача
    const m = await signedInAs(TEACHER(), [OFFICE(), OFFICE()]);
    const steps: string[] = [];
    m.events.addUserUnloaded(() => void steps.push('забуто'));
    m.events.addUserLoaded((user) => void steps.push(user.profile.sub));
    const open = vi.fn<(user: User, from: string) => void>();
    const refused = await m.signinSilent().catch((error: unknown) => error);

    await forgetEndedSession(refused, m, open);

    expect(steps).toEqual(['забуто', 'office-b']);
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0]?.[0].profile.sub).toBe('office-b');
    // запити старої сторінки не йдуть від імені нової людини, а запізнілий 401 її не забуває
    const late = await Promise.race([getAccessToken(m), new Promise((done) => setTimeout(() => done('без відповіді'), 20))]);
    expect(late).toBe('без відповіді');
    await forgetRejectedUser(m);
    expect((await m.getUser())?.profile.sub).toBe('office-b');
  });

  it('сторінка перейшла на вхід, доки питали вдруге: відкриваємо ту, з якої пішли', async () => {
    window.history.replaceState(null, '', '/me/absences?tab=all');
    const m = await signedInAs(TEACHER(), [OFFICE(), OFFICE()]);
    m.events.addUserUnloaded(() => window.history.replaceState(null, '', '/login?returnTo=%2Fme%2Fabsences'));
    const open = vi.fn<(user: User, from: string) => void>();
    const refused = await m.signinSilent().catch((error: unknown) => error);
    await forgetEndedSession(refused, m, open);
    window.history.replaceState(null, '', '/');
    expect(open.mock.calls[0]?.[1]).toBe('/me/absences?tab=all');
  });

  it('два збої поспіль (фонове оновлення й запит) дають один перехід', async () => {
    const m = await signedInAs(TEACHER(), [OFFICE(), OFFICE()]);
    const open = vi.fn();
    const refused = await m.signinSilent().catch((error: unknown) => error);
    await Promise.all([forgetEndedSession(refused, m, open), forgetEndedSession(refused, m, open)]);
    expect(open).toHaveBeenCalledOnce();
  });

  it('збій мережі: людина лишається у вході', async () => {
    const m = await signedInAs(TEACHER(), [new TypeError('Failed to fetch')]);
    await renewSession(m);
    expect((await m.getUser())?.profile.sub).toBe('teacher-a');
  });

  it('мережа зникла після відмови: гість, а не дані попередньої людини', async () => {
    const m = await signedInAs(TEACHER(), [OFFICE(), new TypeError('Failed to fetch')]);
    await renewSession(m);
    await expect(m.getUser()).resolves.toBeNull();
  });
});

describe('openSwitchedAccount', () => {
  it.each([
    ['/admin/orders?date=2026-11-10', ['TEACHER'], '/me'],
    ['/me/absences', ['DISPATCHER'], '/me/absences'],
    ['/g/4ki1?view=week', ['TEACHER'], '/g/4ki1?view=week'],
    ['/login?returnTo=%2Fadmin', ['ADMIN'], '/admin'],
  ])('зі сторінки %s з ролями %j відкриває %s', (from, roles, to) => {
    window.sessionStorage.setItem('rozklad.journal', '{}');
    const open = vi.fn();
    openSwitchedAccount(new User(response('b', roles)), from, open);
    expect(open).toHaveBeenCalledWith(to);
    expect(window.sessionStorage.getItem('rozklad.journal')).toBeNull();
    expect(takeAccountSwitch()).toBe(true);
    expect(takeAccountSwitch()).toBe(false);
  });
});
