import { Link } from 'react-router';
import { useTelegramEnabled } from '@/api/meta';
import { curatedGroupsOf, useMe } from '@/api/me';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { PreferencesMatrix } from '@/components/notifications/PreferencesMatrix';
import { PreferencesMatrixMailbox } from '@/components/notifications/PreferencesMatrixMailbox';
import { TelegramConnect } from '@/components/teacher/TelegramConnect';
import { ErrorState, PageHeader, Skeleton } from '@/components/ui';

/**
 * «Сповіщення» кабінету (P-03): матриця «що й куди надсилати» — види рядками, застосунок, Telegram і пошта
 * стовпцями, тихі години й режим «одразу / раз на день». Праворуч (на телефоні — перед матрицею, коротко) мій Telegram:
 * чий акаунт привʼязано, відвʼязати, підключити знову; і адреса для листів з тестовим листом. Без бота (курсова)
 * про Telegram на сторінці ані слова.
 */
export default function MyNotificationsPage() {
  const { isAdmin } = useCurrentUser();
  const me = useMe();
  const telegram = useTelegramEnabled();
  const teacher = me.data?.teacher ?? null;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Сповіщення" size="headline" />
      <div className="grid min-w-0 items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="Що й куди надсилати" className="order-last min-w-0 lg:order-first">
          <PreferencesMatrix
            telegram={telegram}
            curator={curatedGroupsOf(me.data).length > 0}
            footer={
              isAdmin ? (
                <>
                  Журнал листів і стан поштового сервера —{' '}
                  <Link to="/admin/notifications" className="font-[650] text-accent underline-offset-2 hover:underline">
                    у панелі диспетчера
                  </Link>
                  .
                </>
              ) : null
            }
          />
        </section>
        <aside aria-label="Канали" className="flex min-w-0 flex-col gap-10">
          {telegram ? (
            <div aria-label="Telegram" role="group">
              {me.isPending ? (
                <Skeleton className="h-24 w-full rounded-panel" />
              ) : me.isError ? (
                <ErrorState
                  error={me.error}
                  onRetry={() => void me.refetch()}
                  size="sm"
                  title="Не вдалося перевірити Telegram"
                  className="py-0"
                />
              ) : teacher ? (
                <TelegramConnect teacherId={teacher.id} allowUnlink />
              ) : (
                // без викладача Telegram кабінету підключати нікому
                <section aria-labelledby="telegram-none-heading" className="flex flex-col gap-3">
                  <h2 id="telegram-none-heading" className="text-title text-primary">
                    Telegram
                  </h2>
                  <p className="text-ui text-secondary">
                    Запити на заміни в Telegram отримує викладач. Ваш обліковий запис з викладачем не повʼязаний.
                  </p>
                </section>
              )}
            </div>
          ) : null}
          <PreferencesMatrixMailbox />
        </aside>
      </div>
    </div>
  );
}
