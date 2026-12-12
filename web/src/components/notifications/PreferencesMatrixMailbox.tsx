import { CircleAlert, CircleCheck, Mail } from 'lucide-react';
import { useEmailPreferences, useSendTestEmail } from '@/api/email';
import { isApiError } from '@/api/errors';
import { Button, ErrorState, LoadingRegion, notify, Skeleton } from '@/components/ui';
import { addressNote } from './labels';

/**
 * Куди йдуть листи (біля матриці налаштувань): адреса з облікового запису лише для читання, що робити, коли листи
 * на неї не підуть, і тестовий лист. Які саме листи надсилати, вирішує стовпець «Пошта» матриці.
 */
export function PreferencesMatrixMailbox() {
  const prefs = useEmailPreferences();
  const test = useSendTestEmail();

  if (prefs.isPending) {
    return (
      <LoadingRegion label="Перевіряємо адресу для листів…" className="flex flex-col gap-2">
        <Skeleton className="h-6 w-56 max-w-full" />
        <Skeleton className="h-4 w-full" />
      </LoadingRegion>
    );
  }
  if (prefs.isError) {
    return <ErrorState error={prefs.error} size="sm" title="Адресу для листів не завантажено" onRetry={() => void prefs.refetch()} className="py-0" />;
  }

  const data = prefs.data;
  const note = addressNote(data);
  const canTest = note.ok && data.channel.enabled && Boolean(data.address);
  const sendTest = () =>
    test.mutate(undefined, {
      onSuccess: () =>
        notify.success('Тестовий лист у черзі', {
          description: `Він прийде на ${data.address ?? 'вашу адресу'} протягом кількох хвилин. Немає — перевірте папку «Спам».`,
        }),
      onError: (error) =>
        isApiError(error) && error.status === 429
          ? notify.error('Тестових листів забагато: не більше трьох на годину. Спробуйте пізніше.')
          : notify.error(error, 'Не вдалося надіслати тестовий лист'),
    });

  return (
    <section aria-labelledby="mailbox-heading" className="flex flex-col gap-2">
      <h2 id="mailbox-heading" className="text-title text-primary">
        Пошта
      </h2>
      <p className="flex min-w-0 items-center gap-2">
        <Mail aria-hidden="true" className="size-5 shrink-0 text-muted" />
        <span className="min-w-0 text-body font-[650] break-all text-primary">{data.address ?? 'Адреси немає'}</span>
      </p>
      <p className="flex items-start gap-2 text-ui text-secondary">
        {note.ok ? (
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-add" />
        ) : (
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-change" />
        )}
        <span>{note.text}</span>
      </p>
      {data.address ? <p className="text-caption text-muted">Змінити адресу може лише навчальна частина.</p> : null}
      {canTest ? (
        <div className="pt-1">
          <Button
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
    </section>
  );
}
