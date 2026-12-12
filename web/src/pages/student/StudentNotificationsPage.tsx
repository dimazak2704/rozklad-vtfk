import { Link } from 'react-router';
import { useTelegramEnabled } from '@/api/meta';
import { ACTIVE_ROUTES } from '@/app/routes';
import { PreferencesMatrix } from '@/components/notifications/PreferencesMatrix';
import { PageHeader } from '@/components/ui';

/** Профіль студента, де підключають Telegram (його додає інший лейн; без нього рядка-посилання немає). */
function profilePath(): string | null {
  return ACTIVE_ROUTES.some((route) => route.path === '/s/profile') ? '/s/profile' : null;
}

/**
 * «Сповіщення» студента (P-03): що надсилати про оцінки, заміни, контрольні періоди, борги й рейтинг — у застосунок
 * і в особистий чат Telegram, одразу чи раз на день, і тихі години. Пошти в студента немає.
 */
export default function StudentNotificationsPage() {
  const telegram = useTelegramEnabled();
  const profile = profilePath();
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader title="Сповіщення" size="headline" />
      <PreferencesMatrix
        telegram={telegram}
        curator={false}
        footer={
          telegram && profile ? (
            <>
              Telegram надсилає лише в особистий чат з ботом. Підключити його можна{' '}
              <Link to={profile} className="font-[650] text-accent underline-offset-2 hover:underline">
                у профілі
              </Link>
              .
            </>
          ) : telegram ? (
            'Telegram надсилає лише в особистий чат з ботом, ніколи в чат групи.'
          ) : null
        }
      />
    </div>
  );
}
