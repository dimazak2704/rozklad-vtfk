import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

const subscribe = (callback: () => void) => onlineManager.subscribe(callback);

/** Чи йдуть зараз запити: без мережі TanStack ставить їх на паузу й сам продовжує, щойно звʼязок повернеться. */
export function useConnected(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => onlineManager.isOnline(),
    () => true,
  );
}
