import { CircleAlert, CircleCheck, HelpCircle, Info, Mail } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useEmailPreferences, useSendTestEmail, useUpdateEmailPreferences } from '@/api/email';
import { isApiError } from '@/api/errors';
import { useTelegramEnabled } from '@/api/meta';
import type { EmailAudience, EmailKindSettingDto, EmailPreferencesDto } from '@/api/types';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { OfflineState } from '@/components/admin-daily/OfflineState';
import { Button, ErrorState, LoadingRegion, notify, Skeleton, Switch } from '@/components/ui';
import { addressNote, emailKindText } from './labels';

const GROUP_TITLE: Record<EmailAudience, string> = {
  TEACHER: 'Про мої заміни',
  ADMIN: 'Для диспетчера',
};

/** Скільки видів листів зазвичай у групі (`EmailKind` у notification) — для висоти заготовки. */
const TYPICAL_KINDS: Record<EmailAudience, number> = { TEACHER: 6, ADMIN: 7 };

export interface EmailPreferencesProps {
  /** Які групи листів показати і в якому порядку (кабінет — лише свої заміни). */
  audiences: readonly EmailAudience[];
  /** Що сказати, коли жодного виду листів для цих груп немає (наприклад, обліковий запис без викладача). */
  emptyNote?: ReactNode;
  /** Рядок під списком: де налаштувати інші листи. */
  footer?: ReactNode;
  /** Хто змінює адресу. Типово — «Змінити адресу може лише навчальна частина.» (кабінет викладача). */
  addressHint?: ReactNode;
}

/**
 * Мої листи на пошту: адреса (лише для читання) і що робити, якщо листи на неї не підуть; загальний
 * перемикач; по перемикачу на кожен вид листів з одним реченням, коли він приходить. Перемикачі діють
 * одразу — кнопки «Зберегти» немає. Telegram (коли бот працює) ці налаштування не змінюють.
 */
export function EmailPreferences({ audiences, emptyNote, footer, addressHint }: EmailPreferencesProps) {
  const prefs = useEmailPreferences();
  const { isOffice, isTeacher } = useCurrentUser();

  if (waitsForNetwork(prefs)) {
    return <OfflineState description="Налаштування листів ще не завантажені. Вони зʼявляться самі, щойно відновиться звʼязок." />;
  }
  if (prefs.isPending) {
    // викладацькі листи серед диспетчерських сервер віддає лише тому, хто сам викладає
    return <PreferencesSkeleton audiences={audiences.filter((audience) => audience !== 'TEACHER' || isTeacher || !isOffice)} />;
  }
  if (prefs.isLoadingError) {
    return (
      <ErrorState
        error={prefs.error}
        title="Налаштування листів не завантажено"
        onRetry={() => void prefs.refetch()}
        retrying={prefs.isFetching}
      />
    );
  }
  return <EmailPreferencesForm prefs={prefs.data} audiences={audiences} emptyNote={emptyNote} footer={footer} addressHint={addressHint} />;
}

/**
 * Заготовка тієї ж будови й приблизно тієї ж висоти, що й готова форма. На телефоні під формою стоять поштовий сервер
 * і «Не надіслано»: коротка заготовка відсувала їх на екран униз саме тоді, коли людина тягнулася до посилання.
 */
