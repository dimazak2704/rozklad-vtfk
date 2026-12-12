/**
 * Доступи студентів групи для куратора (ROADMAP C-08, лейн 3-3b): хто з групи вже входить до кабінету, кого
 * запрошено, хто ще не може увійти і в кого є бот у Telegram; код доступу для першого входу (S-02, DEC-21) куратор
 * видає сам для студентів своєї групи.
 *
 * - `GET /api/me/curator/groups/{groupId}/students/access` — список групи на сьогодні; чужа група — 404, сервіс
 *   входу не відповідає — 503 `IDENTITY_UNAVAILABLE`. Не кешується: стани міняють студенти на своїх телефонах.
 * - `POST /api/me/curator/students/{studentId}/claim-code` — 201 з даними листка; сам код є лише в цій відповіді
 *   (попередній код перестає діяти). Уже входить — 409 `STUDENT_ALREADY_SIGNED_IN`.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IssuedClaimDto } from './claims';
import { api } from './client';
import type { IsoDate, Uuid } from './types';

/** Шлях студента до кабінету: входить, запрошено (є обліковий запис або чинний код), без доступу, вимкнено. */
export type AccessStage = 'CONNECTED' | 'INVITED' | 'NO_ACCESS' | 'DISABLED';

/** Стан облікового запису в сервісі входу. */
export type AccountState = 'NONE' | 'GRANTED' | 'SIGNED_IN' | 'DISABLED';

/** Останній код доступу за даними core («використано» знає лише сервіс входу, тож його тут немає). */
export type AccessClaimState = 'OPEN' | 'EXPIRED' | 'REVOKED';

/** `OFF` — бот вимкнений; `UNAVAILABLE` — сервіс сповіщень не відповів; `CHECKED` — перевірено. */
export type TelegramCheck = 'OFF' | 'UNAVAILABLE' | 'CHECKED';

export interface AccessCounts {
  total: number;
  connected: number;
  invited: number;
  noAccess: number;
  disabled: number;
  /** Студенти з ботом в особистому чаті; 0, якщо не `CHECKED`. */
  telegram: number;
}

export interface StudentAccessDto {
  student: { id: Uuid; shortName: string; fullName: string };
  stage: AccessStage;
  account: AccountState;
  /** У контингенті є пошта студента: адміністратор може надати доступ через Google за нею. */
  hasEmail: boolean;
  claim: { state: AccessClaimState; expiresAt: string; createdAt: string } | null;
  /** Є бот в особистому чаті; null — не перевірено (бот вимкнений або сервіс не відповів). */
  telegram: boolean | null;
}

export interface GroupAccessDto {
  group: { id: Uuid; code: string };
  asOf: IsoDate;
  counts: AccessCounts;
  telegram: TelegramCheck;
  students: StudentAccessDto[];
}

export const curatorAccessKeys = {
  all: ['curator-access'] as const,
  group: (groupId: Uuid) => ['curator-access', groupId] as const,
};

export function useCuratorAccess(groupId: Uuid | undefined) {
  return useQuery({
    enabled: Boolean(groupId),
    queryKey: curatorAccessKeys.group(groupId ?? ''),
    queryFn: ({ signal }) => api.get<GroupAccessDto>(`/me/curator/groups/${groupId}/students/access`, undefined, { signal }),
    // студент входить зі свого телефона: щоразу свіжий список і після повернення на вкладку
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

/** Новий код доступу студентові; після видачі список групи перечитується. */
export function useIssueCuratorClaim(groupId: Uuid | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (studentId: Uuid) => api.post<IssuedClaimDto>(`/me/curator/students/${studentId}/claim-code`),
    onSettled: () => client.invalidateQueries({ queryKey: curatorAccessKeys.group(groupId ?? '') }),
  });
}
