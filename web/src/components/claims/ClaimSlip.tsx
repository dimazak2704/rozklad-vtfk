import { createPortal } from 'react-dom';
import { claimUrl, type IssuedClaimDto } from '@/api/claims';
import { QrCode } from '@/components/public/QrCode';
import { BrandMark } from '@/components/shell/Wordmark';
import { cn } from '@/lib/cn';
import { formatInstant } from '@/lib/date';

interface ClaimSlipProps {
  claim: IssuedClaimDto;
  /** Адреса сайту для QR і підказки «без камери» (типово — поточне походження). */
  origin?: string;
  /** `print` — розміри в міліметрах для аркуша A4. */
  variant?: 'screen' | 'print';
}

/**
 * Листок студенту: хто, група, QR на `/claim#КОД`, три кроки і сам код великими цифрами. Завжди світлий
 * «острівець» (DESIGN §12), бо його друкують і сканують.
 */
export function ClaimSlip({ claim, origin = window.location.origin, variant = 'screen' }: ClaimSlipProps) {
  const print = variant === 'print';
  const site = origin.replace(/^https?:\/\//, '');
  return (
    <article
      data-theme="light"
      aria-label={`Листок з кодом доступу для ${claim.studentName}`}
      className={cn(
        'flex flex-col bg-surface text-primary',
        print ? 'gap-[7mm] border border-dashed border-strong p-[10mm]' : 'gap-5 rounded-panel border border-default p-5 sm:p-7',
      )}
    >
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className={cn('text-secondary', print ? 'text-[12pt]' : 'text-ui')}>Вхід до кабінету студента</p>
          <p className={cn('font-semibold text-balance', print ? 'text-[22pt] leading-tight' : 'text-title')}>{claim.studentName}</p>
          <p className={cn('text-secondary', print ? 'text-[13pt]' : 'text-body')}>
            Група <span className="figures font-[650] text-primary">{claim.groupCode}</span>
          </p>
        </div>
        <BrandMark size={print ? 44 : 32} className="shrink-0" />
      </header>

      <div className={cn('flex gap-5', print ? 'items-center gap-[8mm]' : 'flex-col items-start sm:flex-row sm:items-center')}>
        <div className="shrink-0 rounded-control border border-default bg-surface p-2">
          <QrCode
            value={claimUrl(claim.code, origin)}
            size={print ? 190 : 148}
            level="M"
            marginSize={0}
            bgColor="transparent"
            fgColor="currentColor"
            title="QR-код: відкриває вхід за цим кодом"
            role="img"
          />
        </div>
        <ol className={cn('flex list-decimal flex-col gap-1.5 ps-5 text-secondary marker:text-muted', print ? 'text-[12pt]' : 'text-ui')}>
          <li>Наведіть камеру телефона на QR-код.</li>
          <li>Перевірте своє імʼя й натисніть «Так, увійти через Google».</li>
          <li>Увійдіть корпоративною поштою коледжу.</li>
          <li className="list-none text-muted">
            Без камери: відкрийте <span className="font-[650] break-all text-primary">{site}/claim</span> і введіть код.
          </li>
        </ol>
      </div>

      <div className="flex flex-col gap-1 border-t border-default pt-4">
        <p className={cn('text-secondary', print ? 'text-[11pt]' : 'text-caption')}>Код</p>
        <p
          className={cn('figures leading-none font-bold tracking-[0.08em] whitespace-nowrap', print ? 'text-[34pt]' : 'text-[clamp(1.75rem,8vw,2.5rem)]')}
          aria-label={`Код ${claim.formattedCode.split('').join(' ')}`}
        >
          {claim.formattedCode}
        </p>
        <p className={cn('mt-2 text-secondary', print ? 'text-[11pt]' : 'text-caption')}>
          Діє до <span className="figures">{formatInstant(claim.expiresAt)}</span>. Код одноразовий: не показуйте й не пересилайте його
          іншим.
        </p>
      </div>
    </article>
  );
}

/** Аркуш A4 для друку: на екрані прихований, під час друку видно лише його (print.css, `print-sheet--door`). */
export function ClaimSlipPrintSheet({ claim }: { claim: IssuedClaimDto }) {
  return createPortal(
    <div data-theme="light" className="print-sheet print-sheet--door bg-surface" aria-hidden="true">
      <ClaimSlip claim={claim} variant="print" />
      <p className="mt-[4mm] text-[9pt] text-muted">Відріжте листок по пунктиру й віддайте студентові особисто.</p>
    </div>,
    document.body,
  );
}
