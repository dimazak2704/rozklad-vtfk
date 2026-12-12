/**
 * Фото облікового запису й сесії входу (P-02, P-05; ROADMAP 2-6a/2-6b). Як і власний пароль (`api/account.ts`),
 * це сервіс входу `auth`, а не gateway: `<видавець>/api/account/…` з access token SPA. Cookie сесії входу
 * (`credentials: 'include'`) каже сервісу, яка сесія — «цей пристрій».
 *
 * Контракт (лейн 2-6a):
 * - `GET /api/account/avatar` → `AccountAvatarDto`;
 * - `PUT /api/account/avatar/visibility {hidden, version}` → `AccountAvatarDto`; застаріла `version` → 409;
 * - `DELETE /api/account/avatar` → 204 (збережене фото видалено; Google дасть його знову при наступному вході);
 * - `GET /api/account/sessions` → `AccountSessionsDto`;
 * - `DELETE /api/account/sessions/{id}` → 204; чужа чи вже завершена — 404 `session-not-found`, сесія цього
 *   браузера — 409 `session-current` (її завершує «Вийти»);
 * - `POST /api/account/sessions/revoke-others` → `RevokeOthersDto`; сесія цього браузера лишається;
 * - `GET /api/account/sign-ins` → `SignInsDto` (нові спершу, за 30 днів; сирого `User-Agent` сервіс не зберігає).
 *
 * Саме фото — `GET /auth/avatars/{accountId}?v&sig` (permitAll, підпис HMAC, ROADMAP §5.5): звичайний `<img src>`,
 * без токена й без Blob.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getAccessToken } from '@/auth/session';
import { accountUrl } from './account';
import { MOCK_API } from './client';
import { ApiError, errorFromResponse } from './errors';

export interface AccountAvatarDto {
  /** Чи збережене фото з Google (без фото Google за замовчуванням — `false`). */
  hasPhoto: boolean;
  /** Людина сховала фото: інші бачать ініціали. */
  hidden: boolean;
  /** Підписана адреса фото; `null`, коли фото немає або воно сховане. */
  url: string | null;
  /** Версія фото для `PUT …/visibility` (оптимістичне блокування; 0, поки нічого не збережено). */
  version: number;
  /** Остання зміна фото чи видимості; `null`, якщо не було. */
  updatedAt?: string | null;
}

export interface AvatarVisibilityRequest {
  hidden: boolean;
  version: number;
}

export type SignInMethod = 'PASSWORD' | 'GOOGLE';

export interface AccountSessionDto {
  id: string;
  /** Сесія цього браузера (за cookie сесії входу). */
  current: boolean;
  /** Як увійшли; `null` — сесія, старша за цю можливість. */
  method: SignInMethod | null;
  /** Грубо з `User-Agent`: «Chrome», «Safari»…; `null`, якщо невідомо. */
  browser: string | null;
  /** «Android», «iOS», «iPadOS», «Windows», «macOS»…; `null`, якщо невідомо. */
  os: string | null;
  /** Мережа входу («198.51.100.0/24»); `null`, якщо невідома. */
  network: string | null;
  signedInAt: string;
  /** Останній запит до сервісу входу (тихе оновлення токена SPA теж). */
  lastActiveAt: string;
  /** Коли сесія завершиться без активності або щонайпізніше. */
  expiresAt?: string | null;
}

export interface AccountSessionsDto {
  sessions: AccountSessionDto[];
  /** Скільки ще діє вже виданий access token після завершення сесії (секунди). */
  accessTokenTtlSeconds: number;
}

export interface SignInEventDto {
  at: string;
  /** `PASSWORD` або `GOOGLE`. */
  method: string;
  /** `SUCCESS` або причина відмови (`BAD_CREDENTIALS`, `LOCKED`, `THROTTLED`, …). */
  outcome: string;
  /** Мережа спроби («198.51.100.0/24»); `null`, якщо невідома. */
  network: string | null;
}

export interface SignInsDto {
  items: SignInEventDto[];
}

export interface RevokeOthersDto {
  revoked: number;
  accessTokenTtlSeconds: number;
}

