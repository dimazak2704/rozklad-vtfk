import { CalendarPlus, Copy } from 'lucide-react';
import { useState } from 'react';
import { calendarFeedUrl, type IssuedCalendarTokenDto, useCalendarToken, useIssueCalendarToken, useRevokeCalendarToken, webcalUrl } from '@/api/student';
import { Button, ErrorState, notify, Skeleton, buttonClass } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { confirm } from '@/stores/confirm';

/**
 * Subscribe to my timetable in a phone calendar (ICS). The address is a secret shown once, right after it is made;
 * later the card only says it exists and offers a new one (the old one stops working at once) or to switch it off.
 * The feed carries only the timetable, never grades.
 */
export function CalendarCard() {
  const state = useCalendarToken();
  const issue = useIssueCalendarToken();
  const revoke = useRevokeCalendarToken();
  const [issued, setIssued] = useState<IssuedCalendarTokenDto | null>(null);
  const version = state.data?.version ?? null;
  const busy = issue.isPending || revoke.isPending;

  const create = () =>
    issue.mutate(version, {
      onSuccess: (token) => setIssued(token),
      onError: () => notify.error('Не вдалося створити адресу календаря. Спробуйте ще раз.'),
    });
  const disable = () =>
    revoke.mutate(version, {
      onSuccess: () => {
        setIssued(null);
        notify.success('Календар вимкнено: стара адреса більше не працює.');
      },
      onError: () => notify.error('Не вдалося вимкнути календар. Спробуйте ще раз.'),
    });

  // підключену адресу телефон уже тримає: нова чи вимкнена ламає підписку одразу, тож спершу питаємо
  const replace = () =>
    void confirm({
      title: 'Створити нову адресу календаря?',
      description: 'Стара адреса перестане працювати одразу. Календар на телефоні доведеться підключити знову.',
      confirmLabel: 'Створити нову',
      tone: 'danger',
    }).then((yes) => (yes ? create() : undefined));
  const switchOff = () =>
    void confirm({
      title: 'Вимкнути календар?',
      description: 'Адреса перестане працювати одразу, і розклад зникне з календаря на телефоні.',
      confirmLabel: 'Вимкнути',
      tone: 'danger',
    }).then((yes) => (yes ? disable() : undefined));

  const url = issued ? calendarFeedUrl(issued.path) : null;
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      notify.success('Адресу скопійовано.');
    } catch {
      notify.error('Не вдалося скопіювати. Виділіть адресу й скопіюйте вручну.');
    }
  };

  return (
    <section aria-labelledby="calendar-card" className="flex max-w-xl flex-col gap-3 border-t border-separator pt-5">
      <h2 id="calendar-card" className="text-heading text-primary">
        Розклад у календарі телефону
      </h2>
      {state.isPending ? (
        <Skeleton className="h-11 w-56" />
      ) : state.isError ? (
        <ErrorState error={state.error} title="Не вдалося перевірити календар" onRetry={() => void state.refetch()} retrying={state.isFetching} size="sm" />
      ) : url ? (
        <div className="flex flex-col gap-3">
          <p className="text-body text-secondary">Адресу видно лише зараз. Нікому її не пересилайте: за нею відкривається ваш розклад.</p>
          <p className="figures rounded-control bg-sunken px-3 py-2 text-caption text-primary [overflow-wrap:anywhere]" data-testid="calendar-url">
            {url}
          </p>
          <div className="flex flex-wrap gap-2">
            <a href={webcalUrl(url)} className={buttonClass({ variant: 'primary' })}>
              <CalendarPlus aria-hidden="true" className="size-4" />
              Додати в календар
            </a>
            <Button variant="secondary" iconStart={<Copy aria-hidden="true" className="size-4" />} onClick={() => void copy()}>
              Скопіювати адресу
            </Button>
          </div>
        </div>
      ) : state.data?.active ? (
        <div className="flex flex-col gap-3">
          <p className="text-body text-secondary">
            Календар підключено{state.data.issuedAt ? ` ${formatInstant(state.data.issuedAt)}` : ''}. Заміни зʼявляються в ньому самі.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={replace} disabled={busy}>
              Нова адреса
            </Button>
            <Button variant="ghost" onClick={switchOff} disabled={busy}>
              Вимкнути
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-body text-secondary">Пари вашої підгрупи й заміни зʼявляться в Google чи Apple Календарі. Оцінок там немає.</p>
          <Button variant="secondary" className="self-start" iconStart={<CalendarPlus aria-hidden="true" className="size-4" />} onClick={create} disabled={busy}>
            Підключити календар
          </Button>
        </div>
      )}
    </section>
  );
}
