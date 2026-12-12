import { KeyRound, Printer, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { useClaimStatus, useIssueClaim, useRevokeClaim, type ClaimStatusDto, type IssuedClaimDto } from '@/api/claims';
import { ClaimSlip, ClaimSlipPrintSheet } from '@/components/claims/ClaimSlip';
import { Button, ErrorState, LoadingRegion, PageHeader, Skeleton, StatusText, notify } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { confirm } from '@/stores/confirm';

function fullName(status: ClaimStatusDto): string {
  return [status.lastName, status.firstName, status.middleName].filter(Boolean).join(' ');
}

/** Одне речення про останній код: чинний, використаний, прострочений, відкликаний чи ще не видавався. */
function StateLine({ status }: { status: ClaimStatusDto }) {
  const claim = status.claim;
  if (!claim) return <p className="text-body text-secondary">Код ще не видавали. Студент без коду не зможе вперше увійти до кабінету.</p>;
  switch (claim.state) {
    case 'OPEN':
      return (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-secondary">
          <StatusText kind="pending">Чинний код</StatusText>
          <span>
            діє до <span className="figures">{formatInstant(claim.expiresAt)}</span>.
            {claim.usageChecked ? null : ' Сервіс входу зараз не відповідає, тож чи скористалися кодом, невідомо.'}
          </span>
        </p>
      );
    case 'USED':
      return (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-secondary">
          <StatusText kind="done">Код використано</StatusText>
          <span>студент уже ввійшов до кабінету через Google. Новий код не потрібен.</span>
        </p>
      );
    case 'EXPIRED':
      return <p className="text-body text-secondary">Термін дії останнього коду минув — ним уже не скористатися. Створіть новий.</p>;
    case 'REVOKED':
      return <p className="text-body text-secondary">Останній код відкликано. Щоб студент міг увійти, створіть новий.</p>;
  }
}

/**
 * Код доступу студента (ROADMAP 1-3b, DEC-21): адміністратор створює одноразовий код, друкує листок з QR і віддає
 * студентові. Сам код показано лише одразу після створення — сервер зберігає тільки його хеш, тож після
 * перезавантаження сторінки листок можна отримати лише з новим кодом.
 */
export default function ClaimSlipPage() {
  const { id = '' } = useParams();
  const status = useClaimStatus(id);
  const issue = useIssueClaim(id);
  const revoke = useRevokeClaim(id);
  const [issued, setIssued] = useState<IssuedClaimDto | null>(null);

  const open = status.data?.claim?.state === 'OPEN' ? status.data.claim : null;
  const used = status.data?.claim?.state === 'USED';

  const create = async () => {
    if (open && !issued) {
      const ok = await confirm({
        title: 'Створити новий код?',
        description: 'Чинний код перестане діяти одразу. Якщо листок уже в студента, він більше не спрацює.',
        confirmLabel: 'Створити новий',
      });
      if (!ok) return;
    }
    try {
      setIssued(await issue.mutateAsync());
    } catch (error) {
      notify.error(error, 'Код не створено');
    }
  };

  const withdraw = async () => {
    const claim = issued ? { version: issued.version } : open;
    if (!claim) return;
    const ok = await confirm({
      title: 'Відкликати код?',
      description: 'Листок з цим кодом більше не спрацює. Пізніше можна створити новий.',
      confirmLabel: 'Відкликати',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await revoke.mutateAsync(claim.version);
      setIssued(null);
      notify.success('Код відкликано');
    } catch (error) {
      notify.error(error, 'Код не відкликано');
    }
  };

  if (status.isPending) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Код доступу" />
        <LoadingRegion label="Завантажуємо код доступу…">
          <div className="flex max-w-xl flex-col gap-3">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-11 w-40" />
          </div>
        </LoadingRegion>
      </div>
    );
  }

  if (status.isError) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Код доступу" />
        <ErrorState error={status.error} align="start" onRetry={() => void status.refetch()} retrying={status.isFetching} />
      </div>
    );
  }

  const data = status.data;
  const studying = data.groupCode !== null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Код доступу"
        primaryAction={
          issued ? (
            <Button variant="primary" iconStart={<Printer aria-hidden="true" className="size-4" />} onClick={() => window.print()}>
              Друкувати листок
            </Button>
          ) : !used && studying ? (
            <Button variant="primary" iconStart={<KeyRound aria-hidden="true" className="size-4" />} loading={issue.isPending} loadingText="Створюємо…" onClick={() => void create()}>
              {open ? 'Створити новий код' : 'Створити код'}
            </Button>
          ) : null
        }
      />

      <section className="flex max-w-2xl flex-col gap-2" aria-label="Студент і стан коду">
        <h2 className="text-title font-semibold text-balance text-primary">{fullName(data)}</h2>
        <p className="text-body text-secondary">
          {studying ? (
            <>
              Група <span className="figures font-[650] text-primary">{data.groupCode}</span>
            </>
          ) : (
            'Зараз не навчається: код видають лише студентам, які навчаються.'
          )}
        </p>
        {issued ? null : <StateLine status={data} />}
        {open && !issued ? (
          <p className="text-ui text-muted">Сам код показується лише одразу після створення. Щоб надрукувати листок, створіть новий.</p>
        ) : null}
      </section>

      {issued ? (
        <section className="flex max-w-[40rem] flex-col gap-4" aria-label="Листок для студента">
          <ClaimSlip claim={issued} />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" iconStart={<RotateCcw aria-hidden="true" className="size-4" />} loading={issue.isPending} onClick={() => void create()}>
              Інший код
            </Button>
            <Button variant="danger-ghost" loading={revoke.isPending} onClick={() => void withdraw()}>
              Відкликати код
            </Button>
          </div>
          <p className="text-caption text-muted">Код зникне з екрана, щойно ви підете з цієї сторінки. Надрукуйте листок зараз.</p>
          <ClaimSlipPrintSheet claim={issued} />
        </section>
      ) : open ? (
        <div>
          <Button variant="danger-ghost" loading={revoke.isPending} onClick={() => void withdraw()}>
            Відкликати код
          </Button>
        </div>
      ) : null}
    </div>
  );
}
