import { useMemo } from 'react';
import { useTelegramEnabled } from '@/api/meta';
import type { RouteFeatures } from './routes';

/** Можливості цього сервера для меню й палітри: поки meta вантажиться, необовʼязкових пунктів немає. */
export function useRouteFeatures(): RouteFeatures {
  const telegram = useTelegramEnabled();
  return useMemo(() => ({ telegram }), [telegram]);
}
