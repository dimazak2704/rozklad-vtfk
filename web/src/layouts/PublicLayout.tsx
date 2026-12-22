import { Outlet } from 'react-router';
import { PublicShell } from '@/components/shell/PublicShell';

/** Публічний сайт: оболонка й сторінка маршруту в ній. */
export function PublicLayout() {
  return (
    <PublicShell>
      <Outlet />
    </PublicShell>
  );
}
