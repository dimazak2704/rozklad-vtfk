/**
 * Коди доступу студентів (ROADMAP 1-3b, DEC-21/DEC-34). Адміністратор видає одноразовий код у core
 * (`/api/admin/students/{id}/claim-code`), а студент вводить його на `/claim`: сервіс входу (`<видавець>/claim/start`)
 * запамʼятовує код у сесії входу цього браузера, і наступний вхід через Google створює кабінет студента.
 *
 * Сам код повертається лише один раз, у відповіді на видачу: core і сервіс входу зберігають тільки його хеш.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { oidcConfig } from '@/auth/config';
import { api } from './client';
import { ApiError, errorFromResponse } from './errors';
import type { Uuid } from './types';

/** `USED` — студент уже увійшов з цим кодом; `REVOKED` — відкликано або замінено новим. */
export type ClaimState = 'OPEN' | 'USED' | 'EXPIRED' | 'REVOKED';

export interface ClaimViewDto {
  claimId: Uuid;
  studentId: Uuid;
  state: ClaimState;
  expiresAt: string;
  createdAt: string;
  createdBy: string | null;
  version: number;
  /** false — сервіс входу не відповів, тож «використано» перевірити не вдалося (стан — за даними core). */
  usageChecked: boolean;
}

export interface ClaimStatusDto {
  studentId: Uuid;
  lastName: string;
  firstName: string;
  middleName: string | null;
  /** Група сьогодні; null — студент зараз не навчається. */
  groupCode: string | null;
  /** Останній виданий код; null — кодів ще не було. */
  claim: ClaimViewDto | null;
}

export interface IssuedClaimDto {
  claimId: Uuid;
  studentId: Uuid;
  /** 10 символів без дефіса — для QR-посилання. */
  code: string;
  /** `XXXXX-XXXXX` — для листка. */
  formattedCode: string;
  studentName: string;
  groupCode: string;
  expiresAt: string;
  version: number;
}

/** Відповідь сервісу входу на правильний код: кого він відкриває (лише «Прізвище І.» і група). */
export interface ClaimStartDto {
  studentHint: string;
  groupCode: string | null;
  expiresAt: string;
}

export const claimsKeys = {
  status: (studentId: Uuid) => ['claims', 'status', studentId] as const,
};

const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{10}$/;

/**
 * Код у вигляді, який приймає сервер: великі літери, без дефісів і пробілів, O → 0, I/L → 1 (Crockford base32).
 * Не схоже на код — null.
 */
export function normaliseClaimCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = raw
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return CODE_PATTERN.test(code) ? code : null;
}

/** Що людина бачить у полі під час набору: великі літери, дефіс після п'ятого символу, лише символи коду. */
export function displayClaimCode(raw: string): string {
  const chars = raw
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 10);
  return chars.length > 5 ? `${chars.slice(0, 5)}-${chars.slice(5)}` : chars;
}

/** Адреса листка: код у фрагменті (`#`), тож він не потрапляє ні в журнали сервера, ні в Referer. */
export function claimUrl(code: string, origin: string = window.location.origin): string {
  return `${origin}/claim#${code}`;
}

function claimServiceUrl(path: string): string {
  return `${oidcConfig.authority.replace(/\/$/, '')}/claim${path}`;
}

async function claimRequest<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(claimServiceUrl(path), {
      method: 'POST',
      headers: { Accept: 'application/json, application/problem+json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      // сесія входу цього браузера: саме в ній сервіс запамʼятовує код до входу через Google
      credentials: 'include',
      cache: 'no-store',
    });
  } catch (cause) {
    throw new ApiError({ status: 0, kind: 'network', cause });
  }
  if (!response.ok) {
    const state = response.status === 410 ? await claimStateOf(response.clone()) : null;
    const error = await errorFromResponse(response);
    claimStates.set(error, state);
    throw error;
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Стан коду з відповіді 410 (`claimState`); ApiError цього поля не знає, тож воно лежить поруч. */
const claimStates = new WeakMap<ApiError, ClaimState | null>();
const STATES: readonly ClaimState[] = ['OPEN', 'USED', 'EXPIRED', 'REVOKED'];

async function claimStateOf(response: Response): Promise<ClaimState | null> {
  try {
    const body: unknown = await response.json();
    const value = body && typeof body === 'object' ? (body as { claimState?: unknown }).claimState : undefined;
    return STATES.find((state) => state === value) ?? null;
  } catch {
    return null;
  }
}

/** Перевіряє код і запамʼятовує його в сесії входу; далі — вхід через Google. */
export function startClaim(code: string): Promise<ClaimStartDto> {
  return claimRequest<ClaimStartDto>('/start', { code });
}

/** «Ні, це не я»: сесія входу забуває код. */
export function cancelClaim(): Promise<void> {
  return claimRequest<void>('/cancel');
}

/** Стан коду з відмови 410 сервісу входу (`USED`, `EXPIRED`, `REVOKED`); інша помилка — null. */
export function goneState(error: ApiError): ClaimState | null {
  return claimStates.get(error) ?? null;
}

export function useClaimStatus(studentId: Uuid, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    enabled,
    queryKey: claimsKeys.status(studentId),
    queryFn: ({ signal }) => api.get<ClaimStatusDto>(`/admin/students/${studentId}/claim-code`, undefined, { signal }),
    // стан коду міняє студент на іншому пристрої: щоразу свіжий
    staleTime: 0,
  });
}

export function useIssueClaim(studentId: Uuid) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<IssuedClaimDto>(`/admin/students/${studentId}/claim-code`),
    onSettled: () => client.invalidateQueries({ queryKey: claimsKeys.status(studentId) }),
  });
}

export function useRevokeClaim(studentId: Uuid) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (version: number) =>
      api.delete(`/admin/students/${studentId}/claim-code`, { query: { version } }),
    onSettled: () => client.invalidateQueries({ queryKey: claimsKeys.status(studentId) }),
  });
}
