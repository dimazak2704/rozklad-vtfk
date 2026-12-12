/**
 * Фото облікового запису й сесії входу (P-02, P-05) — сервіс входу `auth`, не gateway: шляхи
 * `<видавець>/api/account/{avatar,sessions,sign-ins}` і саме фото `<видавець>/avatars/{id}?v&sig`, тому обробники
 * ловлять будь-яке походження (`*`). Відмови — як в `auth`: `type` `urn:rozklad:auth:<code>`, той самий `code`
 * окремим полем і українське `detail`.
 *
 * Фото мока — абстрактний візерунок SVG (не людина). Без фото: `sessionStorage.setItem('rozklad.mockAvatar',
 * 'none')` і перезавантаження. Сесії — три вигадані пристрої (поточний, телефон, компʼютер в іншій мережі).
 */
import { http, HttpResponse } from 'msw';
import type {
  AccountAvatarDto,
  AccountSessionDto,
  AccountSessionsDto,
  AvatarVisibilityRequest,
  SignInEventDto,
} from '@/api/account-security';
import { nowMs } from '@/lib/clock';
import { readJson } from '../kit';
import { createMockStore } from '../store';

/** Ключ sessionStorage: `'none'` — в облікового запису Google немає фото. */
export const MOCK_AVATAR_STORAGE_KEY = 'rozklad.mockAvatar';
/** Ідентифікатор фіктивного облікового запису мока. */
export const MOCK_ACCOUNT_ID = '00000000-0000-4000-8000-00000000a001';
export const MOCK_ACCESS_TOKEN_TTL_SECONDS = 900;

const UA = {
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
} as const;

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

const sessionStore = createMockStore<AccountSessionDto[]>(() => [
  { id: 'sess-current', current: true, userAgent: UA.mac, ipHint: '127.0.0.x', method: 'PASSWORD', signedInAt: minutesAgo(50), lastActiveAt: minutesAgo(0) },
  { id: 'sess-phone', current: false, userAgent: UA.iphone, ipHint: '10.20.31.x', method: 'GOOGLE', signedInAt: minutesAgo(26 * 60), lastActiveAt: minutesAgo(3 * 60) },
  { id: 'sess-home', current: false, userAgent: UA.windows, ipHint: '193.110.12.x', method: 'PASSWORD', signedInAt: minutesAgo(4 * 24 * 60), lastActiveAt: minutesAgo(2 * 24 * 60) },
]);

const signInStore = createMockStore<SignInEventDto[]>(() => [
  { at: minutesAgo(50), method: 'PASSWORD', outcome: 'SUCCESS', userAgent: UA.mac, ipHint: '127.0.0.x' },
  { at: minutesAgo(52), method: 'PASSWORD', outcome: 'FAILURE', userAgent: UA.mac, ipHint: '127.0.0.x' },
  { at: minutesAgo(26 * 60), method: 'GOOGLE', outcome: 'SUCCESS', userAgent: UA.iphone, ipHint: '10.20.31.x' },
  { at: minutesAgo(4 * 24 * 60), method: 'PASSWORD', outcome: 'SUCCESS', userAgent: UA.windows, ipHint: '193.110.12.x' },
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
  return { hasPhoto: state.hasPhoto, hidden: state.hidden, url, version: state.version };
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
      return authProblem(400, 'validation', 'Вкажіть, чи показувати фото, і версію облікового запису.');
    }
    const state = avatarStore.get();
    if (body.version !== state.version) {
      return authProblem(409, 'stale-version', 'Обліковий запис щойно змінився в іншій вкладці. Ми оновили дані — спробуйте ще раз.');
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
    if (!target) return authProblem(404, 'session-not-found', 'Цієї сесії вже немає.');
    if (target.current) return authProblem(409, 'current-session', 'Щоб завершити сесію цього пристрою, натисніть «Вийти».');
    sessionStore.set(sessions.filter((session) => session.id !== params.id));
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(`${BASE}/sessions/revoke-others`, () => {
    const sessions = sessionStore.get();
    const kept = sessions.filter((session) => session.current);
    sessionStore.set(kept);
    return HttpResponse.json({ revoked: sessions.length - kept.length });
  }),

  http.get(`${BASE}/sign-ins`, () => HttpResponse.json<SignInEventDto[]>(signInStore.get())),
];
