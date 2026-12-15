import { Link, useSearchParams } from 'react-router';
import { useEmailStatus } from '@/api/email';
import { EmailLog } from '@/components/notifications/EmailLog';
import { EmailPreferences } from '@/components/notifications/EmailPreferences';
import { EmailStatusLine } from '@/components/notifications/EmailStatusLine';
import { EMAIL_LOG_PARAMS } from '@/components/notifications/labels';
import { MailServerCard } from '@/components/notifications/MailServerCard';
import { PageHeader, Panel, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { useCurrentUser } from '@/auth/useCurrentUser';

type Section = 'mine' | 'log';

/**
 * Сповіщення на пошту для диспетчера: під заголовком — чи йдуть листи; «Мої листи» — перемикачі
 * (диспетчерські й, якщо обліковий запис повʼязаний з викладачем, про мої заміни) з поштовим сервером
 * і останніми листами праворуч; «Журнал листів» — усі листи з фільтрами в адресі.
 * Диспетчер змінює тут лише свої листи (як і адміністратор); журнал і поштовий сервер — лише для читання для обох.
 */
export default function NotificationsPage() {
  const status = useEmailStatus();
  // адресу змінюють у «Доступах», а там змінює лише адміністратор
  const { canManageSystem } = useCurrentUser();
  const [params, setParams] = useSearchParams();
  const section: Section = params.get('tab') === 'log' ? 'log' : 'mine';

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Сповіщення" meta={<EmailStatusLine compact status={status.data} loading={status.isPending} failed={status.isError} />} />

      <Tabs
        value={section}
        onValueChange={(value) =>
          setParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              if (value === 'log') next.set('tab', 'log');
              else {
                // фільтри журналу належать журналу: «Мої листи» без хвоста ?status=…
                next.delete('tab');
                for (const key of EMAIL_LOG_PARAMS) next.delete(key);
              }
              return next;
            },
            { replace: true },
          )
        }
      >
        <TabsList aria-label="Розділи сповіщень">
          <TabsTrigger value="mine">Мої листи</TabsTrigger>
          <TabsTrigger value="log">Журнал листів</TabsTrigger>
        </TabsList>
        <TabsContent value="mine">
          {/* як «Сповіщення» в кабінеті: перемикачі ліворуч, довідка вузькою колонкою праворуч; на телефоні — під ними */}
          <div className="grid max-w-[76rem] items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Panel>
              <EmailPreferences
                audiences={['ADMIN', 'TEACHER']}
                addressHint={
                  <>
                    {canManageSystem ? 'Адресу змінюють у' : 'Адресу змінює адміністратор у'}{' '}
                    <Link to="/admin/access" className="font-[650] text-accent underline-offset-2 hover-fine:underline">
                      «Доступах»
                    </Link>
                    .
                  </>
                }
              />
            </Panel>
            <MailServerCard />
          </div>
        </TabsContent>
        <TabsContent value="log">
          <Panel>
            <EmailLog />
          </Panel>
        </TabsContent>
      </Tabs>
    </div>
  );
}
