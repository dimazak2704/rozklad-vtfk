import { evidencePaths, type ClaimDto } from '@/api/rating';
import { EmptyState, StatusText } from '@/components/ui';
import { formatDayMonth } from '@/lib/date';
import { EvidencePreview } from './EvidencePreview';
import { CLAIM_STATUS, isImage, withPoints } from './forecast-model';

/** The student's claims, newest first: what, when, how many points, where it stands and the curator's word. */
export function MyClaims({ items }: { items: readonly ClaimDto[] }) {
  if (items.length === 0) {
    return (
      <EmptyState
        align="start"
        size="sm"
        title="Заявок ще немає."
        description="Олімпіада, конференція чи змагання — подайте заявку, і куратор розгляне її."
      />
    );
  }
  return (
    <ul className="flex flex-col" aria-label="Мої заявки">
      {items.map((claim) => (
        <ClaimRow key={claim.id} claim={claim} />
      ))}
    </ul>
  );
}

function ClaimRow({ claim }: { claim: ClaimDto }) {
  const status = CLAIM_STATUS[claim.status];
  return (
    <li className="flex gap-3 border-t border-separator py-3 first:border-t-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-cell text-primary [overflow-wrap:anywhere]">{claim.title}</span>
        <span className="text-caption text-secondary">
          {claim.type.name} · {formatDayMonth(claim.achievedOn)}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusText kind={status.kind}>{status.label}</StatusText>
          <span className={`figures text-ui ${claim.status === 'REJECTED' ? 'text-muted line-through' : 'text-primary'}`}>+{withPoints(claim.points)}</span>
        </span>
        {claim.status === 'REJECTED' && claim.decisionNote ? (
          <p className="border-s-2 border-separator ps-3 text-caption text-secondary">
            <span className="sr-only">Причина: </span>«{claim.decisionNote}»{claim.decidedBy ? ` — ${claim.decidedBy}` : ''}
          </p>
        ) : claim.status === 'APPROVED' && claim.decidedBy ? (
          <p className="text-caption text-secondary">
            Рішення: {claim.decidedBy}
            {claim.decisionNote ? `: «${claim.decisionNote}»` : ''}
          </p>
        ) : null}
        {claim.evidence && !isImage(claim.evidence.contentType) ? (
          <EvidencePreview url={evidencePaths.mine(claim.id)} evidence={claim.evidence} title={claim.title} className="mt-1 self-start" />
        ) : null}
      </div>
      {claim.evidence && isImage(claim.evidence.contentType) ? (
        <EvidencePreview url={evidencePaths.mine(claim.id)} evidence={claim.evidence} title={claim.title} className="self-start" />
      ) : null}
    </li>
  );
}