/** Ключі TanStack Query (інший сервіс, тож не перетинаються з `qk`). */
export const accountSecurityKeys = {
  avatar: () => ['auth-account', 'avatar'] as const,
  sessions: () => ['auth-account', 'sessions'] as const,
  signIns: () => ['auth-account', 'sign-ins'] as const,
};

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function authRequest<T>(path: string, init: { method: Method; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const token = await getAccessToken();
  // мок-API (dev без сервісу входу) токена не має і не перевіряє його
  if (!token && !MOCK_API) throw new ApiError({ status: 401, title: 'Сесія входу завершилася' });
  const headers = new Headers({ Accept: 'application/json, application/problem+json' });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(accountUrl(path), {
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'include',
      signal: init.signal,
    });
  } catch (cause) {
    if (init.signal?.aborted) throw new ApiError({ status: 0, kind: 'aborted', cause });
    throw new ApiError({ status: 0, kind: 'network', cause });
  }
  if (!response.ok) throw await errorFromResponse(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** 4xx, крім 408/429, не повторюємо: сервіс уже відповів, а старий сервіс без 2-6a дасть 404. */
function retryTransient(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) return false;
  return failureCount < 2;
}

/** Власне фото: стан перемикача й адреса для `Avatar src`. */
export function useAccountAvatar(enabled = true) {
  return useQuery({
    queryKey: accountSecurityKeys.avatar(),
    queryFn: ({ signal }) => authRequest<AccountAvatarDto>('/avatar', { method: 'GET', signal }),
    enabled,
    staleTime: 5 * 60_000,
    retry: retryTransient,
  });
}

/**
 * Адреса власного фото для аватара (шапка профілю, меню облікового запису). Будь-яка помилка — `null`,
 * тобто ініціали: фото — прикраса, без нього нічого не ламається.
 */
export function useOwnAvatarUrl(enabled = true): string | null {
  const avatar = useAccountAvatar(enabled);
  return avatar.data?.url ?? null;
}

export function useSetAvatarVisibility() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: AvatarVisibilityRequest) => authRequest<AccountAvatarDto>('/avatar/visibility', { method: 'PUT', body: request }),
    onSuccess: (avatar) => client.setQueryData(accountSecurityKeys.avatar(), avatar),
    // 409: хтось змінив обліковий запис (інша вкладка) — беремо свіжу версію
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: accountSecurityKeys.avatar() });
    },
  });
}

export function useDeleteAvatar() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => authRequest<void>('/avatar', { method: 'DELETE' }),
    onSettled: () => client.invalidateQueries({ queryKey: accountSecurityKeys.avatar() }),
  });
}

export function useAccountSessions(enabled = true) {
  return useQuery({
    queryKey: accountSecurityKeys.sessions(),
    queryFn: ({ signal }) => authRequest<AccountSessionsDto>('/sessions', { method: 'GET', signal }),
    enabled,
    staleTime: 30_000,
    retry: retryTransient,
  });
}

/** Завершити одну сесію іншого пристрою. Уже завершена (404) — теж «немає», список просто оновлюється. */
export function useRevokeSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authRequest<void>(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: (_result, id) =>
      client.setQueryData<AccountSessionsDto>(accountSecurityKeys.sessions(), (data) =>
        data ? { ...data, sessions: data.sessions.filter((session) => session.id !== id) } : data,
      ),
    onSettled: () => client.invalidateQueries({ queryKey: accountSecurityKeys.sessions() }),
  });
}

export function useRevokeOtherSessions() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => authRequest<RevokeOthersDto>('/sessions/revoke-others', { method: 'POST' }),
    onSuccess: () =>
      client.setQueryData<AccountSessionsDto>(accountSecurityKeys.sessions(), (data) =>
        data ? { ...data, sessions: data.sessions.filter((session) => session.current) } : data,
      ),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: accountSecurityKeys.sessions() });
      void client.invalidateQueries({ queryKey: accountSecurityKeys.signIns() });
    },
  });
}

export function useSignInHistory(enabled = true) {
  return useQuery({
    queryKey: accountSecurityKeys.signIns(),
    queryFn: ({ signal }) => authRequest<SignInsDto>('/sign-ins', { method: 'GET', signal }),
    enabled,
    staleTime: 60_000,
    retry: retryTransient,
  });
}
