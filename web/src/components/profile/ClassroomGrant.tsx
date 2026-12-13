import { CircleAlert, CircleCheck, Link2, Unlink } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  classroomReturnUrl,
  readClassroomOutcome,
  useClassroomGrant,
  useDisconnectClassroomGrant,
  useStartClassroomGrant,
  withoutClassroomOutcome,
  type ClassroomGrantDto,
  type ClassroomGrantOutcome,
} from '@/api/classroom-grant';
import { Badge, Button, ErrorState, notify, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { detectInAppBrowser, IN_APP_NAME } from '@/lib/inAppBrowser';
import { confirm } from '@/stores/confirm';
import { ProfileRow } from './ProfileRows';

const LABEL = 'Google Classroom';

/** Що сказати після повернення з Google. Відмови пояснюють, що зробити далі. */
const OUTCOME_TEXT: Record<Exclude<ClassroomGrantOutcome, 'connected'>, string> = {
  denied: 'Підключення скасовано в Google. Нічого не змінилося.',
  consumer:
    'Це особистий обліковий запис Google. Активні класи Google дозволяє лише для облікових записів Google Workspace, тож підключіть корпоративну пошту коледжу.',
  domain: 'Цей обліковий запис Google належить іншій організації. Підключіть корпоративну пошту коледжу.',
  scopes: 'Google не дав доступу до класів і їхніх учасників. Підключіть ще раз і залиште обидві позначки ввімкненими.',
  expired: 'Підключення не завершилося вчасно. Спробуйте ще раз.',
  unavailable: 'Google зараз не відповідає. Спробуйте за кілька хвилин.',
  failed: 'Не вдалося підключити Google Classroom. Спробуйте ще раз.',
};

const GOOGLE_PERMISSIONS = 'https://myaccount.google.com/permissions';

/**
 * Рядок профілю «Google Classroom» (I-01, ROADMAP 3-8c) для викладача й диспетчера: власний дозвіл системі
 * створювати класи Google Classroom для своїх журналів. «Підключити» веде в Google по згоду (classroom.courses і
 * classroom.rosters) і назад сюди з результатом у `?classroom=`; рядок одразу стає «Підключено». Відмову (особиста
 * Gmail, інша організація, зняті позначки) пояснюємо тут же, бо це не збій, а підказка, що робити. «Відключити»
 * відкликає дозвіл і в Google; класи, які вже створено, лишаються. Студентам рядок не показують.
 */
export function ClassroomGrant() {
  const grant = useClassroomGrant();
  const start = useStartClassroomGrant();
  const disconnect = useDisconnectClassroomGrant();
  const inApp = useMemo(() => detectInAppBrowser(), []);
  const [outcome, setOutcome] = useState<ClassroomGrantOutcome | null>(() =>
    typeof window === 'undefined' ? null : readClassroomOutcome(window.location.search),
  );

  // результат приходить в адресі один раз: прибираємо його, щоб оновлення сторінки не показувало його знову
  useEffect(() => {
    if (readClassroomOutcome(window.location.search) === null) return;
    window.history.replaceState(window.history.state, '', withoutClassroomOutcome(window.location.href));
    if (outcome === 'connected') notify.success('Google Classroom підключено');
  }, [outcome]);

  const onConnect = () => {
    setOutcome(null);
    start.mutate(classroomReturnUrl(), {
      onError: (error) => notify.error(error, 'Не вдалося почати підключення Google Classroom'),
    });
  };

  const onDisconnect = async () => {
    const ok = await confirm({
      title: 'Відключити Google Classroom?',
      description:
        'Система більше не зможе створювати класи від вашого імені, і дозвіл буде відкликано в Google. Класи, які вже створено, лишаться в Google Classroom.',
      confirmLabel: 'Відключити',
      cancelLabel: 'Залишити',
      tone: 'danger',
    });
    if (!ok) return;
    setOutcome(null);
    disconnect.mutate(undefined, {
      onSuccess: (result) => {
        if (result.revokedAtGoogle) {
          notify.success('Google Classroom відключено');
        } else {
          notify.warning('Відключено в системі, але Google не відповів', {
            description: `Відкличте доступ вручну: ${GOOGLE_PERMISSIONS}`,
          });
        }
      },
      onError: (error) => notify.error(error, 'Не вдалося відключити Google Classroom'),
    });
  };

  if (grant.isPending) {
    return (
      <ProfileRow label={LABEL}>
        <Skeleton className="h-5 w-64 max-w-full" />
      </ProfileRow>
    );
  }
  if (grant.isError) {
    return (
      <ProfileRow label={LABEL}>
        <ErrorState error={grant.error} onRetry={() => void grant.refetch()} size="sm" title="Не вдалося перевірити Google Classroom" className="py-0" />
      </ProfileRow>
    );
  }

  const data = grant.data;
  const refusal = outcome && outcome !== 'connected' ? OUTCOME_TEXT[outcome] : null;
  // Google не дає входити у вбудованих браузерах застосунків (disallowed_useragent)
  const blockedHere = inApp.kind !== null;
  const canConnect = data.state === 'NOT_CONNECTED' || data.state === 'RECONNECT';

  return (
    <ProfileRow
      label={LABEL}
      action={
        data.state === 'CONNECTED' ? (
          <Button
            variant="secondary"
            iconStart={<Unlink aria-hidden="true" className="size-4" />}
            loading={disconnect.isPending}
            loadingLabel="Відключаємо Google Classroom"
            onClick={() => void onDisconnect()}
          >
            Відключити
          </Button>
        ) : canConnect ? (
          <Button
            variant={data.state === 'RECONNECT' ? 'primary' : 'secondary'}
            iconStart={<Link2 aria-hidden="true" className="size-4" />}
            loading={start.isPending}
            loadingLabel="Відкриваємо Google"
            disabled={blockedHere}
            onClick={onConnect}
          >
            {data.state === 'RECONNECT' ? 'Підключити знову' : 'Підключити'}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-1.5">
        <GrantState data={data} live={outcome === 'connected'} />
        {refusal ? (
          <p role="alert" className="flex items-start gap-2 text-ui text-primary">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
            <span>{refusal}</span>
          </p>
        ) : null}
        {canConnect && blockedHere ? (
          <p className="text-caption text-secondary">
            Google не дозволяє вхід у вбудованому браузері {IN_APP_NAME[inApp.kind ?? 'webview']}. Відкрийте профіль у
            звичайному браузері, щоб підключити Classroom.
          </p>
        ) : null}
      </div>
    </ProfileRow>
  );
}

function GrantState({ data, live }: { data: ClassroomGrantDto; live: boolean }) {
  switch (data.state) {
    case 'CONNECTED':
      return (
        <p role="status" className={cn('flex items-start gap-2 text-ui text-secondary', live && 'anim-word-in')}>
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-add" />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-[650] text-primary">Підключено</span>
              {data.demo ? <Badge tone="neutral">демо-Google</Badge> : null}
            </span>
            {data.googleEmail ? <span className="text-primary [overflow-wrap:anywhere]">{data.googleEmail}</span> : null}
            <span>Класи для ваших журналів створюються одним натисканням на сторінці «Google Classroom».</span>
          </span>
        </p>
      );
    case 'RECONNECT':
      return (
        <p role="status" className="flex items-start gap-2 text-ui text-secondary">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-change" />
          <span className="min-w-0">
            <span className="font-[650] text-primary">Google відкликав доступ{data.googleEmail ? ` для ${data.googleEmail}` : ''}.</span>{' '}
            Підключіть Classroom знову, щоб створювати класи.
          </span>
        </p>
      );
    case 'UNAVAILABLE':
      return <span className="text-secondary">Підключення Google Classroom на цьому сервері не налаштоване. Зверніться до адміністратора.</span>;
    case 'NOT_CONNECTED':
      return (
        <span className="text-secondary">
          Дозвольте системі створювати класи Google Classroom для ваших журналів. Потрібна корпоративна пошта коледжу в Google.
        </span>
      );
  }
}
