import { CircleAlert, MoonStar } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useNotifyPreferences, type NotifyDigestMode, type NotifyKindDto, type NotifyPreferencePatch, type NotifyPreferencesDto, type QuietHoursDto } from '@/api/notify-preferences';
import { Button, ErrorState, Input, LoadingRegion, SegmentedControl, Select, Skeleton, Switch } from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { useSavePreference } from './PreferencesMatrix.hooks';
import {
  cellLabel,
  changesSomething,
  columnNote,
  DIGEST_LABEL,
  hasDigestChoice,
  kindSummary,
  matrixCell,
  matrixColumns,
  matrixGroups,
  quietHoursSummary,
  type MatrixColumn,
  type MatrixGroup,
  type MatrixOptions,
} from './PreferencesMatrix.model';

/** Таблиця від 640 px (DESIGN.md §13, `sm`); вужче — рядок на кожен вид з перемикачами під ним. */
export const MATRIX_TABLE_QUERY = '(min-width: 640px)';

export interface PreferencesMatrixProps extends MatrixOptions {
  /** Рядок під матрицею: куди піти по решту (профіль, панель диспетчера). */
  footer?: ReactNode;
}

/**
 * Матриця налаштувань сповіщень (P-03): види — рядками, канали (застосунок, Telegram, пошта) — стовпцями, режим
 * «одразу / раз на день» — останнім стовпцем; угорі головні перемикачі каналів і тихі години. Кожен перемикач діє
 * одразу, сповіщення після нього має «Скасувати»; від 640 px це таблиця, вужче — список видів, де під назвою одним
 * реченням сказано, як вид прийде зараз. Збереження, яке відхилив сервер як застаріле, показує повідомлення вгорі.
 */
export function PreferencesMatrix({ telegram, curator, footer }: PreferencesMatrixProps) {
  const prefs = useNotifyPreferences();

  if (prefs.isPending) {
    return (
      <LoadingRegion label="Завантажуємо налаштування сповіщень…" className="flex flex-col gap-4">
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="mt-4 h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </LoadingRegion>
    );
  }
  if (prefs.isError) {
    return (
      <ErrorState
        error={prefs.error}
        title="Налаштування сповіщень не завантажено"
        onRetry={() => void prefs.refetch()}
        retrying={prefs.isFetching}
      />
    );
  }
  return <MatrixBody prefs={prefs.data} telegram={telegram} curator={curator} footer={footer} />;
}

function MatrixBody({ prefs, telegram, curator, footer }: PreferencesMatrixProps & { prefs: NotifyPreferencesDto }) {
  const { save: saveRaw, stale, dismissStale } = useSavePreference();
  const table = useMediaQuery(MATRIX_TABLE_QUERY);
  const columns = matrixColumns(prefs, { telegram });
  const groups = matrixGroups(prefs, columns, { curator });
  const masters = columns.filter((column) => column.switchable);
  // стовпець «Коли» в усіх таблицях однаковий, щоб канали стояли один під одним
  const digest = hasDigestChoice(groups.flatMap((group) => group.kinds));
  // повторний вибір того самого не зберігаємо і «Скасувати» на нього не пропонуємо
  const save = (patch: NotifyPreferencePatch) => {
    if (changesSomething(prefs, patch)) saveRaw(patch);
  };

  return (
    <div className="flex min-w-0 flex-col gap-8">
      {stale ? (
        <div role="alert" className="flex flex-col gap-3 rounded-control bg-sunken px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
          <p className="flex items-start gap-2 text-ui text-primary">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-change" />
            <span>
              Налаштування щойно змінили в іншій вкладці чи на іншому пристрої, тому цю зміну не збережено. Ми показали
              збережений стан — перевірте й повторіть.
            </span>
          </p>
          <Button variant="secondary" size="sm" onClick={dismissStale} className="self-start">
            Зрозуміло
          </Button>
        </div>
      ) : null}

      <section aria-labelledby="notify-general-heading" className="flex flex-col gap-1">
        <h2 id="notify-general-heading" className="text-title text-primary">
          Загальне
        </h2>
        <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
          {masters.map((column) => (
            <li key={column.channel}>
              <Switch
                labelPosition="start"
                label={column.channel === 'EMAIL' ? 'Листи на пошту' : 'Сповіщення в Telegram'}
                description={
                  columnNote({ ...column, enabled: true }) ??
                  (column.channel === 'EMAIL'
                    ? 'Вимкніть, щоб не отримувати листів. Попередження безпеки приходять завжди.'
                    : 'Вимкніть, щоб бот мовчав. Вибір нижче збережеться.')
                }
                checked={column.enabled}
                disabled={!column.available}
                onCheckedChange={(enabled) => save({ channel: column.channel as 'TELEGRAM' | 'EMAIL', enabled })}
                className="py-3"
              />
            </li>
          ))}
          <li>
            {/* інша вкладка, «Скасувати» чи 409 принесли новий час — поля починають з нього (новий ключ) */}
            <QuietHours
              key={`${prefs.quietHours.from}-${prefs.quietHours.to}`}
              value={prefs.quietHours} summary={quietHoursSummary(prefs)} onSave={(quietHours) => save({ quietHours })} />
          </li>
        </ul>
      </section>

      {groups.length === 0 ? (
        <p className="text-ui text-secondary">Сповіщень, які можна налаштувати, для вашого облікового запису немає.</p>
      ) : (
        groups.map((group) =>
          table ? (
            <MatrixTable key={group.audience} group={group} groups={groups.length} digest={digest} columns={columns} onSave={save} />
          ) : (
            <MatrixList key={group.audience} group={group} groups={groups.length} prefs={prefs} columns={columns} onSave={save} />
          ),
        )
      )}

      {footer ? <p className="text-caption text-muted">{footer}</p> : null}
    </div>
  );
}

