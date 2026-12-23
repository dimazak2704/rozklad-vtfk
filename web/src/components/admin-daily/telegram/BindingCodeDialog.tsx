import { Check, Copy, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useMemo, useState } from 'react';
import { usePublicGroups, usePublicTeachers } from '@/api/public';
import { isApiError } from '@/api/errors';
import { useBindings, useBotStatus, useCreateBindingCode } from '@/api/telegram';
import type { BindingCodeDto, BindingType, ChatBindingDto, Uuid } from '@/api/types';
import { Button, Combobox, Dialog, DialogContent, Field, IconButton, notify, Plate, RadioGroup, Tooltip } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { formatInstant } from '@/lib/date';
import { durationLabel } from '@/lib/labels';
import { groupDescription } from '@/lib/names';
import { useTeacherLabel } from '../useTeacherLabel';

type CodeType = Exclude<BindingType, 'SUBSCRIBER'>;

const TYPE_OPTIONS: ReadonlyArray<{ value: CodeType; label: string; description: string }> = [
  { value: 'GROUP_CHAT', label: 'Чат групи', description: 'Група отримуватиме свої рядки розпорядження й зображення документа.' },
  { value: 'TEACHER', label: 'Викладач', description: 'Особисті повідомлення про заміни з кнопками для відповіді.' },
  { value: 'ADMIN_CHAT', label: 'Чат диспетчерів', description: 'Нові відсутності, відмови, прострочені підтвердження, публікації.' },
];

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      label={copied ? 'Скопійовано' : label}
      icon={copied ? <Check aria-hidden="true" className="size-4 text-add" /> : <Copy aria-hidden="true" className="size-4" />}
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1_600);
          },
          () => notify.error('Не вдалося скопіювати — виділіть текст і скопіюйте вручну'),
        );
      }}
    />
  );
}

function Instructions({ type, command }: { type: CodeType; command: string | null }) {
  if (type === 'GROUP_CHAT') {
    return (
      <ol className="flex list-decimal flex-col gap-1 ps-5 text-ui text-secondary">
        <li>Куратор відкриває посилання чи QR і обирає чат групи — бот додається туди сам.</li>
        {command ? (
          <li>
            Або вручну: додати бота в чат і надіслати <code className="rounded-plate bg-sunken px-1 font-mono text-primary">{command}</code>.
          </li>
        ) : null}
        <li>Чат зʼявиться в таблиці привʼязок, щойно бот отримає код.</li>
      </ol>
    );
  }
  return (
    <ol className="flex list-decimal flex-col gap-1 ps-5 text-ui text-secondary">
      <li>{type === 'TEACHER' ? 'Викладач' : 'Диспетчер'} відкриває посилання чи сканує QR телефоном.</li>
      <li>У Telegram натискає «Почати» — бот привʼяже чат і привітається.</li>
    </ol>
  );
}

/** Код з посилання сервера — для бота, якого справді запущено (`GET /notify/bot`); бот невідомий — посилання як є. */
function linkToBot(link: string, botLink: string | undefined): string {
  return botLink ? botLink + new URL(link).search : link;
}

