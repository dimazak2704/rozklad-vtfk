/** Хуки списку сповіщень (панель дзвіночка й сторінка «Вхідні»): довантажуються разом із ними, не з оболонкою. */
import { useCallback, useState } from 'react';
import { isSafeInboxLink, useMarkInboxRead, type InboxItemDto } from '@/api/inbox';
import { EMPTY_FRESH, nextFreshState } from './inbox-model';

/**
 * Які сповіщення прийшли після першого показу списку (для «в'їзду» нового рядка). Перший знімок нічого не
 * підсвічує: людина відкрила панель — усе вже там.
 */
export function useFreshInboxIds(items: readonly InboxItemDto[] | undefined): ReadonlySet<string> {
  const [state, setState] = useState(EMPTY_FRESH);
  const next = nextFreshState(
    state,
    items?.map((item) => item.id),
  );
  // коригування стану під час рендера (дозволений шаблон React): без зайвого кадру без підсвічування
  if (next !== state) setState(next);
  return next.fresh;
}

/**
 * Натиснули сповіщення: непрочитане позначаємо одразу (оптимістично), перехід робить саме посилання. `afterNavigate`
 * (закрити панель) — лише коли є куди йти: сповіщення без посилання просто стає прочитаним на місці.
 */
export function useOpenInboxItem(afterNavigate?: () => void): (item: InboxItemDto) => void {
  const { mutate } = useMarkInboxRead();
  return useCallback(
    (item: InboxItemDto) => {
      if (!item.read) mutate(item.id);
      if (isSafeInboxLink(item.link)) afterNavigate?.();
    },
    [mutate, afterNavigate],
  );
}
