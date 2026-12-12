import { KeyRound, LogOut } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useOwnPasswordInfo, type OwnPasswordStatus } from '@/api/account';
import { Button, ErrorState, Skeleton } from '@/components/ui';
import { AvatarVisibility } from './AvatarVisibility';
import { ClassroomGrant } from './ClassroomGrant';
import { ProfileRow, ProfileSection } from './ProfileRows';
import { SessionsList } from './SessionsList';

// форма пароля (zod, react-hook-form) — окрема частина коду, лише після натискання
const ChangePasswordDialog = lazy(() => import('@/components/shell/ChangePasswordDialog').then((m) => ({ default: m.ChangePasswordDialog })));

const PASSWORD_TEXT: Record<OwnPasswordStatus, string> = {
  CHANGEABLE: 'Пароль встановлено. Увійти можна й через Google.',
  NO_PASSWORD: 'Вхід лише через Google. Пароль можна додати як запасний спосіб.',
  DEMO: 'Спільний демо-доступ: пароль тут не змінюється.',
};

export interface SecuritySectionProps {
  /** Персонал (викладач, диспетчер) має пароль; студент входить лише через Google (DEC-07). */
  staff: boolean;
  username: string;
  onSignOut: () => void;
}

/**
 * «Безпека»: як людина входить і вихід. Персонал змінює чи встановлює пароль у тому самому вікні, що й з меню
 * облікового запису; студентові пароля не треба — лише Google. Далі фото з Google і перемикач «Показувати фото»,
 * пристрої, де обліковий запис увійшов, з «Вийти на інших пристроях», і вихід на цьому пристрої.
 */
export function SecuritySection({ staff, username, onSignOut }: SecuritySectionProps) {
  const password = useOwnPasswordInfo(staff);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  if (open && !mounted) setMounted(true);
  const status = password.data?.status;

  return (
    <ProfileSection title="Безпека">
      {staff ? (
        <ProfileRow
          label="Пароль"
          action={
            status && status !== 'DEMO' ? (
              <Button variant="secondary" iconStart={<KeyRound aria-hidden="true" className="size-4" />} onClick={() => setOpen(true)}>
                {status === 'NO_PASSWORD' ? 'Встановити пароль' : 'Змінити пароль'}
              </Button>
            ) : null
          }
        >
          {password.isPending ? (
            <Skeleton className="h-5 w-56 max-w-full" />
          ) : password.isError ? (
            <ErrorState error={password.error} onRetry={() => void password.refetch()} size="sm" title="Не вдалося перевірити пароль" className="py-0" />
          ) : (
            <span className="text-secondary">{status ? PASSWORD_TEXT[status] : null}</span>
          )}
        </ProfileRow>
      ) : (
        <ProfileRow label="Вхід">
          <span className="text-secondary">Через Google з адресою, яку знає коледж. Пароля в кабінеті студента немає.</span>
        </ProfileRow>
      )}
      <AvatarVisibility student={!staff} />
      {staff ? <ClassroomGrant /> : null}
      <SessionsList />
      <ProfileRow
        label="Цей пристрій"
        action={
          <Button variant="secondary" iconStart={<LogOut aria-hidden="true" className="size-4" />} onClick={onSignOut}>
            Вийти
          </Button>
        }
      >
        <span className="text-secondary">Після виходу на цьому пристрої знову знадобиться вхід.</span>
      </ProfileRow>
      {staff && mounted ? (
        <Suspense fallback={null}>
          <ChangePasswordDialog open={open} onOpenChange={setOpen} username={username || undefined} />
        </Suspense>
      ) : null}
    </ProfileSection>
  );
}
