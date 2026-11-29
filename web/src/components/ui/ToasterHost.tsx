import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { cn } from '@/lib/cn';
import { dismissFallback, subscribeToaster, toasterFailed, toasterState, type FallbackToast } from './toast';

const loadToaster = () => import('./Toaster');

const TONE: Record<FallbackToast['tone'], string> = {
  success: 'text-add',
  info: 'text-muted',
  warning: 'text-change',
  error: 'text-danger',
  neutral: 'text-muted',
  loading: 'text-muted',
};

function FallbackItem({ item }: { item: FallbackToast }) {
  useEffect(() => {
    if (!Number.isFinite(item.duration)) return;
    const timer = window.setTimeout(() => dismissFallback(item.id), item.duration);
    return () => window.clearTimeout(timer);
  }, [item.id, item.duration]);
  return (
    <li className="flex w-full items-start gap-3 rounded-popover border border-default bg-raised px-4 py-3 text-primary shadow-popover sm:w-[26rem]">
      <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full bg-current', TONE[item.tone])} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-ui font-[550]">{item.message}</span>
        {item.description ? <span className="mt-0.5 text-caption text-secondary">{item.description}</span> : null}
      </span>
      {item.action ? (
        <button
          type="button"
          className="ms-auto inline-flex h-8 shrink-0 items-center self-center rounded-control px-3 text-ui font-semibold text-accent hover:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          onClick={() => {
            item.action?.onClick();
            dismissFallback(item.id);
          }}
        >
          {item.action.label}
        </button>
      ) : null}
    </li>
  );
}

/**
 * Сповіщення в корені застосунку. Toaster (sonner) довантажується лише на перше сповіщення (`notify`
 * складає ранні в чергу, src/components/ui/toast.ts). Не завантажився — ті самі сповіщення простим текстом
 * в області, яку оголошує екранний читач.
 */
export function ToasterHost({ load = loadToaster }: { load?: () => Promise<{ Toaster: ComponentType }> }) {
  const state = useSyncExternalStore(subscribeToaster, toasterState, toasterState);
  const [Loaded, setLoaded] = useState<ComponentType | null>(null);
  const [loadOnce] = useState(() => load);

  useEffect(() => {
    if (!state.wanted || state.failed || Loaded) return;
    let current = true;
    loadOnce()
      .then((module) => {
        if (current) setLoaded(() => module.Toaster);
      })
      .catch(() => {
        if (current) toasterFailed();
      });
    return () => {
      current = false;
    };
  }, [state.wanted, state.failed, Loaded, loadOnce]);

  if (Loaded) return <Loaded />;
  if (!state.failed) return null;
  return (
    <section aria-label="Сповіщення" className="fixed inset-x-3 bottom-[calc(var(--tabbar-height,0px)+12px)] z-50 sm:inset-x-auto sm:right-4 sm:bottom-4">
      <ol role="status" aria-live="polite" className="flex flex-col gap-2">
        {state.fallback.map((item) => (
          <FallbackItem key={item.id} item={item} />
        ))}
      </ol>
    </section>
  );
}
