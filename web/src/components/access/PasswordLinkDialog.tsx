import { Check, Copy, Mail } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePasswordLink, type AccessDto } from '@/api/access';
import { Button, Dialog, DialogContent, ErrorState, Input, notify, Skeleton } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { loginName } from './labels';
import { passwordLetterHref } from './password-letter';

interface PasswordLinkDialogProps {
  access: AccessDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Відкрито одразу після «Надати доступ»: заголовок і текст кажуть, що доступ уже є. */
  granted?: boolean;
}

/**
 * «Посилання для пароля»: створює одноразове посилання й показує його один раз (на сервері лише хеш).
 * Попереднє посилання цієї людини перестає діяти, тож з меню рядка воно створюється лише кнопкою, після
 * попередження; одразу після «Надати доступ» скасовувати нічого, і посилання зʼявляється саме. Людина за посиланням ставить пароль і входить з логіном.
 * Сервер листа з посиланням не надсилає: якщо в людини є e-mail, «Написати листа» відкриває поштову
 * програму адміністратора з готовим листом, а надсилає його сам адміністратор.
 */
export function PasswordLinkDialog({ access, open, onOpenChange, granted = false }: PasswordLinkDialogProps) {
  const link = usePasswordLink();
  const { mutate } = link;
  const started = useRef(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (granted && open && !started.current) {
      started.current = true;
      mutate(access.id);
    }
  }, [granted, open, access.id, mutate]);

  // посилання готове: фокус — на нього (воно ж виділене). Кнопка «Створити посилання» зникла разом зі своїм кроком,
  // а після «Надати доступ» фокус чекав на самому вікні
  const field = useRef<HTMLInputElement>(null);
  const url = link.data?.url;
  useEffect(() => {
    if (url) field.current?.focus();
  }, [url]);
  const asking = !granted && !link.data && !link.isError;
  const cancel = useRef<HTMLButtonElement>(null);

  const copy = async () => {
    if (!link.data) return;
    try {
      await navigator.clipboard.writeText(link.data.url);
      setCopied(true);
    } catch {
      setCopied(false);
      // посилання показуємо лише раз: мовчазна кнопка — і людина закриє вікно без нього
      notify.error('Не вдалося скопіювати. Посилання виділено — скопіюйте його вручну.');
      field.current?.focus();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={granted ? 'Доступ надано' : 'Посилання для пароля'}
        size="md"
        // запитання з двома кнопками: фокус — на безпечній, як у вікнах підтвердження, а не на хрестику. Одразу після
        // «Надати доступ» посилання ще вантажиться: фокус — на самому вікні, щоб зайвий Enter його не закрив
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (asking) cancel.current?.focus();
          else (event.currentTarget as HTMLElement | null)?.focus();
        }}
        footer={
          asking ? (
            <>
              <Button ref={cancel} variant="secondary" onClick={() => onOpenChange(false)}>
                Скасувати
              </Button>
              <Button variant="primary" loading={link.isPending} onClick={() => mutate(access.id)}>
                Створити посилання
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Готово
            </Button>
          )
        }
      >
        {asking ? (
          <p className="text-body text-secondary">
            За посиланням <span className="font-[650] wrap-anywhere text-primary">{access.displayName}</span> задасть новий пароль. Якщо ви вже
            надсилали посилання раніше, воно перестане діяти.
          </p>
        ) : link.isError ? (
          <ErrorState error={link.error} align="start" onRetry={() => link.mutate(access.id)} retrying={link.isPending} />
        ) : link.data ? (
          <div className="flex flex-col gap-3">
            {/* wrap-anywhere: довга адреса чи імʼя переносяться посеред слова, шторка на телефоні не ширша за екран */}
            {granted ? (
              <p className="text-body text-secondary">
                {access.email ? (
                  <>
                    Якщо <span className="font-[650] wrap-anywhere text-primary">{access.email}</span> — пошта Google коледжу, людина вже
                    може входити через Google.{' '}
                  </>
                ) : null}
                Щоб входити з паролем, їй потрібне це посилання.
              </p>
            ) : null}
            <p className="text-body text-secondary">
              Надішліть посилання людині: за ним <span className="font-[650] wrap-anywhere text-primary">{access.displayName}</span> задасть пароль
              {access.username ? (
                <>
                  {' '}
                  для логіна <span className="font-[650] wrap-anywhere text-primary">{loginName(access)}</span>
                </>
              ) : (
                ' і вибере логін'
              )}
              . Ми показуємо його лише зараз.
            </p>
            {/* кнопка — поруч із полем, а не всередині: довге посилання обрізається трикрапкою й ніколи не лягає під неї */}
            <div className="flex min-w-0 items-center gap-2">
              <Input
                ref={field}
                aria-label="Посилання для пароля"
                readOnly
                value={link.data.url}
                onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 text-ellipsis font-mono text-body sm:text-ui"
              />
              <Button
                variant="secondary"
                onClick={() => void copy()}
                className="shrink-0"
                iconStart={copied ? <Check aria-hidden="true" className="size-4 text-add" /> : <Copy aria-hidden="true" className="size-4" />}
              >
                {copied ? 'Скопійовано' : 'Копіювати'}
              </Button>
            </div>
            {access.email ? (
              <div className="flex flex-col items-start gap-1">
                <Button asChild variant="secondary" className="ps-2.5">
                  <a href={passwordLetterHref(access, link.data)}>
                    <Mail aria-hidden="true" className="size-4" />
                    Написати листа
                  </a>
                </Button>
                <p className="text-caption wrap-anywhere text-muted">
                  Відкриє вашу пошту з готовим листом на {access.email}. Надсилаєте його ви: сайт сам листа не шле.
                </p>
              </div>
            ) : null}
            <p className="text-caption text-muted">
              Діє до <span className="figures">{formatInstant(link.data.expiresAt)}</span>, спрацює один раз.{granted ? null : ' Попереднє посилання вже не працює.'}
            </p>
          </div>
        ) : (
          <div aria-busy="true" className="flex flex-col gap-3">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-10 w-full" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
