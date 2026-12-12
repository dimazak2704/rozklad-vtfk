import { CircleAlert, CloudOff, RotateCw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { syncHint, syncSentence, type SyncStatus } from './roll-call-model';
import './roll-call.css';

/** Галочка, що обводиться один раз, коли все збережено (рух вимикає `prefers-reduced-motion`). */
function DrawnCheck() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="rc-check-draw size-5 shrink-0 text-add" fill="none">
      <circle cx="12" cy="12" r="10" className="fill-current opacity-15" />
      <path d="M7.5 12.5l3 3 6-6.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Icon({ status }: { status: SyncStatus }) {
  switch (status.state) {
    case 'offline':
      return <CloudOff aria-hidden="true" className="size-5 shrink-0 text-change" />;
    case 'waiting':
      return <RotateCw aria-hidden="true" className="size-5 shrink-0 text-change" />;
    case 'saving':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 shrink-0 text-accent motion-safe:animate-spin" fill="none">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
    case 'decide':
      return <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />;
    case 'saved':
      return <DrawnCheck />;
    case 'idle':
      return null;
  }
}

/**
 * Значок синхронізації: скільки відміток ще на телефоні і чому. Від «3 не синхронізовано» до «Усе збережено»
 * одним рухом, без цифр, коли їх нема. Сам текст озвучує ввічлива область `BottomActionBar`.
 */
export function SyncBadge({ status, className }: { status: SyncStatus; className?: string }) {
  const hint = syncHint(status);
  return (
    <span data-sync-state={status.state} className={cn('flex min-w-0 items-center gap-2.5', className)}>
      <Icon status={status} />
      {/* ключ — стан: нове речення підіймається один раз, а не на кожен дотик */}
      <span key={status.state} className="rc-settle flex min-w-0 flex-col">
        <span className={cn('text-ui font-[650]', status.state === 'idle' ? 'text-secondary' : 'text-primary')}>
          {status.state === 'offline' || status.state === 'waiting' ? <span className="figures">{status.pending}</span> : null}
          {status.state === 'offline' || status.state === 'waiting' ? ' не синхронізовано' : syncSentence(status)}
        </span>
        {hint ? <span className="text-caption text-secondary">{hint}</span> : null}
      </span>
    </span>
  );
}
