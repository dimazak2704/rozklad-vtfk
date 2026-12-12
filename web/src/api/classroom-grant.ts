/**
 * Власний дозвіл викладача на Google Classroom (I-01, ROADMAP 3-8c). Як фото й сесії (`api/account-security.ts`),
 * це сервіс входу `auth`, а не gateway: `<видавець>/api/account/google-classroom` з access token SPA. Cookie сесії
 * входу (`credentials: 'include'`) обовʼязкове: згода в Google завершується лише в тому браузері, який її почав.
 *
 * Контракт (лейн 3-8c):
 * - `GET /api/account/google-classroom` → `ClassroomGrantDto`; студент — 403 `classroom-staff-only`;
 * - `POST /api/account/google-classroom/start {returnTo}` → `{authorizationUrl}`: браузер іде туди, Google питає
 *   згоду й повертає на `returnTo` з `?classroom=<результат>` (`ClassroomGrantOutcome`);
 * - `DELETE /api/account/google-classroom` → `{revokedAtGoogle}`: дозвіл видалено; `false` — Google не відповів,
 *   тоді доступ варто відкликати вручну на myaccount.google.com/permissions.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getAccessToken } from '@/auth/session';
import { accountUrl, pageNavigation } from './account';
import { MOCK_API } from './client';
import { ApiError, errorFromResponse } from './errors';

/** `UNAVAILABLE` — на сервері не налаштовано Google чи ключ шифрування; `RECONNECT` — Google відкликав доступ. */
export type ClassroomGrantState = 'CONNECTED' | 'NOT_CONNECTED' | 'RECONNECT' | 'UNAVAILABLE';

export interface ClassroomGrantDto {
  state: ClassroomGrantState;
  /** Обліковий запис Google, що дав дозвіл; `null`, поки не підключено. */
  googleEmail: string | null;
  connectedAt: string | null;
  /** Видані Google області (повні адреси scope). */
  scopes: string[];
  /** Відповідає mock Google стенда, а не справжній Google. */
  demo: boolean;
}

export interface ClassroomGrantStartDto {
  authorizationUrl: string;
}

export interface ClassroomGrantDisconnectDto {
  revokedAtGoogle: boolean;
}

/** Чим завершилася згода в Google: значення `?classroom=` після повернення. */
export type ClassroomGrantOutcome = 'connected' | 'denied' | 'consumer' | 'domain' | 'scopes' | 'expired' | 'unavailable' | 'failed';

export const CLASSROOM_OUTCOME_PARAM = 'classroom';

const OUTCOMES: readonly ClassroomGrantOutcome[] = ['connected', 'denied', 'consumer', 'domain', 'scopes', 'expired', 'unavailable', 'failed'];

/** Результат згоди з адреси сторінки, якщо сервіс входу щойно повернув сюди людину. */
export function readClassroomOutcome(search: string): ClassroomGrantOutcome | null {
  const value = new URLSearchParams(search).get(CLASSROOM_OUTCOME_PARAM);
  return value && (OUTCOMES as readonly string[]).includes(value) ? (value as ClassroomGrantOutcome) : null;
}

/** Та сама адреса без `?classroom=` (щоб оновлення сторінки не показувало результат удруге). */
export function withoutClassroomOutcome(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(CLASSROOM_OUTCOME_PARAM);
  return url.toString();
}

/** Поточна сторінка без старого результату — куди повернутися після Google. */
export function classroomReturnUrl(href: string = window.location.href): string {
  const url = new URL(withoutClassroomOutcome(href));
  url.hash = '';
  return url.toString();
}

export const classroomGrantKeys = {
  grant: () => ['auth-account', 'google-classroom'] as const,
};

type Method = 'GET' | 'POST' | 'DELETE';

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
  return (await response.json()) as T;
}

/** 4xx, крім 408/429, не повторюємо: сервіс уже відповів (старий сервіс без 3-8c дасть 404). */
function retryTransient(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) return false;
  return failureCount < 2;
}

export function useClassroomGrant(enabled = true) {
  return useQuery({
    queryKey: classroomGrantKeys.grant(),
    queryFn: ({ signal }) => authRequest<ClassroomGrantDto>('/google-classroom', { method: 'GET', signal }),
    enabled,
    staleTime: 60_000,
    retry: retryTransient,
  });
}

/** Починає згоду в Google і веде туди браузер; назад людина повернеться на `returnTo` з результатом. */
export function useStartClassroomGrant() {
  return useMutation({
    mutationFn: (returnTo: string) =>
      authRequest<ClassroomGrantStartDto>('/google-classroom/start', { method: 'POST', body: { returnTo } }),
    onSuccess: (started) => pageNavigation.assign(started.authorizationUrl),
  });
}

export function useDisconnectClassroomGrant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => authRequest<ClassroomGrantDisconnectDto>('/google-classroom', { method: 'DELETE' }),
    onSettled: () => client.invalidateQueries({ queryKey: classroomGrantKeys.grant() }),
  });
}
