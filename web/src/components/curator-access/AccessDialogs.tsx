import { Copy, Printer, Share2 } from 'lucide-react';
import { claimUrl, type IssuedClaimDto } from '@/api/claims';
import type { GroupAccessDto } from '@/api/curator-access';
import { ClaimSlip, ClaimSlipPrintSheet } from '@/components/claims/ClaimSlip';
import { Button, Dialog, DialogContent, notify } from '@/components/ui';
import { reminderText } from './access-model';

async function copy(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify.success(done);
  } catch {
    notify.error('Не вдалося скопіювати. Виділіть текст і скопіюйте вручну.');
  }
}

/** На телефоні є системне «Поділитися»: туди й надсилаємо текст (Telegram, Viber, пошта). */
function canShareText(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/**
 * Листок з кодом одразу після видачі: той самий, що друкує адміністратор (`ClaimSlip`). Сам код показано лише тут:
 * сервер зберігає тільки його хеш, тож після закриття листок можна отримати лише з новим кодом.
 */
export function IssuedCodeDialog({ claim, onClose }: { claim: IssuedClaimDto | null; onClose: () => void }) {
  return (
    <Dialog open={claim !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {claim ? (
        <DialogContent
          title="Код доступу створено"
          description="Надрукуйте листок або надішліть посилання самому студентові особисто. Після закриття код більше не показуватиметься."
          size="md"
          footer={
            <>
              <Button
                variant="secondary"
                iconStart={<Copy aria-hidden="true" className="size-4" />}
                onClick={() => void copy(claimUrl(claim.code), 'Посилання скопійовано')}
              >
                Скопіювати посилання
              </Button>
              <Button variant="primary" iconStart={<Printer aria-hidden="true" className="size-4" />} onClick={() => window.print()}>
                Друкувати листок
              </Button>
            </>
          }
        >
          <ClaimSlip claim={claim} />
          <ClaimSlipPrintSheet claim={claim} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

/**
 * «Нагадати»: готовий текст для чату групи без жодного імені (лише скільки ще не входили) — куратор надсилає його
 * сам, як звик, у чат групи. Персональні дані в групові чати не потрапляють (DEC-37).
 */
export function ReminderDialog({
  data,
  open,
  onOpenChange,
  telegramOn,
}: {
  data: GroupAccessDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  telegramOn: boolean;
}) {
  const text = reminderText(data, window.location.origin, telegramOn);
  const share = async () => {
    try {
      await navigator.share({ text });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      await copy(text, 'Текст скопійовано');
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Нагадування для групи"
        description="Надішліть цей текст у чат групи. Імен у ньому немає — лише скільки студентів ще не входили."
        size="md"
        footer={
          canShareText() ? (
            <>
              <Button variant="secondary" iconStart={<Copy aria-hidden="true" className="size-4" />} onClick={() => void copy(text, 'Текст скопійовано')}>
                Скопіювати
              </Button>
              <Button variant="primary" iconStart={<Share2 aria-hidden="true" className="size-4" />} onClick={() => void share()}>
                Поділитися
              </Button>
            </>
          ) : (
            <Button variant="primary" iconStart={<Copy aria-hidden="true" className="size-4" />} onClick={() => void copy(text, 'Текст скопійовано')}>
              Скопіювати текст
            </Button>
          )
        }
      >
        <p className="rounded-control border border-default bg-sunken px-4 py-3 text-body whitespace-pre-line text-pretty text-primary">{text}</p>
      </DialogContent>
    </Dialog>
  );
}
