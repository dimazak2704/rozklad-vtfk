import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { isApiError } from '@/api/errors';
import { useClaimQueue, useDecideClaim, type ClaimDto, type ClaimStatus } from '@/api/rating';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { ClaimCard } from '@/components/rating/ClaimCard';
import { withPoints } from '@/components/rating/forecast-model';
import { RejectDialog } from '@/components/rating/RejectDialog';
import { useDeferredApproval } from '@/components/rating/useDeferredApproval';
import { EmptyState, LoadingRegion, notify, PageErrorScope, PageHeader, SegmentedControl, Skeleton } from '@/components/ui';

const TITLE = 'Заявки на бали';

type Tab = 'waiting' | 'approved' | 'rejected';
const TAB_STATUS: Record<Tab, ClaimStatus> = { waiting: 'SUBMITTED', approved: 'APPROVED', rejected: 'REJECTED' };
const EMPTY: Record<Tab, string> = {
  waiting: 'Нових заявок немає. Щойно студент подасть заявку, вона зʼявиться тут.',
  approved: 'Погоджених заявок ще немає.',
  rejected: 'Відхилених заявок немає.',
};

const parseTab = (value: string | null): Tab => (value === 'approved' || value === 'rejected' ? value : 'waiting');

/**
 * «Заявки на бали» (R-03): extra-points claims of the curator's groups (every group for the admin). Waiting claims
 * first; approve with undo, reject with a reason the student reads. On a phone a card swipes right to approve and
 * left to reject. A claim someone else decided meanwhile is reported, and the queue is read again.
 */
export default function ClaimsReviewPage() {
  useDocumentTitle(TITLE);
  const [params, setParams] = useSearchParams();
  const tab = parseTab(params.get('status'));
  const queue = useClaimQueue(TAB_STATUS[tab]);
  const waitingCount = useClaimQueue('SUBMITTED');
  const decide = useDecideClaim();
  const [rejecting, setRejecting] = useState<ClaimDto | null>(null);
  const { hidden, approve } = useDeferredApproval((claim) => decide.mutateAsync({ claim, decision: 'approve', note: null }));

  const pending = waitingCount.data ? waitingCount.data.items.filter((c) => !hidden.has(c.id)).length : null;
  const items = (queue.data?.items ?? []).filter((claim) => !hidden.has(claim.id));

  const onApprove = (claim: ClaimDto) =>
    approve(claim, `Погоджено: ${claim.student?.shortName ?? 'заявка'}, +${withPoints(claim.points)}`);

  const onReject = async (claim: ClaimDto, note: string) => {
    try {
      await decide.mutateAsync({ claim, decision: 'reject', note });
      notify.success(`Заявку відхилено: ${claim.student?.shortName ?? 'студент'}`);
    } catch (error) {
      // рішення вже ухвалив хтось інший: діалог закриваємо, черга перечитана
      if (isApiError(error) && error.status === 409) {
        notify.error(error, 'Заявку не відхилено');
        return;
      }
      throw error;
    }
  };

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageErrorScope queries={[queue]} className="gap-6">
        <PageHeader title={TITLE} meta={pending ? `${pending} чекають рішення` : undefined} />
        <SegmentedControl
          aria-label="Які заявки показати"
          value={tab}
          onValueChange={(next) =>
            setParams(
              (current) => {
                const out = new URLSearchParams(current);
                if (next === 'waiting') out.delete('status');
                else out.set('status', next);
                return out;
              },
              { replace: true },
            )
          }
          options={[
            { value: 'waiting', label: 'На розгляді' },
            { value: 'approved', label: 'Погоджені' },
            { value: 'rejected', label: 'Відхилені' },
          ]}
          stretch
          className="sm:self-start"
        />
        {queue.isPending ? (
          <LoadingRegion label="Завантажуємо заявки…" className="flex flex-col gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-40 w-full rounded-popover" />
            ))}
          </LoadingRegion>
        ) : queue.data && items.length === 0 ? (
          <EmptyState align="start" title={EMPTY[tab]} />
        ) : queue.data ? (
          <ul className="flex flex-col gap-3" aria-label={tab === 'waiting' ? 'Заявки на розгляді' : 'Розглянуті заявки'}>
            {items.map((claim) => (
              <ClaimCard key={claim.id} claim={claim} actionable={!decide.isPending} onApprove={onApprove} onReject={setRejecting} />
            ))}
          </ul>
        ) : null}
        {tab === 'waiting' && items.length > 0 ? (
          <p className="text-caption text-muted pointer-fine:hidden">Проведіть карткою праворуч, щоб погодити, ліворуч — щоб відхилити.</p>
        ) : null}
      </PageErrorScope>
      <RejectDialog claim={rejecting} onClose={() => setRejecting(null)} onReject={onReject} />
    </div>
  );
}
