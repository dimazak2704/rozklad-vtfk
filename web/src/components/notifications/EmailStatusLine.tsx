import type { EmailStatusDto } from '@/api/types';
import { Skeleton, StatusDot } from '@/components/ui';

/** Крапка стану пошти з підписом: «Листи надсилаються», «Тестова пошта стенду», «Листи не надсилаються». */
export function EmailStatusDot({ status }: { status: EmailStatusDto }) {
  if (status.mode === 'OFF' || !status.enabled) return <StatusDot tone="cancel" label="Листи не надсилаються" showLabel />;
  if (status.mode === 'DEV_CATCHER') return <StatusDot tone="change" label="Тестова пошта стенду" showLabel />;
  return <StatusDot tone="live" label="Листи надсилаються" showLabel />;
}

/**
 * Стан поштового сервера одним рядком під заголовком: чи йдуть листи, куди (сервер і порт), від кого.
 * `compact` — лише крапка стану (подробиці тоді в `MailServerCard`). Логіна й пароля SMTP сервер не віддає взагалі.
 */
export function EmailStatusLine({
  status,
  loading,
  offline = false,
  failed,
  compact = false,
}: {
  status: EmailStatusDto | undefined;
  loading: boolean;
  /** Стан ще не завантажено, а мережі немає. */
  offline?: boolean;
  failed: boolean;
  compact?: boolean;
}) {
  if (offline) return <span>Стан пошти невідомий: немає звʼязку.</span>;
  if (loading) return <Skeleton className={compact ? 'h-5 w-44' : 'h-5 w-72 max-w-full'} />;
  if (failed || !status) return <span className="text-danger">Стан пошти не завантажено.</span>;
  if (compact) return <EmailStatusDot status={status} />;

  if (status.mode === 'OFF' || !status.enabled) {
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <EmailStatusDot status={status} />
        <span>{status.problem ?? 'Пошту на сервері не налаштовано (MAIL_HOST порожній).'}</span>
      </span>
    );
  }

  const server = status.host ? `${status.host}${status.port ? `:${status.port}` : ''}` : null;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <EmailStatusDot status={status} />
      {server ? (
        <span className="figures">
          {server}
          {status.tls && status.tls !== 'NONE' ? ` · ${status.tls}` : ''}
        </span>
      ) : null}
      {status.from ? <span className="min-w-0 break-all">Від: {status.from}</span> : null}
      {status.mode === 'DEV_CATCHER' ? <span>Листи лишаються в Mailpit і справжнім адресатам не йдуть.</span> : null}
      {status.problem ? <span className="text-danger">{status.problem}</span> : null}
    </span>
  );
}