function PreferencesSkeleton({ audiences }: { audiences: readonly EmailAudience[] }) {
  return (
    <LoadingRegion label="Завантажуємо налаштування листів…" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-64 max-w-full" />
        <Skeleton className="h-10 w-56 max-w-full sm:h-5" />
        <Skeleton className="h-4 w-72 max-w-full" />
        <Skeleton className="mt-1 h-11 w-48 max-w-full rounded-control sm:hidden" />
      </div>
      <Skeleton className="h-[5.875rem] w-full rounded-panel sm:h-[4.25rem]" />
      {audiences.map((audience) => (
        <div key={audience} className="flex flex-col gap-1">
          <div className="flex h-18 items-start sm:h-8 sm:items-center">
            <Skeleton className="h-6 w-40" />
          </div>
          <div className="flex flex-col divide-y divide-[var(--border-color-separator)]">
            {Array.from({ length: TYPICAL_KINDS[audience] }, (_, index) => (
              <div key={index} className="flex h-[3.125rem] items-center justify-between gap-3 sm:h-[2.875rem]">
                <Skeleton className={index % 2 === 0 ? 'h-5 w-3/5' : 'h-5 w-2/5'} />
                <Skeleton className="h-6 w-10 shrink-0 rounded-full" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </LoadingRegion>
  );
}

function EmailPreferencesForm({ prefs, audiences, emptyNote, footer, addressHint }: EmailPreferencesProps & { prefs: EmailPreferencesDto }) {
  const [explanations, setExplanations] = useState<Partial<Record<EmailAudience, boolean>>>({});
  const update = useUpdateEmailPreferences();
  const telegram = useTelegramEnabled();
  const channelOff = !prefs.channel.enabled;
  const groups = audiences
    .map((audience) => ({ audience, kinds: prefs.kinds.filter((k) => k.audience === audience) }))
    .filter((group) => group.kinds.length > 0);

  const toggleAll = (enabled: boolean) => update.mutate({ enabled });
  const toggleKind = (setting: EmailKindSettingDto, enabled: boolean) => update.mutate({ kind: setting.kind, enabled });

  return (
    <div className="flex flex-col gap-6">
      <AddressBlock prefs={prefs} hint={addressHint} />

      {channelOff ? (
        <p role="status" className="flex items-start gap-2 rounded-control bg-sunken px-3 py-2.5 text-ui text-secondary">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
          <span>
            Сервер поки не надсилає листи{prefs.channel.reason ? `: ${prefs.channel.reason}` : ': пошту на ньому не налаштовано'}.
            Перемикачі запрацюють, щойно пошту підключать.
          </span>
        </p>
      ) : null}

      {groups.length === 0 ? (
        <p className="text-ui text-secondary">{emptyNote ?? 'Листів, які можна налаштувати, для вашого облікового запису немає.'}</p>
      ) : (
        <>
          <div className="rounded-panel bg-today-wash px-4 py-2">
            <Switch
              labelPosition="start"
              label={<span className="font-[650]">Надсилати листи на пошту</span>}
              description="Листи безпеки приходять завжди."
              checked={prefs.enabled}
              disabled={channelOff}
              onCheckedChange={toggleAll}
            />
          </div>

          {groups.map((group) => (
            <section key={group.audience} aria-labelledby={`email-group-${group.audience}`} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <h3 id={`email-group-${group.audience}`} className="text-heading font-bold text-primary">
                  {GROUP_TITLE[group.audience]}
                </h3>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={Boolean(explanations[group.audience])}
                  aria-controls={`email-settings-${group.audience}`}
                  onClick={() => setExplanations((previous) => ({ ...previous, [group.audience]: !previous[group.audience] }))}
                  iconStart={<HelpCircle className="size-4" aria-hidden="true" />}
                >
                  {explanations[group.audience] ? 'Сховати описи' : 'Показати описи'}
                </Button>
              </div>
              <ul id={`email-settings-${group.audience}`} className="flex flex-col divide-y divide-[var(--border-color-separator)]">
                {group.kinds.map((setting) => {
                  const text = emailKindText(setting.kind, setting);
                  // лист безпеки не вимикається: замість сірого перемикача — слово «Завжди»
                  if (!setting.switchable) {
                    return (
                      <li key={setting.kind} className="flex items-start justify-between gap-3 py-3 sm:py-2.5">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-ui text-primary">{text.label}</span>
                          <p className="text-caption text-muted">{text.description}</p>
                        </div>
                        <span className="shrink-0 text-caption font-[650] text-secondary">Завжди</span>
                      </li>
                    );
                  }
                  return (
                    <li key={setting.kind}>
                      <Switch
                        labelPosition="start"
                        label={text.label}
                        description={<span className={explanations[group.audience] ? undefined : 'sr-only'}>{text.description}</span>}
                        // загальний перемикач вимкнено — вибір за видами лишається видно, лише недоступним
                        checked={setting.enabled}
                        disabled={channelOff || !prefs.enabled}
                        onCheckedChange={(enabled) => toggleKind(setting, enabled)}
                        className="-mx-2 rounded-control px-2 py-3 transition-colors hover-fine:bg-hover sm:py-2.5"
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {!prefs.enabled && !channelOff ? (
            <p className="-mt-3 text-caption text-muted">Листи вимкнено, вибір за видами збережено.</p>
          ) : null}
        </>
      )}

      {telegram || footer ? (
        <p className="text-caption text-muted">
          {telegram ? 'Telegram працює як і раніше: ці перемикачі стосуються лише пошти.' : null}
          {telegram && footer ? ' ' : null}
          {footer}
        </p>
      ) : null}
    </div>
  );
}

/** Адреса — лише для читання: її бере сервер з облікового запису, змінити може навчальна частина. */
function AddressBlock({ prefs, hint }: { prefs: EmailPreferencesDto; hint?: ReactNode }) {
  const note = addressNote(prefs);
  const test = useSendTestEmail();
  const canTest = note.ok && prefs.channel.enabled && Boolean(prefs.address);

  const sendTest = () =>
    test.mutate(undefined, {
      onSuccess: () =>
        notify.success('Тестовий лист у черзі', {
          description: `Він прийде на ${prefs.address ?? 'вашу адресу'} протягом кількох хвилин. Немає — перевірте папку «Спам».`,
        }),
      onError: (error) =>
        isApiError(error) && error.status === 429
          ? notify.error('Тестових листів забагато: не більше трьох на годину. Спробуйте пізніше.')
          : notify.error(error, 'Не вдалося надіслати тестовий лист'),
    });

  return (
    <div className="grid items-start gap-x-5 gap-y-2 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-center gap-2">
        <Mail aria-hidden="true" className="size-5 shrink-0 text-muted" />
        {prefs.address ? (
          <span className="min-w-0 text-body font-[650] break-all text-primary" aria-label={`Адреса для листів: ${prefs.address}`}>
            {prefs.address}
          </span>
        ) : (
          <span className="text-body font-[650] text-primary">Адреси немає</span>
        )}
      </div>
      <p className="col-start-1 flex items-start gap-2 text-ui text-secondary">
        {note.ok ? (
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-add" />
        ) : (
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-change" />
        )}
        <span>{note.text}</span>
      </p>
      {prefs.address ? <p className="col-start-1 text-caption text-muted">{hint ?? 'Змінити адресу може лише навчальна частина.'}</p> : null}
      {canTest ? (
        <div className="pt-1 sm:col-start-2 sm:row-span-3 sm:row-start-1 sm:pt-0">
          <Button
            size="sm"
            variant="secondary"
            iconStart={<Mail aria-hidden="true" className="size-4" />}
            loading={test.isPending}
            loadingLabel="Надсилаємо тестовий лист"
            onClick={sendTest}
          >
            Надіслати тестовий лист
          </Button>
        </div>
      ) : null}
    </div>
  );
}
