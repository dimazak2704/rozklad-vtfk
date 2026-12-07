import { QueryClientProvider } from '@tanstack/react-query';
import type { User } from 'oidc-client-ts';
import { lazy, Suspense, useEffect } from 'react';
import { RouterProvider } from 'react-router';
import { queryClient } from '@/api/queryClient';
import { postLoginPath, returnToFromState } from '@/auth/postLogin';
import { rolesFromAccessToken } from '@/auth/roles';
import { AuthHost } from '@/auth/AuthHost';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { installRoutePrefetch } from './prefetch';
import { getRouter } from './router';

// Панель TanStack Query — лише в dev і лише за бажанням (VITE_QUERY_DEVTOOLS=1), щоб не заважала на скриншотах
const QueryDevtools = import.meta.env.DEV && import.meta.env.VITE_QUERY_DEVTOOLS === '1'
  ? lazy(() => import('@tanstack/react-query-devtools').then((m) => ({ default: m.ReactQueryDevtools })))
  : () => null;

/** Після повернення зі сторінки входу: прибираємо code/state з адреси і ведемо за роллю. */
function handleSigninCallback(user: User | undefined): void {
  const roles = rolesFromAccessToken(user?.access_token);
  const target = postLoginPath(roles, returnToFromState(user?.state));
  void getRouter().navigate(target, { replace: true });
}

export function App() {
  useEffect(() => installRoutePrefetch(), []);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthHost onSigninCallback={handleSigninCallback}>
        <TooltipProvider deferUntilPainted>
          <RouterProvider router={getRouter()} />
        </TooltipProvider>
      </AuthHost>
      <Suspense fallback={null}>
        <QueryDevtools buttonPosition="bottom-left" />
      </Suspense>
    </QueryClientProvider>
  );
}
