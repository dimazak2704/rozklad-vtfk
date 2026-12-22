import { useMemo } from 'react';
import { usePublicSearch } from '@/api/meta';
import { fuzzyFilter } from '@/lib/search';
import { useDebouncedValue } from './useDebouncedValue';

/**
 * Пошук на сервері для поля, в якому ще пишуть. Доки відповідь на набране в дорозі, з попередньої лишаємо тільки те, що
 * пасує до набраного: список не блимає, а швидкий Enter не відкриває 4КІ1, коли набрали 4КІ2.
 */
export function useTypedSearch(query: string, limit: number) {
  const typed = query.trim();
  const asked = useDebouncedValue(typed, 180);
  const { data, isError, isFetching, isPlaceholderData, refetch } = usePublicSearch(asked, limit);
  const answered = asked === typed && !isPlaceholderData;
  const results = useMemo(() => {
    if (!typed || !data) return [];
    return answered ? data : fuzzyFilter(data, typed, (result) => [result.label, result.sublabel]);
  }, [typed, data, answered]);
  return {
    results,
    /** Показане ще не остаточне: відповідь на набране попереду. */
    searching: typed.length > 0 && (asked !== typed || isFetching),
    failed: typed.length > 0 && isError,
    retrying: isFetching,
    retry: refetch,
  };
}