function Result({ type, result, botLink }: { type: CodeType; result: BindingCodeDto; botLink: string | undefined }) {
  // коди привʼязки сервер рахує за справжнім часом, навіть коли час стенда переведено
  const { realNow } = useNow();
  const left = Math.max(0, Math.round((Date.parse(result.expiresAt) - realNow.getTime()) / 60_000));
  // чат групи привʼязують посиланням ?startgroup= (бот сам додається в групу); інші — особистим ?start=
  const link = linkToBot(type === 'GROUP_CHAT' ? (result.groupLink ?? result.deepLink) : result.deepLink, botLink);
  return (
    <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-caption text-muted">Код привʼязки · {result.label}</span>
          <span className="flex items-center gap-2">
            <Plate size="lg" className="tracking-[0.12em]">
              {result.code}
            </Plate>
            <CopyButton value={result.code} label="Копіювати код" />
          </span>
          <span className="text-caption text-secondary figures">
            {left > 0 ? `Діє ще ${durationLabel(left)} — до ${formatInstant(result.expiresAt)}` : 'Строк дії минув — створіть новий код'}
          </span>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-caption text-muted">Посилання</span>
          <span className="flex min-w-0 items-center gap-1 rounded-control border border-default bg-sunken ps-2.5">
            {/* посилання обрізане й веде за межі застосунку: підказка каже куди й показує його повністю */}
            <Tooltip
              content={
                <span className="flex flex-col">
                  <span>Відкрити в Telegram</span>
                  <span className="font-mono font-normal break-all opacity-80">{link}</span>
                </span>
              }
              align="start"
            >
              <a href={link} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-mono text-caption text-accent underline-offset-4 hover-fine:underline">
                {link}
              </a>
            </Tooltip>
            <CopyButton value={link} label="Копіювати посилання" />
          </span>
        </div>
        <Instructions type={type} command={result.command} />
        {type === 'ADMIN_CHAT' && result.command ? (
          <p className="text-caption text-secondary">
            Для групового чату диспетчерів: додайте бота й надішліть{' '}
            <code className="rounded-plate bg-sunken px-1 font-mono text-primary">{result.command}</code>.
          </p>
        ) : null}
      </div>
      <figure className="flex flex-col items-center gap-1.5 self-start">
        <div data-theme="light" className="rounded-panel border border-default bg-surface p-3">
          <QRCodeSVG value={link} size={148} level="M" marginSize={0} title={`QR-код: ${link}`} />
        </div>
        <figcaption className="flex items-center gap-1 text-caption text-muted">
          <QrCode aria-hidden="true" className="size-3.5" />
          Скануйте камерою телефона
        </figcaption>
      </figure>
    </div>
  );
}

/** Чат разом із тим, до чого його привʼязано: той самий чат можуть перепривʼязати до іншої групи. */
const bindingKey = (binding: ChatBindingDto) => `${binding.id}:${binding.groupId ?? binding.teacherId ?? ''}`;

/** Що чат тепер отримуватиме — тими самими словами, що й у виборі типу. */
function boundText(type: CodeType, label: string, chat: ChatBindingDto): string {
  if (type === 'TEACHER') return `${label} отримуватиме повідомлення про заміни з кнопками для відповіді.`;
  if (type === 'ADMIN_CHAT') return `У чат «${chat.title}» надходитимуть нові відсутності, відмови, прострочені підтвердження й публікації.`;
  return `Чат «${chat.title}» отримуватиме свої рядки розпорядження й зображення документа.`;
}

interface BindingCodeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Код привʼязки чату: для групи, викладача чи диспетчерів — з посиланням, QR і строком дії.
 * Кожне відкриття — нове вікно з чистою формою: хоч як закрили попереднє, його код (і відповідь, що запізнилась) не вертається.
 */
export function BindingCodeDialog({ open, onOpenChange }: BindingCodeDialogProps) {
  const [opening, setOpening] = useState({ open, count: 0 });
  if (opening.open !== open) setOpening({ open, count: open ? opening.count + 1 : opening.count });
  return <CodeDialog key={opening.count} open={open} onOpenChange={onOpenChange} />;
}

