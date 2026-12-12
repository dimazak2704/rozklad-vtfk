/**
 * Фото облікового запису й сесії входу (P-02, P-05) — сервіс входу `auth`, не gateway: шляхи
 * `<видавець>/api/account/{avatar,sessions,sign-ins}` і саме фото `<видавець>/avatars/{id}?v&sig`, тому обробники
 * ловлять будь-яке походження (`*`). Відмови — як в `auth`: `type` `urn:rozklad:auth:<code>`, той самий `code`
 * окремим полем і українське `detail`.
 *
 * Фото мока — абстрактний візерунок SVG (не людина). Без фото: `sessionStorage.setItem('rozklad.mockAvatar',
 * 'none')` і перезавантаження. Сесії — три вигадані пристрої (поточний, телефон, компʼютер в іншій мережі); мережі —
 * адреси з документаційних і приватних діапазонів.
 */
import { http, HttpResponse } from 'msw';
import type {
  AccountAvatarDto,
  AccountSessionDto,
  AccountSessionsDto,
  AvatarVisibilityRequest,
  RevokeOthersDto,
  SignInEventDto,
  SignInsDto,
} from '@/api/account-security';
import { nowMs } from '@/lib/clock';
import { readJson } from '../kit';
import { createMockStore } from '../store';

/** Ключ sessionStorage: `'none'` — в облікового запису Google немає фото. */
export const MOCK_AVATAR_STORAGE_KEY = 'rozklad.mockAvatar';
/** Ідентифікатор фіктивного облікового запису мока. */
export const MOCK_ACCOUNT_ID = '00000000-0000-4000-8000-00000000a001';
export const MOCK_ACCESS_TOKEN_TTL_SECONDS = 900;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function minutesAgo(minutes: number): string {
  return new Date(nowMs() - minutes * 60_000).toISOString();
}

interface AvatarState {
  hasPhoto: boolean;
  hidden: boolean;
  version: number;
  /** Версія фото: змінюється разом із видимістю, як підпис адреси в `auth`. */
  photoVersion: number;
}

const avatarStore = createMockStore<AvatarState>(() => ({
  hasPhoto: storage()?.getItem(MOCK_AVATAR_STORAGE_KEY) !== 'none',
  hidden: false,
  version: 3,
  photoVersion: 1,
}));

function session(
  id: string,
  current: boolean,
  browser: string,
  os: string,
  network: string,
  method: AccountSessionDto['method'],
  signedIn: number,
  lastActive: number,
): AccountSessionDto {
  return {
    id,
    current,
    method,
    browser,
    os,
    network,
    signedInAt: minutesAgo(signedIn),
    lastActiveAt: minutesAgo(lastActive),
    expiresAt: new Date(nowMs() + 30 * 24 * 60 * 60_000).toISOString(),
  };
}

const sessionStore = createMockStore<AccountSessionDto[]>(() => [
  session('00000000-0000-4000-8000-0000000c0001', true, 'Chrome', 'macOS', '127.0.0.0/24', 'PASSWORD', 50, 0),
  session('00000000-0000-4000-8000-0000000c0002', false, 'Safari', 'iOS', '10.20.31.0/24', 'GOOGLE', 26 * 60, 3 * 60),
  session('00000000-0000-4000-8000-0000000c0003', false, 'Firefox', 'Windows', '198.51.100.0/24', 'PASSWORD', 4 * 24 * 60, 2 * 24 * 60),
]);

const signInStore = createMockStore<SignInEventDto[]>(() => [
  { at: minutesAgo(50), method: 'PASSWORD', outcome: 'SUCCESS', network: '127.0.0.0/24' },
  { at: minutesAgo(52), method: 'PASSWORD', outcome: 'BAD_CREDENTIALS', network: '127.0.0.0/24' },
  { at: minutesAgo(26 * 60), method: 'GOOGLE', outcome: 'SUCCESS', network: '10.20.31.0/24' },
  { at: minutesAgo(4 * 24 * 60), method: 'PASSWORD', outcome: 'SUCCESS', network: '198.51.100.0/24' },
]);

