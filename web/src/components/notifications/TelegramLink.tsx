import { CircleCheck, Send, Unlink } from 'lucide-react';
import { useId } from 'react';
import {
  isTelegramAccountState,
  useCreateMyTelegramCode,
  useMyTelegram,
  type MyTelegramBindingDto,
  type MyTelegramDto,
  type TelegramAudience,
} from '@/api/my-telegram';
import { useUnlinkMyBinding } from '@/api/telegram';
import type { Uuid } from '@/api/types';
import { Button, buttonClass, ErrorState, notify, Skeleton } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { cn } from '@/lib/cn';
import { durationLabel } from '@/lib/labels';
import { confirm } from '@/stores/confirm';
import { QrPlate } from '../public/QrPlate';
import { TELEGRAM_BOT_HANDLE } from '../public/telegram';

/** Тексти, що залежать від того, чий це Telegram: викладачу бот надсилає запити на заміну, студенту — особисте. */
const COPY: Record<
  TelegramAudience,
  { invite: (bot: string) => string; what: string; unlinkDescription: string; codeError: string }
> = {
  TEACHER: {
    invite: (bot) => `Підключіть бота ${bot}: запити на заміну приходитимуть у Telegram, а відповісти можна однією кнопкою.`,
    what: 'Запити на заміну приходять у бот, відповісти можна однією кнопкою.',
    unlinkDescription: 'Бот більше не надсилатиме вам запити на заміни в Telegram. Листи на пошту лишаться.',
    codeError: 'Не вдалося отримати посилання для Telegram',
  },
  STUDENT: {
    invite: (bot) => `Підключіть бота ${bot}: нові оцінки, пропуски й заміни приходитимуть лише в особистий чат.`,
    what: 'Оцінки, пропуски й заміни приходять в особистий чат з ботом.',
    unlinkDescription: 'Бот більше не надсилатиме вам оцінки й заміни. У кабінеті все лишиться.',
    codeError: 'Не вдалося отримати посилання для Telegram',
  },
};

/** «@bot» із відповіді сервера (бот стенда може відрізнятися від бота збірки), інакше — зі збірки. */
function botHandle(status: MyTelegramDto | undefined): string {
  return status?.botUsername ? `@${status.botUsername}` : TELEGRAM_BOT_HANDLE;
}

interface LinkedProps {
  audience: TelegramAudience;
  binding: MyTelegramBindingDto | null;
  /** Щойно підключено наживо (людина натиснула Start у Telegram, поки сторінка була відкрита). */
  live: boolean;
  onUnlinked: () => void;
}

/**
 * Привʼязаний Telegram зі змогою відвʼязати його: чий акаунт і який чат, щоб людина впізнала свій телефон,
 * і «Відвʼязати» з підтвердженням. Після відвʼязки картка знову пропонує підключити бота.
 */
function LinkedTelegram({ audience, binding, live, onUnlinked }: LinkedProps) {
  const unlink = useUnlinkMyBinding();
  const onUnlink = async () => {
    const ok = await confirm({
      title: 'Відвʼязати Telegram?',
      description: COPY[audience].unlinkDescription,
      confirmLabel: 'Відвʼязати',
      cancelLabel: 'Залишити',
      tone: 'danger',
    });
    if (!ok) return;
    unlink.mutate(undefined, {
      onSuccess: () => {
        onUnlinked();
        notify.success('Telegram відвʼязано', { description: 'Підключити знову можна тут же.' });
      },
      onError: (error) => notify.error(error, 'Не вдалося відвʼязати Telegram'),
    });
  };
  // акаунт, що погасив код («Микола (@krentsin)»); у старих привʼязках його немає — тоді лише чат
  const account = binding?.telegramAccount ?? null;
  return (
    <div className="flex flex-col items-start gap-3">
      <div role="status" className={cn('flex items-start gap-2 text-ui text-secondary', live && 'anim-word-in')}>
        <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-add" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-[650] break-words text-primary">
            Telegram привʼязано{account ? `: ${account}` : binding ? `: чат ${binding.chatId}` : ''}
          </p>
          {account && binding ? (
            <p className="text-caption text-muted">
              Чат <span className="figures">{binding.chatId}</span>
            </p>
          ) : null}
          <p>{COPY[audience].what}</p>
        </div>
      </div>
      <Button
        variant="secondary"
        iconStart={<Unlink aria-hidden="true" className="size-4" />}
        loading={unlink.isPending}
        loadingLabel="Відвʼязуємо Telegram"
        onClick={() => void onUnlink()}
      >
        Відвʼязати
      </Button>
    </div>
  );
}

