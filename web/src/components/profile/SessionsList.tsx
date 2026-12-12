import { Laptop, Smartphone, Tablet } from 'lucide-react';
import { useState } from 'react';
import { useAccountSessions, useRevokeOtherSessions, useRevokeSession, useSignInHistory, type AccountSessionDto } from '@/api/account-security';
import { Badge, Button, ConfirmDialog, ErrorState, notify, Skeleton } from '@/components/ui';
import { now as clockNow } from '@/lib/clock';
import { ProfileRow } from './ProfileRows';
import { describeDevice, isActiveNow, methodText, outcomeText, sessionsCountText, tokenTtlText, whenText, type DeviceKind } from './security-model';

const DEVICE_ICON: Record<DeviceKind, typeof Laptop> = {
  computer: Laptop,
  phone: Smartphone,
  tablet: Tablet,
};

/** Поточна сесія — першою, далі за останньою дією. */
function ordered(sessions: readonly AccountSessionDto[]): AccountSessionDto[] {
  return [...sessions].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    return b.lastActiveAt.localeCompare(a.lastActiveAt);
  });
}

function sessionCaption(session: AccountSessionDto, now: Date): string {
  const activity =
    session.current || isActiveNow(session.lastActiveAt, now) ? 'Активна зараз.' : `Остання дія ${whenText(session.lastActiveAt, now)}.`;
  const method = methodText(session.method);
  const signedIn = `Вхід ${whenText(session.signedInAt, now)}${method ? ` ${method}` : ''}`;
  return `${activity} ${signedIn}${session.network ? `, мережа ${session.network}` : ''}.`;
}

interface SessionRowProps {
  session: AccountSessionDto;
  now: Date;
  revoking: boolean;
  onRevoke: (session: AccountSessionDto) => void;
}

function SessionRow({ session, now, revoking, onRevoke }: SessionRowProps) {
  const device = describeDevice(session.browser, session.os);
  const Icon = DEVICE_ICON[device.kind];
  return (
    <li className="flex min-w-0 items-start gap-3 py-3 first:pt-0 last:pb-0" data-session={session.current ? 'current' : 'other'}>
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-ui font-[650] break-words text-primary">{device.label}</span>
          {session.current ? (
            <Badge tone="accent" size="sm">
              Цей пристрій
            </Badge>
          ) : null}
        </div>
        <span className="text-caption break-words text-muted">{sessionCaption(session, now)}</span>
      </div>
      {session.current ? null : (
        <Button
          variant="quiet"
          size="sm"
          className="-my-1 shrink-0"
          loading={revoking}
          loadingLabel="Завершуємо сесію"
          aria-label={`Завершити сесію: ${device.label}`}
          onClick={() => onRevoke(session)}
        >
          Завершити
        </Button>
      )}
    </li>
  );
}

