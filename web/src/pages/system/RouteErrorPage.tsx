import { RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { isApiError } from '@/api/errors';
import { Button } from '@/components/ui/Button';
import { buttonClass } from '@/components/ui/styles';

/** Після оновлення застосунку старі частини коду зникають з сервера — допомагає перезавантаження. */
function isChunkLoadError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /Failed to fetch dynamically imported module|Unable to preload CSS|Importing a module script failed|error loading dynamically imported module/i.test(
      error.message,
    )
  );
}

/** Межа помилок маршруту: показується всередині макета, шапка й навігація лишаються робочими. */
export function RouteErrorPage() {
  const error = useRouteError();
  // частина коду сторінки ще не потрапила в кеш пристрою, а мережі немає
  const chunkMissing = isChunkLoadError(error);
  const [failure, setFailure] = useState({ error, offline: !navigator.onLine });
  if (failure.error !== error) setFailure({ error, offline: !navigator.onLine });
  const offline = chunkMissing && failure.offline;
  const [stillOffline, setStillOffline] = useState(false);

  // мережа повернулась — сторінка відкривається сама
  useEffect(() => {
    if (!offline) return;
    const reload = () => window.location.reload();
    window.addEventListener('online', reload);
    return () => window.removeEventListener('online', reload);
  }, [offline]);

  const retry = () => {
    // без мережі перезавантаження замінило б застосунок сторінкою браузера
    if (offline && !navigator.onLine) setStillOffline(true);
    else window.location.reload();
  };

  let title = 'На сторінці сталася помилка';
  let description = 'Спробуйте оновити сторінку. Якщо помилка повторюється, напишіть диспетчеру, що саме ви робили.';
  if (offline) {
    title = 'Немає інтернету';
    description = 'Ця сторінка ще не збережена на пристрої. Вона відкриється сама, щойно зʼявиться звʼязок.';
  } else if (chunkMissing) {
    title = 'Вийшла нова версія сайту';
    description = 'Оновіть сторінку, щоб завантажити її.';
  } else if (isRouteErrorResponse(error)) {
    title = error.status === 404 ? 'Не знайдено' : `Помилка ${error.status}`;
    description = typeof error.data === 'string' && error.data ? error.data : description;
  } else if (isApiError(error)) {
    title = error.title;
    description = error.message;
  }

  if (import.meta.env.DEV && error instanceof Error) console.error(error);

  return (
    <section role="alert" className="mx-auto flex max-w-xl flex-col gap-4 py-10 sm:py-16">
      <h1 className="text-title font-semibold text-primary">{title}</h1>
      <p className="text-body text-secondary">{description}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" iconStart={<RotateCcw aria-hidden="true" className="size-4" />} onClick={retry}>
          {offline ? 'Спробувати ще раз' : 'Оновити сторінку'}
        </Button>
        <Link to="/" className={buttonClass({ variant: 'secondary' })}>
          На головну
        </Link>
      </div>
      {offline ? (
        <p role="status" className="text-ui text-muted empty:hidden">
          {stillOffline ? 'Звʼязку ще немає.' : null}
        </p>
      ) : null}
      {import.meta.env.DEV && error instanceof Error ? (
        <pre className="mt-4 overflow-x-auto rounded-control border border-default bg-sunken p-3 font-mono text-caption whitespace-pre-wrap text-secondary">
          {error.stack ?? error.message}
        </pre>
      ) : null}
    </section>
  );
}

export default RouteErrorPage;
