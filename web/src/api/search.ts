/**
 * Приватний пошук командної палітри (ROADMAP P-06, лейн 3-6a, core `search`).
 *
 * - `GET /api/me/search?q&limit` — персонал (TEACHER, ADMIN): журнали, студенти в межах доступу, викладачі; до
 *   `limit` (типово 8) влучань кожного типу, по типах у порядку журнали → студенти → викладачі. Адміністратор бачить
 *   усі журнали активного семестру й усіх студентів; викладач — свої журнали (власні, заміни, куратор) і лише
 *   студентів їхніх груп.
 * - `GET /api/student/search?q&limit` — студент: лише власні дисципліни активного семестру (`DISCIPLINE`), ніколи
 *   інших студентів.
 *
 * Запит коротший за 2 символи сервер не шукає, тож хуки його й не надсилають. Відповідь особиста
 * (`Cache-Control: no-store`); ключ кешу містить id облікового запису, щоб відповіді різних людей не змішались.
 * Сервер сам пробує англійську розкладку («rj» → «ко») і латинські двійники в кодах груп («4ki1»).
 */
import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { Nullable, Uuid } from './types';

export type SearchHitType = 'GRADEBOOK' | 'STUDENT' | 'TEACHER' | 'DISCIPLINE';

/** Одне влучання (core `search.SearchHit`). */
export interface SearchHitDto {
  type: SearchHitType;
  id: Uuid;
  /** Головне: назва дисципліни, ПІБ студента, коротке імʼя викладача. */
  label: string;
  /** Уточнення: код групи, повне імʼя викладача. */
  sublabel: Nullable<string>;
  /** Звʼязок людини з журналом праворуч: «куратор», «заміна»; null — свій. */
  hint: Nullable<string>;
  /** Шлях у застосунку (завжди починається з `/`). */
  url: string;
  /** Підписана адреса фото (ROADMAP §5.5); null — ініціали. */
  avatarUrl: Nullable<string>;
}

/** Мінімальна довжина запиту, з якою сервер шукає (`SearchQueries.MIN_QUERY_LENGTH`). */
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_LIMIT = 8;

export type SearchAudience = 'staff' | 'student';

export const searchKeys = {
  all: ['search'] as const,
  hits: (audience: SearchAudience, accountId: string, term: string) => ['search', audience, accountId, term] as const,
};

/** Запит, який варто надсилати: обрізаний і не коротший за мінімум. */
export function searchTerm(query: string): string | null {
  const term = query.trim();
  return [...term].length >= SEARCH_MIN_LENGTH ? term : null;
}

/**
 * Приватний пошук для ролі: `staff` — `/me/search`, `student` — `/student/search`, `null` — не шукати (гість).
 * Попередня відповідь лишається на екрані, поки йде наступна (без блимання списку).
 */
export function usePrivateSearch(audience: SearchAudience | null, accountId: string | null, query: string) {
  const term = searchTerm(query);
  return useQuery({
    queryKey: searchKeys.hits(audience ?? 'staff', accountId ?? '', term ?? ''),
    queryFn: ({ signal }) =>
      api.get<SearchHitDto[]>(audience === 'student' ? '/student/search' : '/me/search', { q: term ?? '', limit: SEARCH_LIMIT }, { signal }),
    enabled: audience !== null && accountId !== null && term !== null,
    staleTime: 15_000,
    gcTime: 60_000,
    // попередня відповідь — лише тієї самої людини й ролі: чужі влучання не блимнуть після зміни облікового запису
    placeholderData: (previous, previousQuery) =>
      previousQuery && previousQuery.queryKey[1] === (audience ?? 'staff') && previousQuery.queryKey[2] === (accountId ?? '')
        ? previous
        : undefined,
    retry: false,
  });
}
