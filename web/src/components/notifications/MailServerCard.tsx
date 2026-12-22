import { ArrowRight, CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useEmailDeliveries, useEmailStatus } from '@/api/email';
import type { EmailStatusDto, EmailTls } from '@/api/types';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { Badge, ErrorState, LoadingRegion, Skeleton, StaleNote } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { emailStatus } from './labels';
import { SentAt } from './SentAt';

const RECENT = 5;
const LETTERS = ['лист', 'листи', 'листів'] as const;
const LOG = '/admin/notifications?tab=log';

const TLS_TEXT: Record<EmailTls, string> = {
  STARTTLS: 'STARTTLS',
  SSL: 'SSL',
  NONE: 'Без шифрування',
};

const LINK = 'inline-flex items-center gap-1 font-[650] text-accent underline-offset-2 hover-fine:underline';

/** Пояснення про мережу вже стоїть у головному блоці сторінки, тут досить рядка. */
const OFFLINE = <p className="text-ui text-secondary">Завантажиться, щойно відновиться звʼязок.</p>;

function Item({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption text-muted">{term}</dt>
      <dd className="min-w-0 text-ui break-all text-primary">{children}</dd>
    </div>
  );
}

/** Куди йдуть листи: сервер, від кого, шифрування; без логіна й пароля — їх сервер не віддає. */
function ServerDetails({ status }: { status: EmailStatusDto }) {
  if (status.mode === 'OFF' || !status.enabled) {
    return <p className="text-ui text-secondary">{status.problem ?? 'Пошту на сервері не налаштовано (MAIL_HOST порожній).'}</p>;
  }
  const server = status.host ? `${status.host}${status.port ? `:${status.port}` : ''}` : null;
  return (
    <>
      <dl className="grid gap-3">
        {server ? (
          <Item term="Сервер">
            <span className="figures">{server}</span>
          </Item>
        ) : null}
        {status.tls ? <Item term="Шифрування">{TLS_TEXT[status.tls]}</Item> : null}
        {status.from ? <Item term="Від кого">{status.from}</Item> : null}
        {status.replyTo && status.replyTo !== status.from ? <Item term="Відповіді на">{status.replyTo}</Item> : null}
      </dl>
      {status.mode === 'DEV_CATCHER' ? (
        <p className="text-caption text-muted">Листи лишаються в Mailpit і справжнім адресатам не йдуть.</p>
      ) : null}
      {status.problem ? <p className="text-ui text-danger">{status.problem}</p> : null}
    </>
  );
}

/** Скільки листів не дійшло: посилання одразу на відфільтрований журнал. Нуль — нічого не показуємо. */
function FailedLink() {
  const failed = useEmailDeliveries({ status: 'FAILED', page: 0, size: 1 });
  const total = failed.data?.total ?? 0;
  if (total === 0) return null;
  return (
    <Link
      to={`${LOG}&status=FAILED`}
      className="flex items-center gap-2 rounded-control bg-danger-subtle px-3 py-2.5 text-ui font-[650] text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus hover-fine:underline"
    >
      <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">Не надіслано: {countLabel(total, LETTERS)}</span>
      <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
    </Link>
  );
}

/** Пʼять останніх листів: тема, кому й коли, стан — щоб перевірити, чи пішло, не відкриваючи журнал. */
function RecentLetters() {
  const recent = useEmailDeliveries({ page: 0, size: RECENT });
  const items = recent.data?.items ?? [];
  return (
    <section aria-labelledby="recent-letters-heading" className="flex flex-col gap-2">
      <h2 id="recent-letters-heading" className="text-heading font-bold text-primary">
        Останні листи
      </h2>
      {waitsForNetwork(recent) ? (
        OFFLINE
      ) : recent.isPending ? (
        <LoadingRegion label="Завантажуємо останні листи…" className="flex flex-col gap-3 py-1">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-10 w-full" />
          ))}
        </LoadingRegion>
      ) : recent.isLoadingError ? (
        <ErrorState error={recent.error} size="sm" title="Листи не завантажено" onRetry={() => void recent.refetch()} className="py-0" />
      ) : items.length === 0 ? (
        <p className="text-ui text-secondary">Листів ще не було.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
          {items.map((letter) => {
            const state = emailStatus(letter.status);
            return (
              <li key={letter.id} className="flex items-start justify-between gap-3 py-2.5">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="line-clamp-2 text-ui text-primary">{letter.subject}</span>
                  {/* час — першим: у вузькій колонці обрізається імʼя, а не година */}
                  <span className="truncate text-caption text-muted">
                    <span className="figures">{formatInstant(letter.createdAt)}</span> · {letter.accountName ?? letter.to}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  <Badge size="sm" tone={state.tone}>
                    {state.label}
                  </Badge>
                  <SentAt letter={letter} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <Link to={LOG} className={`${LINK} min-h-6 self-start text-ui pointer-coarse:-my-2.5 pointer-coarse:min-h-11`}>
        Увесь журнал
        <ArrowRight aria-hidden="true" className="size-4" />
      </Link>
    </section>
  );
}

/**
 * Бічна колонка «Моїх листів»: поштовий сервер (куди й від кого йдуть листи), скільки не дійшло й останні листи.
 * На десктопі праворуч від перемикачів, як Telegram у кабінеті викладача; на телефоні — під ними.
 */
export function MailServerCard() {
  const status = useEmailStatus();
  return (
    <aside aria-label="Поштовий сервер і останні листи" className="flex min-w-0 flex-col gap-8">
      <section aria-labelledby="mail-server-heading" className="flex flex-col gap-3">
        <h2 id="mail-server-heading" className="text-heading font-bold text-primary">
          Поштовий сервер
        </h2>
        {waitsForNetwork(status) ? (
          OFFLINE
        ) : status.isPending ? (
          <LoadingRegion label="Перевіряємо пошту…" className="flex flex-col gap-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
          </LoadingRegion>
        ) : status.isLoadingError ? (
          <ErrorState error={status.error} size="sm" title="Стан пошти не завантажено" onRetry={() => void status.refetch()} className="py-0" />
        ) : (
          <ServerDetails status={status.data} />
        )}
        <StaleNote queries={[status]} what="стан пошти" />
        <FailedLink />
      </section>
      <RecentLetters />
    </aside>
  );
}
