import { useState } from 'react';
import { isApiError } from '@/api/errors';
import { CLAIM_LIMITS, type ClaimDto } from '@/api/rating';
import { Button, Dialog, DialogClose, DialogContent, Field, Textarea } from '@/components/ui';
import { withPoints } from './forecast-model';

interface RejectDialogProps {
  claim: ClaimDto | null;
  onClose: () => void;
  /** Sends the rejection; resolves when the server agreed, rejects with its error. */
  onReject: (claim: ClaimDto, note: string) => Promise<unknown>;
}

/** «Відхилити заявку»: the reason is required (the student reads it), at most 500 characters. */
export function RejectDialog({ claim, onClose, onReject }: RejectDialogProps) {
  return (
    <Dialog open={claim !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {claim ? <RejectBody key={claim.id} claim={claim} onClose={onClose} onReject={onReject} /> : null}
    </Dialog>
  );
}

function RejectBody({ claim, onClose, onReject }: { claim: ClaimDto; onClose: () => void; onReject: RejectDialogProps['onReject'] }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const reason = note.trim();
    if (!reason) {
      setError('Напишіть, чому заявку відхилено: студент побачить цю причину.');
      return;
    }
    setBusy(true);
    try {
      await onReject(claim, reason);
      onClose();
    } catch (failure) {
      setError(isApiError(failure) ? (failure.fieldErrors().note ?? failure.message) : 'Не вдалося відхилити заявку. Спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogContent
      title="Відхилити заявку"
      description={`${claim.student?.shortName ?? 'Студент'}: «${claim.title}», +${withPoints(claim.points)}`}
      size="sm"
      footer={
        <>
          <DialogClose asChild>
            <Button variant="secondary" disabled={busy}>
              Скасувати
            </Button>
          </DialogClose>
          <Button variant="primary" onClick={() => void submit()} loading={busy}>
            Відхилити
          </Button>
        </>
      }
    >
      <Field label="Причина" error={error} required>
        <Textarea
          value={note}
          maxLength={CLAIM_LIMITS.note}
          rows={3}
          placeholder="Не видно, що диплом виданий на ваше імʼя"
          onChange={(event) => {
            setNote(event.target.value);
            setError(null);
          }}
        />
      </Field>
    </DialogContent>
  );
}
