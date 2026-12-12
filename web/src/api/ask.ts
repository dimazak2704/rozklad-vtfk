/**
 * Питання звичайною мовою й чернетки текстів (диплом A-02, A-03; core `assist`, lane 3-7a):
 * - `GET /api/assist/query?q=` — як система зрозуміла питання (`InterpretDto`): запит-DSL, фішки, чи можна рахувати;
 * - `POST /api/assist/query/run` — порахувати запит (як зрозуміли або після правки фішок) → таблиця `ResultDto`;
 * - `POST /api/assist/draft` — чернетка коментаря чи повідомлення, імена повертає core (`DraftDto`).
 *
 * Відповіді містять персональні дані, які людина й так бачить (свої групи), тож сервер їх не кешує (`no-store`);
 * тут — лише кеш TanStack Query на час сторінки.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { CompleteQueryDsl, DraftDto, DraftRequest, InterpretDto, AskResultDto } from './ask-model';

// чисті типи й константи живуть окремо: мок-API (і тести в середовищі node) не тягнуть API-клієнт і авторизацію
export * from './ask-model';

// ───────────────────────── Ключі ─────────────────────────

export const askKeys = {
  all: ['ask'] as const,
  interpret: (question: string) => ['ask', 'interpret', question] as const,
  run: (dsl: CompleteQueryDsl | null) => ['ask', 'run', dsl] as const,
};

// ───────────────────────── Хуки ─────────────────────────

/** Як зрозуміли питання. Порожнє питання не надсилаємо. Повтору на 4xx немає: відповідь не зміниться. */
export function useAskInterpret(question: string) {
  const q = question.trim();
  return useQuery({
    queryKey: askKeys.interpret(q),
    queryFn: ({ signal }) => api.get<InterpretDto>('/assist/query', { q }, { signal }),
    enabled: q.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Порахувати повний запит; `null` — ще нічого не рахуємо. */
export function useAskRun(dsl: CompleteQueryDsl | null) {
  return useQuery({
    queryKey: askKeys.run(dsl),
    queryFn: ({ signal }) => api.post<AskResultDto>('/assist/query/run', dsl, { signal }),
    enabled: dsl !== null,
    staleTime: 60_000,
    retry: false,
    // нова правка фішки: стара таблиця лишається видимою, поки рахується нова
    placeholderData: (previous) => previous,
  });
}

/** Чернетка тексту. Без ШІ правил для чернеток немає: відмова пояснюється словами (`aiErrorText`). */
export function useDraftText() {
  return useMutation({
    mutationFn: (request: DraftRequest) => api.post<DraftDto>('/assist/draft', request, { timeoutMs: 60_000 }),
  });
}
