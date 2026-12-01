import { lazy, Suspense, type ReactNode } from 'react';
import { useTelegramStatus } from '@/api/meta';
import type { RouteFeature } from './routes';

const NotFoundPage = lazy(() => import('@/pages/system/NotFoundPage'));

/**
 * Сторінка, що існує лише з певною можливістю сервера (`AppRoute.feature`): поки meta вантажиться — порожнє
 * місце (а не «Такої сторінки немає», що блимнуло б там, де бот є); можливості немає — «Такої сторінки немає».
 */
export function FeatureGate({ feature, children }: { feature: RouteFeature; children: ReactNode }) {
  const telegram = useTelegramStatus();
  const available = feature === 'telegram' ? telegram : undefined;
  if (available === undefined) return <div aria-busy="true" className="min-h-[50vh]" />;
  if (!available) {
    return (
      <Suspense fallback={<div aria-busy="true" className="min-h-[50vh]" />}>
        <NotFoundPage />
      </Suspense>
    );
  }
  return children;
}
