import { useState } from 'react';
import { useAccountAvatar, useDeleteAvatar, useSetAvatarVisibility } from '@/api/account-security';
import { Button, ConfirmDialog, ErrorState, notify, Skeleton, Switch } from '@/components/ui';
import { ProfileRow } from './ProfileRows';

export interface AvatarVisibilityProps {
  /** Студентове фото бачать лише його викладачі, куратор і диспетчер (DEC-08); у персоналу — біля імені в системі. */
  student: boolean;
}

/**
 * Рядок «Фото» розділу «Безпека» (P-02): фото береться з облікового запису Google під час входу, людина може
 * його сховати — тоді всі бачать ініціали. Перемикач діє одразу; шапка профілю читає той самий запит, тож фото
 * в ній змінюється на ініціали й назад наживо.
 */
export function AvatarVisibility({ student }: AvatarVisibilityProps) {
  const avatar = useAccountAvatar();
  const setVisibility = useSetAvatarVisibility();
  const remove = useDeleteAvatar();
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (avatar.isPending) {
    return (
      <ProfileRow label="Фото">
        <Skeleton className="h-5 w-64 max-w-full" />
      </ProfileRow>
    );
  }
  if (avatar.isError) {
    return (
      <ProfileRow label="Фото">
        <ErrorState error={avatar.error} onRetry={() => void avatar.refetch()} size="sm" title="Не вдалося перевірити фото" className="py-0" />
      </ProfileRow>
    );
  }

  const data = avatar.data;
  // поки запит у дорозі, перемикач уже показує новий стан, щоб не «відскакував»
  const hidden = setVisibility.isPending && setVisibility.variables ? setVisibility.variables.hidden : data.hidden;
  const audience = student ? 'Ваші викладачі, куратор і диспетчер' : 'Колеги';

  let sentence: string;
  if (!data.hasPhoto) {
    sentence = 'Фото з Google поки немає. Воно зʼявиться після входу через Google, якщо в обліковому записі Google є фото.';
  } else if (hidden) {
    sentence = 'Фото сховане: усі бачать ваші ініціали.';
  } else {
    sentence = `${audience} бачать фото з вашого облікового запису Google.`;
  }

  const toggle = (show: boolean) => {
    setVisibility.mutate(
      { hidden: !show, version: data.version },
      {
        onSuccess: (next) => notify.success(next.hidden ? 'Фото сховано' : 'Фото показується'),
        onError: (error) => notify.error(error, 'Не вдалося змінити фото'),
      },
    );
  };

  return (
    <>
      <ProfileRow
        label="Фото"
        action={
          // перемикач — головне в рядку, тож одразу під реченням; видалення — тихіше, під ним
          <div className="flex flex-col items-stretch gap-1 sm:items-end">
            <Switch
              label="Показувати фото"
              labelPosition="start"
              checked={!hidden}
              disabled={setVisibility.isPending}
              onCheckedChange={toggle}
              className="gap-4"
            />
            {data.hasPhoto ? (
              <Button
                variant="link"
                size="sm"
                className="min-h-11 self-start text-caption sm:min-h-0 sm:self-end"
                onClick={() => setConfirmDelete(true)}
              >
                Видалити збережене фото
              </Button>
            ) : null}
          </div>
        }
      >
        <span className="text-secondary" aria-live="polite">
          {sentence}
        </span>
      </ProfileRow>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        tone="danger"
        title="Видалити збережене фото?"
        description="Система забуде фото з Google, і всі бачитимуть ініціали. Під час наступного входу через Google фото збережеться знову; щоб його не показувати, вимкніть «Показувати фото»."
        confirmLabel="Видалити фото"
        onConfirm={async () => {
          await remove.mutateAsync();
          notify.success('Фото видалено');
        }}
      />
    </>
  );
}
