import { useState } from 'react';
import type { QueryLike } from './error-scope';

/**
 * Запит без даних забуває помилку на час кожного повтору (щохвилини, за живою подією, з поверненням на вкладку), тож
 * рядок помилки й усе, що від неї залежить, раз у раз блимало б. Тут остання невдача лишається до нової відповіді.
 *
 * @param key для чого питали (дата): невдача іншого ключа нічого не означає
 * @param answered відповідь саме для цього ключа вже є (не дані попереднього)
 */
export function useSteadyFailure(query: QueryLike, key: string, answered: boolean): QueryLike {
  const [failure, setFailure] = useState<{ key: string; error: unknown } | null>(null);
  // не вдалося лише оновити показане — дані на місці, і помилка живе разом із ними
  if (query.isError && query.data === undefined) {
    if (failure?.key !== key || failure.error !== query.error) setFailure({ key, error: query.error });
    return query;
  }
  if (query.isError || answered) {
    if (failure) setFailure(null);
    return query;
  }
  if (failure?.key !== key) return query;
  return { isError: true, error: failure.error, isFetching: query.isFetching, data: undefined, refetch: query.refetch };
}
