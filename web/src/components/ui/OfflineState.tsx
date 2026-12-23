import { WifiOff } from 'lucide-react';
import { EmptyState } from './EmptyState';

/**
 * Даних ще немає, а запит чекає мережі (без інтернету TanStack ставить його на паузу): пояснення замість вічних
 * силуетів. Щойно звʼязок повернеться, запит іде сам.
 */
export function OfflineState({
  size = 'md',
  description = 'Дані ще не завантажені. Вони зʼявляться самі, щойно відновиться звʼязок.',
}: {
  size?: 'sm' | 'md';
  description?: string;
}) {
  return (
    <EmptyState
      size={size}
      icon={<WifiOff aria-hidden="true" className="size-5" />}
      title="Немає звʼязку з сервером"
      description={description}
    />
  );
}