export type TelegramLinkProps = {
  /** `allowUnlink` — показати, чий Telegram привʼязано, і дати його відвʼязати; без нього — лише стан. */
  allowUnlink?: boolean;
  /** Рівень заголовка «Telegram» у структурі сторінки. */
  headingLevel?: 2 | 3;
  className?: string;
} & ({ audience: 'TEACHER'; teacherId: Uuid } | { audience: 'STUDENT'; teacherId?: never });

/**
 * Власний Telegram викладача чи студента: спершу стан привʼязки (`GET /api/notify/bindings/me`); якщо бота ще не
 * підключено — одноразове глибоке посилання на бота з кодом. З компʼютера — QR-кодом на телефон, з телефона —
 * кнопкою «Відкрити Telegram». Поки посилання відкрите, стан перевіряється кожні 5 с і при поверненні у вкладку,
 * тож після «Start» у боті картка сама стає «Telegram привʼязано». Студент отримує в бот лише особисте —
 * тому тільки в особистий чат (код у групі notification спалює).
 */
export function TelegramLink(props: TelegramLinkProps) {
  const { audience, allowUnlink = false, headingLevel = 2, className } = props;
  const headingId = useId();
  const link = useCreateMyTelegramCode();
  // строк коду — справжній час (сервер не переводить його разом із часом стенда)
  const { realNow: now } = useNow();
  const data = link.data;
  const msLeft = data ? new Date(data.expiresAt).getTime() - now.getTime() : 0;
  const expired = data !== undefined && msLeft <= 0;
  const mine = useMyTelegram({ waiting: data !== undefined && !expired });
  const copy = COPY[audience];
  const Heading = headingLevel === 2 ? 'h2' : 'h3';

  const request = () =>
    link.mutate(props.audience === 'TEACHER' ? { audience: 'TEACHER', teacherId: props.teacherId } : { audience: 'STUDENT' }, {
      onError: (error) => {
        // 422 «обліковий запис ні з ким не повʼязаний» показуємо в самій картці: це не збій, а стан облікового запису
        if (!isTelegramAccountState(error)) notify.error(error, copy.codeError);
      },
    });
  const accountState =
    mine.isError && isTelegramAccountState(mine.error) ? mine.error : link.isError && isTelegramAccountState(link.error) ? link.error : null;
  const binding = mine.data?.bound ? mine.data.binding : null;
  // код показували в цій вкладці, і привʼязка зʼявилась — підключено щойно, наживо
  const live = data !== undefined && mine.data?.bound === true;

  return (
    <section aria-labelledby={headingId} className={cn('flex flex-col gap-3', className)}>
      <Heading id={headingId} className="text-title text-primary">
        Telegram
      </Heading>
      {mine.isPending ? (
        <Skeleton className="h-5 w-64 max-w-full" />
      ) : accountState ? (
        <p role="alert" className="text-ui text-secondary">
          {accountState.message}
        </p>
      ) : mine.isError ? (
        <ErrorState error={mine.error} onRetry={() => void mine.refetch()} size="sm" title="Не вдалося перевірити привʼязку Telegram" className="py-0" />
      ) : mine.data.bound && allowUnlink ? (
        // старе одноразове посилання вже погашене: після відвʼязки картка має запропонувати нове, а не його
        <LinkedTelegram audience={audience} binding={binding} live={live} onUnlinked={() => link.reset()} />
      ) : mine.data.bound ? (
        <p role="status" className={cn('flex items-start gap-2 text-ui text-secondary', live && 'anim-word-in')}>
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-add" />
          <span>
            <span className="font-[650] text-primary">Telegram підключено{binding ? <>: {binding.title}</> : null}.</span> {copy.what}
          </span>
        </p>
      ) : !data || expired ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-ui text-secondary">{expired ? 'Посилання прострочене — отримайте нове.' : copy.invite(botHandle(mine.data))}</p>
          <Button
            variant="secondary"
            iconStart={<Send aria-hidden="true" className="size-4" />}
            loading={link.isPending}
            loadingLabel="Створюємо посилання"
            onClick={request}
          >
            {expired ? 'Нове посилання' : 'Підключити Telegram'}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3" aria-live="polite">
          <p className="text-ui text-secondary">
            <span className="sm:hidden">Відкрийте Telegram і натисніть «Start».</span>
            <span className="hidden sm:inline">Наведіть камеру телефона на код або відкрийте посилання на телефоні.</span> Посилання
            одноразове, діє ще <span className="font-[650] text-primary figures">{durationLabel(Math.ceil(msLeft / 60_000))}</span>.
          </p>
          <QrPlate value={data.deepLink} size={152} label="QR-код для підключення бота" className="hidden sm:block" />
          <a href={data.deepLink} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'primary' })}>
            <Send aria-hidden="true" className="size-4" />
            Відкрити Telegram
          </a>
          <p className="text-caption text-muted">Щойно бот привʼяже чат, тут зʼявиться «Telegram привʼязано».</p>
        </div>
      )}
    </section>
  );
}
