import { Check, Copy, ExternalLink, LogIn } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { BrandMark } from '@/components/shell/Wordmark';
import { Button, buttonClass } from '@/components/ui';
import { androidIntentUrl, externalBrowserUrl, IN_APP_NAME, type InAppBrowserInfo } from '@/lib/inAppBrowser';

interface OpenInBrowserProps {
  /** Detection result; `kind: null` with `fromTelegram` means «maybe inside Telegram». */
  info: InAppBrowserInfo;
  /** The page address to reopen in the browser (typically `window.location.href`). */
  href: string;
  /** «Продовжити тут»: the page goes on as usual (password sign-in works inside Telegram). */
  onContinue: () => void;
  /** Heading of the page under the hint («Вхід до розкладу», «Доступ до кабінету»). */
  title?: string;
}

type CopyState = 'idle' | 'copied' | 'manual';

/**
 * «Відкрийте в браузері» (ROADMAP §5.6): Google не пускає входити з вбудованих вікон Telegram, Instagram і Facebook.
 * Android відкриває сторінку в браузері за intent-посиланням; на iPhone копіюємо посилання й підказуємо меню
 * «Відкрити в Safari». Коли вікно точно вбудоване, головна дія — відкрити в браузері; коли лише посилання прийшло
 * з бота (`?from=tg`), а вікно схоже на звичайне, головна дія — увійти, а підказка лишається поруч.
 */
export function OpenInBrowser({ info, href, onContinue, title = 'Вхід до розкладу' }: OpenInBrowserProps) {
  const certain = info.kind !== null;
  const external = externalBrowserUrl(href);
  const [copy, setCopy] = useState<CopyState>('idle');
  const linkRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const app = info.kind ? IN_APP_NAME[info.kind] : 'Telegram';

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(external);
      setCopy('copied');
    } catch {
      // буфер обміну у вбудованих вікнах часто заборонений: даємо виділене поле, щоб скопіювати вручну
      setCopy('manual');
      requestAnimationFrame(() => linkRef.current?.select());
    }
  };

  const openAction =
    info.os === 'android' ? (
      <a href={androidIntentUrl(href)} className={buttonClass({ variant: certain ? 'primary' : 'secondary', size: 'lg', className: 'w-full' })}>
        <ExternalLink aria-hidden="true" className="size-4" />
        Відкрити в браузері
      </a>
    ) : (
      <Button
        variant={certain ? 'primary' : 'secondary'}
        size="lg"
        className="w-full"
        aria-describedby={hintId}
        iconStart={copy === 'copied' ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
        onClick={() => void copyLink()}
      >
        {copy === 'copied' ? 'Посилання скопійовано' : 'Скопіювати посилання'}
      </Button>
    );

  const continueAction = (
    <Button variant={certain ? 'ghost' : 'primary'} size="lg" className="w-full" iconStart={<LogIn aria-hidden="true" className="size-4" />} onClick={onContinue}>
      {certain ? 'Продовжити тут' : 'Увійти'}
    </Button>
  );

  return (
    <section
      aria-labelledby={`${hintId}-title`}
      className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-5 px-4 py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))]"
    >
      <BrandMark size={40} />
      <div className="flex flex-col gap-2">
        <h1 id={`${hintId}-title`} className="text-title font-semibold text-balance text-primary">
          {certain ? 'Відкрийте в браузері' : title}
        </h1>
        <p className="text-ui text-pretty text-secondary">
          {certain
            ? `${app} відкрив сторінку у своєму вікні, а Google не дозволяє входити з таких вікон.`
            : 'Якщо сторінка відкрилася всередині Telegram, вхід через Google не спрацює — відкрийте її в браузері.'}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        {certain ? openAction : continueAction}
        {certain ? continueAction : openAction}
      </div>

      {info.os === 'android' ? (
        <p id={hintId} className="text-caption text-pretty text-muted">
          Не відкрилося? Натисніть ⋮ угорі праворуч і оберіть «Відкрити в браузері».
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p id={hintId} aria-live="polite" className="text-caption text-pretty text-muted">
            {copy === 'copied'
              ? 'Тепер відкрийте Safari чи інший браузер і вставте посилання в адресний рядок.'
              : 'Або натисніть ⋯ чи «Поділитися» угорі й оберіть «Відкрити в Safari».'}
          </p>
          {copy === 'manual' ? (
            <label className="flex flex-col gap-1 text-caption font-[650] text-primary">
              Скопіюйте посилання вручну
              <input
                ref={linkRef}
                readOnly
                value={external}
                onFocus={(event) => event.currentTarget.select()}
                className="min-h-11 w-full min-w-0 rounded-control border border-control bg-surface px-3 text-ui font-normal text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              />
            </label>
          ) : null}
        </div>
      )}

      {certain ? <p className="text-caption text-pretty text-muted">Вхід за логіном і паролем працює й тут.</p> : null}
    </section>
  );
}