function authProblem(status: number, code: string, detail: string): Response {
  return HttpResponse.json(
    { type: `urn:rozklad:auth:${code}`, title: detail, status, detail, code },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

function avatarDto(request: Request): AccountAvatarDto {
  const state = avatarStore.get();
  const origin = new URL(request.url).origin;
  const url = state.hasPhoto && !state.hidden ? `${origin}/auth/avatars/${MOCK_ACCOUNT_ID}?v=${state.photoVersion}&sig=mock` : null;
  return { hasPhoto: state.hasPhoto, hidden: state.hidden, url, version: state.version, updatedAt: null };
}

/** Абстрактне «фото» 256×256: кола й смуги у спокійних тонах, без облич і без тексту. */
const MOCK_PHOTO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
<rect width="256" height="256" fill="#5b8fb0"/>
<circle cx="70" cy="70" r="110" fill="#7fb0c9"/>
<circle cx="200" cy="210" r="90" fill="#3f6f8f"/>
<path d="M0 170 Q128 120 256 170 V256 H0Z" fill="#d9c6a3" opacity="0.85"/>
<circle cx="180" cy="80" r="26" fill="#f1e3c4"/>
</svg>`;

const BASE = '*/auth/api/account';

export const handlers = [
  http.get(`${BASE}/avatar`, ({ request }) => HttpResponse.json<AccountAvatarDto>(avatarDto(request))),

  http.put(`${BASE}/avatar/visibility`, async ({ request }) => {
    const body = await readJson<Partial<AvatarVisibilityRequest>>(request);
    if (typeof body.hidden !== 'boolean' || typeof body.version !== 'number') {
      return typeof body.hidden !== 'boolean'
        ? authProblem(400, 'hidden-required', 'Не вказано, показувати фото чи приховати.')
        : authProblem(400, 'version-required', 'Не вказано версію. Оновіть сторінку й спробуйте ще раз.');
    }
    const state = avatarStore.get();
    if (body.version !== state.version) {
      return authProblem(409, 'avatar-version-conflict', 'Обліковий запис щойно змінився в іншій вкладці. Ми оновили дані — спробуйте ще раз.');
    }
    avatarStore.set({ ...state, hidden: body.hidden, version: state.version + 1, photoVersion: state.photoVersion + 1 });
    return HttpResponse.json<AccountAvatarDto>(avatarDto(request));
  }),

  http.delete(`${BASE}/avatar`, () => {
    avatarStore.update((state) => ({ ...state, hasPhoto: false, version: state.version + 1, photoVersion: state.photoVersion + 1 }));
    return new HttpResponse(null, { status: 204 });
  }),

  http.get('*/auth/avatars/:accountId', ({ params, request }) => {
    const state = avatarStore.get();
    const version = Number(new URL(request.url).searchParams.get('v'));
    // як у `auth`: чужий id, застаріла версія чи сховане фото — 404 без подробиць
    if (params.accountId !== MOCK_ACCOUNT_ID || !state.hasPhoto || state.hidden || version !== state.photoVersion) {
      return new HttpResponse(null, { status: 404 });
    }
    return new HttpResponse(MOCK_PHOTO_SVG, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=86400' } });
  }),

  http.get(`${BASE}/sessions`, () =>
    HttpResponse.json<AccountSessionsDto>({ sessions: sessionStore.get(), accessTokenTtlSeconds: MOCK_ACCESS_TOKEN_TTL_SECONDS }),
  ),

  http.delete(`${BASE}/sessions/:id`, ({ params }) => {
    const sessions = sessionStore.get();
    const target = sessions.find((session) => session.id === params.id);
    if (!target) return authProblem(404, 'session-not-found', 'Сеанс не знайдено: можливо, він уже завершився.');
    if (target.current) return authProblem(409, 'session-current', 'Це ваш поточний сеанс. Щоб завершити його, натисніть «Вийти».');
    sessionStore.set(sessions.filter((session) => session.id !== params.id));
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(`${BASE}/sessions/revoke-others`, () => {
    const sessions = sessionStore.get();
    const kept = sessions.filter((session) => session.current);
    sessionStore.set(kept);
    return HttpResponse.json<RevokeOthersDto>({ revoked: sessions.length - kept.length, accessTokenTtlSeconds: MOCK_ACCESS_TOKEN_TTL_SECONDS });
  }),

  http.get(`${BASE}/sign-ins`, () => HttpResponse.json<SignInsDto>({ items: signInStore.get() })),
];
