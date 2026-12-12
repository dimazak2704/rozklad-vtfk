import { Check, X } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import { evidencePaths, type ClaimDto } from '@/api/rating';
import { Button, StatusText } from '@/components/ui';
import { formatDayMonth } from '@/lib/date';
import { cn } from '@/lib/cn';
import { EvidencePreview } from './EvidencePreview';
import { CLAIM_STATUS, isImage, withPoints } from './forecast-model';

interface ClaimCardProps {
  claim: ClaimDto;
  /** Decisions are possible (a waiting claim and nothing in flight). */
  actionable: boolean;
  onApprove: (claim: ClaimDto) => void;
  onReject: (claim: ClaimDto) => void;
}

/** How far a swipe must go (share of the card width) to count, and the slop before it starts. */
const COMMIT_SHARE = 0.35;
const SLOP_PX = 10;

/**
 * One claim in the curator's queue: who, what, how many points, the evidence. A waiting claim has «Погодити» and
 * «Відхилити»; on a touch screen the card also swipes — right to approve, left to reject (the reason dialog
 * opens). The buttons stay, so the swipe is a shortcut, never the only way. `touch-action: pan-y` keeps vertical
 * scrolling to the browser; the card follows the finger with `transform` only.
 */
export function ClaimCard({ claim, actionable, onApprove, onReject }: ClaimCardProps) {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<'right' | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; width: number; active: boolean } | null>(null);
  const student = claim.student;
  const status = CLAIM_STATUS[claim.status];
  const swipeable = actionable && claim.status === 'SUBMITTED';

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!swipeable || event.pointerType === 'mouse' || (event.target as HTMLElement).closest('button, a')) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, width: event.currentTarget.offsetWidth, active: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const moveX = event.clientX - state.x;
    const moveY = event.clientY - state.y;
    if (!state.active) {
      if (Math.abs(moveY) > SLOP_PX && Math.abs(moveY) > Math.abs(moveX)) {
        drag.current = null; // це прокрутка сторінки
        return;
      }
      if (Math.abs(moveX) < SLOP_PX) return;
      state.active = true;
      setDragging(true);
      // палець може вийти за картку — події все одно йдуть сюди
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    setDx(moveX);
  };
  const onPointerEnd = (event: PointerEvent<HTMLElement>) => {
    const state = drag.current;
    drag.current = null;
    if (!state?.active) return;
    setDragging(false);
    const share = state.width > 0 ? dx / state.width : 0;
    if (event.type === 'pointerup' && share >= COMMIT_SHARE) {
      setLeaving('right');
      setDx(state.width);
      onApprove(claim);
      return;
    }
    setDx(0);
    if (event.type === 'pointerup' && share <= -COMMIT_SHARE) onReject(claim);
  };

  const direction = dx > 0 ? 'approve' : dx < 0 ? 'reject' : null;
  return (
    <li className="relative isolate overflow-hidden rounded-popover" data-testid="claim-card" data-claim-id={claim.id}>
      {/* те, що відкривається під карткою під час свайпу: слово, а не лише колір */}
      {direction ? (
        <div
          aria-hidden="true"
          className={cn(
            'absolute inset-0 -z-10 flex items-center px-5 text-ui font-[650]',
            direction === 'approve' ? 'justify-start bg-add-subtle text-add' : 'justify-end bg-danger-subtle text-danger',
          )}
        >
          {direction === 'approve' ? (
            <span className="flex items-center gap-2">
              <Check className="size-5" /> Погодити
            </span>
          ) : (
            <span className="flex items-center gap-2">
              Відхилити <X className="size-5" />
            </span>
          )}
        </div>
      ) : null}
      <article
        aria-label={`Заявка: ${student?.shortName ?? 'студент'}, ${claim.title}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        style={dx !== 0 ? { transform: `translateX(${dx}px)` } : undefined}
        className={cn(
          'flex flex-col gap-3 border border-default bg-surface p-4 rounded-popover',
          swipeable && 'touch-pan-y',
          dragging ? 'transition-none' : 'transition-transform duration-200 ease-out motion-reduce:transition-none',
          leaving && 'opacity-0 transition-[transform,opacity]',
        )}
      >
        <div className="flex gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-cell text-primary">
              {student ? (
                <>
                  <span className="sm:hidden">{student.shortName}</span>
                  <span className="hidden sm:inline">{student.fullName}</span>
                </>
              ) : (
                'Студент'
              )}
              <span className="text-caption font-[500] text-secondary"> · {claim.group.code}</span>
            </span>
            <span className="text-body text-primary [overflow-wrap:anywhere]">{claim.title}</span>
            <span className="text-caption text-secondary">
              {claim.type.name} · {formatDayMonth(claim.achievedOn)}
            </span>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <span className="figures text-heading text-primary">+{withPoints(claim.points)}</span>
            {claim.evidence && isImage(claim.evidence.contentType) ? (
              <EvidencePreview url={evidencePaths.review(claim.id)} evidence={claim.evidence} title={claim.title} />
            ) : null}
          </div>
        </div>
        {claim.evidence && !isImage(claim.evidence.contentType) ? (
          <EvidencePreview url={evidencePaths.review(claim.id)} evidence={claim.evidence} title={claim.title} className="self-start" />
        ) : claim.evidence ? null : (
          <p className="text-caption text-muted">Без доказу</p>
        )}
        {claim.status === 'SUBMITTED' ? (
          <div className="flex gap-2 max-sm:[&>*]:flex-1">
            <Button variant="secondary" iconStart={<Check aria-hidden="true" className="size-4" />} disabled={!actionable} onClick={() => onApprove(claim)}>
              Погодити
            </Button>
            <Button variant="quiet" iconStart={<X aria-hidden="true" className="size-4" />} disabled={!actionable} onClick={() => onReject(claim)}>
              Відхилити
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <StatusText kind={status.kind}>
              {status.label}
              {claim.decidedBy ? ` · ${claim.decidedBy}` : ''}
            </StatusText>
            {claim.decisionNote ? <p className="text-caption text-secondary">«{claim.decisionNote}»</p> : null}
          </div>
        )}
      </article>
    </li>
  );
}