/** «Останні входи»: розкривається на вимогу й лише тоді питає сервіс. */
function SignInHistory() {
  const [open, setOpen] = useState(false);
  const history = useSignInHistory(open);
  const now = clockNow();
  return (
    <details className="group" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-control text-ui font-[650] text-accent underline-offset-2 select-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:min-h-9">
        Останні входи
      </summary>
      {/* закритий список нічого не малює: інакше «завантаження» висіло б, поки запит вимкнений */}
      {open ? (
        <div className="pt-2">
          {history.isPending ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              <Skeleton className="h-4 w-72 max-w-full" />
              <Skeleton className="h-4 w-60 max-w-full" />
            </div>
          ) : history.isError ? (
            <ErrorState
              error={history.error}
              onRetry={() => void history.refetch()}
              size="sm"
              title="Не вдалося отримати історію входів"
              className="py-0"
            />
          ) : history.data.items.length === 0 ? (
            <p className="text-caption text-muted">За останні 30 днів входів не записано.</p>
          ) : (
            <ul aria-label="Останні входи" className="flex flex-col gap-2">
              {history.data.items.slice(0, 10).map((event, index) => {
                const outcome = outcomeText(event.outcome);
                const method = methodText(event.method);
                return (
                  <li key={`${event.at}-${index}`} className="text-caption break-words text-secondary">
                    <span className="figures text-primary">{whenText(event.at, now)}</span>
                    {outcome ? <span className="font-[650] text-danger">, {outcome}</span> : null}
                    {method ? `, ${method}` : ''}
                    {event.network ? `, мережа ${event.network}` : ''}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </details>
  );
}

/**
 * «Пристрої» розділу «Безпека» (P-05): де обліковий запис зараз увійшов. Сесію іншого пристрою можна завершити,
 * або всі інші одним натиском. Чесно пояснюємо, що завершена сесія вже не продовжить вхід, але виданий токен
 * доживає свій строк (`accessTokenTtlSeconds`).
 */
export function SessionsList() {
  const sessions = useAccountSessions();
  const revokeOne = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();
  const [confirmOthers, setConfirmOthers] = useState(false);
  /** Речення після «Вийти на інших пристроях»: лишається, доки людина на сторінці. */
  const [revokedNote, setRevokedNote] = useState<string | null>(null);

  if (sessions.isPending) {
    return (
      <ProfileRow label="Пристрої">
        <div className="flex flex-col gap-3" aria-busy="true">
          <span className="sr-only" role="status">
            Перевіряємо пристрої…
          </span>
          <Skeleton className="h-10 w-full max-w-sm" />
          <Skeleton className="h-10 w-full max-w-sm" />
        </div>
      </ProfileRow>
    );
  }
  if (sessions.isError) {
    return (
      <ProfileRow label="Пристрої">
        <ErrorState
          error={sessions.error}
          onRetry={() => void sessions.refetch()}
          size="sm"
          title="Не вдалося отримати список пристроїв"
          className="py-0"
        />
      </ProfileRow>
    );
  }

  const now = clockNow();
  const list = ordered(sessions.data.sessions);
  const others = list.filter((session) => !session.current);
  const ttl = tokenTtlText(sessions.data.accessTokenTtlSeconds);

  const revoke = (session: AccountSessionDto) => {
    const label = describeDevice(session.browser, session.os).label;
    revokeOne.mutate(session.id, {
      onSuccess: () => notify.success(`Сесію завершено: ${label}`),
      onError: (error) => notify.error(error, 'Не вдалося завершити сесію'),
    });
  };

  return (
    <>
      <ProfileRow label="Пристрої">
        <div className="flex flex-col gap-3">
          <ul aria-label="Активні сесії" className="flex flex-col divide-y divide-[var(--border-color-separator)]">
            {list.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                now={now}
                revoking={revokeOne.isPending && revokeOne.variables === session.id}
                onRevoke={revoke}
              />
            ))}
          </ul>
          {list.length === 0 ? <p className="text-caption text-muted">Сервіс входу не знайшов активних сесій.</p> : null}
          <div aria-live="polite" className="empty:hidden">
            {revokedNote ? <p className="text-caption text-secondary">{revokedNote}</p> : null}
          </div>
          {others.length > 0 ? (
            <div className="flex flex-col items-start gap-1">
              <Button variant="secondary" onClick={() => setConfirmOthers(true)}>
                Вийти на інших пристроях
              </Button>
            </div>
          ) : !revokedNote && list.length > 0 ? (
            <p className="text-caption text-muted">Інших активних сесій немає.</p>
          ) : null}
          <SignInHistory />
        </div>
      </ProfileRow>
      <ConfirmDialog
        open={confirmOthers}
        onOpenChange={setConfirmOthers}
        title="Вийти на інших пристроях?"
        description={`Завершимо ${sessionsCountText(others.length)} на інших пристроях, цей лишиться в системі. ${ttl}`}
        confirmLabel="Вийти на інших"
        onConfirm={async () => {
          const result = await revokeOthers.mutateAsync();
          const count = result?.revoked ?? others.length;
          const ttlAfter = tokenTtlText(result?.accessTokenTtlSeconds ?? sessions.data.accessTokenTtlSeconds);
          setRevokedNote(`Завершили ${sessionsCountText(count)} на інших пристроях. ${ttlAfter}`);
          notify.success('Вийшли на інших пристроях');
        }}
      />
    </>
  );
}