function CodeDialog({ open, onOpenChange }: BindingCodeDialogProps) {
  const [type, setType] = useState<CodeType>('GROUP_CHAT');
  const [targetId, setTargetId] = useState<Uuid | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BindingCodeDto | null>(null);
  // чати, що вже були, коли створили код: лише новий чат означає, що код використано
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null);
  const chats = useBindings({ enabled: open, every: result ? 4_000 : false }).data;
  const bound =
    result && known
      ? chats?.find((b) => b.type === type && (b.groupId ?? b.teacherId ?? null) === (type === 'ADMIN_CHAT' ? null : targetId) && !known.has(bindingKey(b)))
      : undefined;
  const groups = usePublicGroups();
  const teachers = usePublicTeachers();
  const name = useTeacherLabel();
  const create = useCreateBindingCode();
  // бот — той, який справді запущено на сервері; ще невідомий — без назви, а не з чужою
  const bot = useBotStatus({ enabled: open }).data;

  const groupOptions = useMemo(
    () => (groups.data ?? []).map((g) => ({ value: g.id, label: g.code, description: groupDescription(g, ', ') })),
    [groups.data],
  );
  const teacherOptions = useMemo(
    () =>
      (teachers.data ?? []).map((t) => ({
        value: t.id,
        label: name(t),
        keywords: [t.shortName, t.displayName],
      })),
    [teachers.data, name],
  );
  const needsTarget = type !== 'ADMIN_CHAT';

  const submit = async () => {
    if (needsTarget && !targetId) {
      setError(type === 'GROUP_CHAT' ? 'Оберіть групу, чий чат привʼязуємо' : 'Оберіть викладача');
      return;
    }
    setError(null);
    setKnown(chats ? new Set(chats.map(bindingKey)) : null);
    try {
      const code = await create.mutateAsync({
        type,
        groupId: type === 'GROUP_CHAT' ? targetId : null,
        teacherId: type === 'TEACHER' ? targetId : null,
      });
      setResult(code);
    } catch (cause) {
      setError(isApiError(cause) ? cause.message : 'Не вдалося створити код. Спробуйте ще раз.');
    }
  };

  const reset = () => {
    setResult(null);
    setTargetId(null);
    setError(null);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // код уже створюється: закрите вікно його б загубило
        if (!create.isPending) onOpenChange(next);
      }}
    >
      <DialogContent
        // фокус — на перше поле (обраний тип чату), а не на хрестик «Закрити» в заголовку
        onOpenAutoFocus={(event) => {
          const content = event.currentTarget as HTMLElement | null;
          const field = content?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], input[type="radio"]:checked, input:not([type="hidden"]):not([disabled])');
          if (field) {
            event.preventDefault();
            field.focus();
          }
        }}
        title={bound ? 'Чат привʼязано' : result ? 'Код готовий' : 'Новий код привʼязки'}
        description={
          bound
            ? 'Бот уже привітався в чаті, код більше не діє.'
            : result
              ? 'Надішліть посилання або покажіть QR — код одноразовий.'
              : `Що привʼязуємо до бота${bot ? ` @${bot.username}` : ''}?`
        }
        size="lg"
        footer={
          result ? (
            <>
              <Button variant="secondary" onClick={reset}>
                Створити ще один
              </Button>
              <Button variant="primary" onClick={() => onOpenChange(false)}>
                Готово
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={create.isPending}>
                Скасувати
              </Button>
              <Button variant="primary" loading={create.isPending} onClick={() => void submit()}>
                Створити код
              </Button>
            </>
          )
        }
      >
        {result ? (
          <>
            {/* стала ділянка: про привʼязку читач екрана дізнається сам, без пошуку по вікну */}
            <div role="status">
              {bound ? (
                <p className="flex items-center gap-3 text-ui text-primary">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-add-subtle text-add">
                    <Check aria-hidden="true" className="size-5" />
                  </span>
                  <span className="min-w-0">{boundText(type, result.label, bound)}</span>
                </p>
              ) : null}
            </div>
            {bound ? null : <Result type={type} result={result} botLink={bot?.link} />}
          </>
        ) : (
          <div className="flex flex-col gap-4">
            <RadioGroup<CodeType>
              legend="Тип чату"
              value={type}
              onValueChange={(value) => {
                setType(value);
                setTargetId(null);
                setError(null);
              }}
              options={TYPE_OPTIONS}
            />
            {type === 'GROUP_CHAT' ? (
              <Field label="Група" required error={error}>
                <Combobox value={targetId} onValueChange={setTargetId} options={groupOptions} loading={groups.isPending} placeholder="Напр.: 4КІ1" searchPlaceholder="Код групи, напр. «4ki1»" />
              </Field>
            ) : type === 'TEACHER' ? (
              <Field label="Викладач" required error={error}>
                <Combobox value={targetId} onValueChange={setTargetId} options={teacherOptions} loading={teachers.isPending} placeholder="Почніть вводити прізвище" searchPlaceholder="Прізвище, напр. «кренц»" />
              </Field>
            ) : error ? (
              <p role="alert" className="text-ui font-medium text-danger">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
