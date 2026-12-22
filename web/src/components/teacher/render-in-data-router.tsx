import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { TooltipProvider } from '@/components/ui/Tooltip';

/**
 * Як renderWithProviders, але з роутером даних: форми кабінету питають перед відходом (useBlocker), а
 * він працює лише в такому роутері. Друга сторінка `/elsewhere` — щоб перевірити саме відхід.
 */
export function renderInDataRouter(ui: ReactElement, { route = '/me/absences' }: { route?: string } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const path = route.split('?')[0] ?? route;
  const router = createMemoryRouter(
    [
      { path, element: ui },
      { path: '/elsewhere', element: <p>Інша сторінка</p> },
    ],
    { initialEntries: [route] },
  );
  return {
    queryClient,
    router,
    ...render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>,
    ),
  };
}