interface GroupProps {
  group: MatrixGroup;
  /** Скільки груп усього: одна — заголовок групи зайвий (у студента). */
  groups: number;
  prefs: NotifyPreferencesDto;
  columns: readonly MatrixColumn[];
  onSave: (patch: NotifyPreferencePatch) => void;
}

function digestOptions(kind: NotifyKindDto) {
  return kind.digestModes.map((mode) => ({ value: mode, label: DIGEST_LABEL[mode] }));
}

function GroupHeading({ id, group, groups }: { id: string; group: MatrixGroup; groups: number }) {
  return (
    <h2 id={id} className={cn('text-title text-primary', groups === 1 && 'sr-only')}>
      {groups === 1 ? 'Що надсилати' : group.title}
    </h2>
  );
}

function MatrixTable({ group, groups, digest, columns, onSave }: Omit<GroupProps, 'prefs'> & { digest: boolean }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <GroupHeading id={headingId} group={group} groups={groups} />
      <table className="w-full table-fixed border-collapse text-start" aria-labelledby={headingId}>
        <colgroup>
          <col />
          {columns.map((column) => (
            <col key={column.channel} className="w-24 lg:w-28" />
          ))}
          {digest ? <col className="w-44" /> : null}
        </colgroup>
        <thead>
          <tr className="border-b border-separator">
            <th scope="col" className="py-2 pe-4 text-start align-bottom text-caption font-[650] text-secondary">
              Сповіщення
            </th>
            {columns.map((column) => {
              const note = columnNote(column);
              return (
                <th key={column.channel} scope="col" className="px-2 py-2 text-center align-bottom text-caption font-[650] text-secondary">
                  <span className="block">{column.label}</span>
                  {note ? <span className="block font-[550] text-muted">{column.available ? 'вимкнено' : 'не працює'}</span> : null}
                </th>
              );
            })}
            {digest ? (
              <th scope="col" className="py-2 ps-2 text-start align-bottom text-caption font-[650] text-secondary">
                Коли
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {group.kinds.map((kind) => (
            <tr key={kind.kind} className="border-b border-separator last:border-b-0">
              <th scope="row" className="py-3 pe-4 text-start align-top font-normal">
                <span className="block text-ui font-[650] text-primary">{kind.label}</span>
                <span className="block text-caption text-muted">{kind.description}</span>
              </th>
              {columns.map((column) => (
                <td key={column.channel} className="px-2 py-3 text-center align-top">
                  <Cell kind={kind} column={column} onSave={onSave} />
                </td>
              ))}
              {digest ? (
                <td className="py-3 ps-2 align-top">
                  {kind.digestModes.length > 1 ? (
                    <Select
                      size="sm"
                      aria-label={`${kind.label} — коли`}
                      value={kind.digestMode}
                      options={digestOptions(kind)}
                      onValueChange={(mode: NotifyDigestMode) => onSave({ kind: kind.kind, digestMode: mode })}
                    />
                  ) : kind.digestMode !== 'IMMEDIATE' ? (
                    // один режим, і він не «одразу» (щоденне зведення): кажемо словом; «Одразу» — норма, мовчимо
                    <span className="text-caption text-secondary">{DIGEST_LABEL[kind.digestMode]}</span>
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Cell({ kind, column, onSave }: { kind: NotifyKindDto; column: MatrixColumn; onSave: GroupProps['onSave'] }) {
  const cell = matrixCell(kind, column);
  if (cell.type === 'none') {
    return (
      <span className="text-caption text-muted">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{`${cellLabel(kind, column)}: не надсилається`}</span>
      </span>
    );
  }
  if (cell.type === 'fixed') {
    return (
      <span className="text-caption font-[650] text-secondary">
        <span aria-hidden="true">{cell.on ? 'Завжди' : 'Ні'}</span>
        <span className="sr-only">{`${cellLabel(kind, column)}: ${cell.on ? 'завжди, вимкнути не можна' : 'не надсилається'}`}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex min-h-11 items-center sm:min-h-9">
      <Switch
        aria-label={cellLabel(kind, column)}
        checked={cell.checked}
        disabled={cell.disabled}
        onCheckedChange={(enabled) => onSave({ kind: kind.kind, channel: column.channel, enabled })}
      />
    </span>
  );
}

function MatrixList({ group, groups, prefs, columns, onSave }: GroupProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-1">
      <GroupHeading id={headingId} group={group} groups={groups} />
      <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
        {group.kinds.map((kind) => (
          <li key={kind.kind} className="flex flex-col gap-1 py-4">
            <span className="text-body font-[650] text-primary">{kind.label}</span>
            <span className="text-caption text-muted">{kind.description}</span>
            {/* «як прийде зараз» одним реченням: оновлюється з кожним перемикачем */}
            <span className="text-caption font-[550] text-secondary" aria-live="polite">
              {kindSummary(prefs, kind, columns)}
            </span>
            <div className="mt-1 flex flex-col">
              {columns.map((column) => {
                const cell = matrixCell(kind, column);
                if (cell.type === 'none') return null;
                if (cell.type === 'fixed') {
                  return (
                    <div key={column.channel} className="flex min-h-11 items-center justify-between gap-3">
                      <span className="text-ui text-primary">{column.label}</span>
                      <span className="text-caption font-[650] text-secondary">{cell.on ? 'Завжди' : 'Ні'}</span>
                    </div>
                  );
                }
                return (
                  <Switch
                    key={column.channel}
                    labelPosition="start"
                    label={column.label}
                    aria-label={cellLabel(kind, column)}
                    checked={cell.checked}
                    disabled={cell.disabled}
                    onCheckedChange={(enabled) => onSave({ kind: kind.kind, channel: column.channel, enabled })}
                  />
                );
              })}
            </div>
            {kind.digestModes.length > 1 ? (
              <SegmentedControl
                stretch
                size="sm"
                aria-label={`${kind.label} — коли`}
                value={kind.digestMode}
                options={digestOptions(kind)}
                onValueChange={(mode) => onSave({ kind: kind.kind, digestMode: mode })}
                className="mt-2"
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Тихі години: перемикач і два поля часу. Час зберігаємо, коли поле втратило фокус (а не на кожну цифру),
 * однаковий початок і кінець — підказка біля поля, без запиту.
 */
function QuietHours({ value, summary, onSave }: { value: QuietHoursDto; summary: string; onSave: (value: QuietHoursDto) => void }) {
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  const fromId = useId();
  const toId = useId();
  const errorId = useId();

  const invalid = TIME.test(from) && TIME.test(to) && from === to;
  const commit = () => {
    if (!TIME.test(from) || !TIME.test(to) || from === to) return;
    if (from !== value.from || to !== value.to) onSave({ enabled: value.enabled, from, to });
  };

  return (
    <div className="flex flex-col gap-3 py-3">
      <Switch
        labelPosition="start"
        label={
          <span className="inline-flex items-center gap-2">
            <MoonStar aria-hidden="true" className="size-4 text-muted" />
            Тихі години
          </span>
        }
        description={summary}
        checked={value.enabled}
        onCheckedChange={(enabled) => onSave({ ...value, enabled })}
        className="py-0"
      />
      {value.enabled ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={fromId} className="text-caption font-[650] text-primary">
              З
            </label>
            <Input
              id={fromId}
              type="time"
              value={from}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? errorId : undefined}
              onChange={(event) => setFrom(event.target.value)}
              onBlur={commit}
              className="w-36"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={toId} className="text-caption font-[650] text-primary">
              До
            </label>
            <Input
              id={toId}
              type="time"
              value={to}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? errorId : undefined}
              onChange={(event) => setTo(event.target.value)}
              onBlur={commit}
              className="w-36"
            />
          </div>
          {invalid ? (
            <p id={errorId} className="flex basis-full items-center gap-1.5 text-caption text-danger">
              <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
              Тихі години мають закінчуватися в інший час, ніж починаються.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
