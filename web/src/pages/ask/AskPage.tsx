import { CircleAlert, CircleHelp, Info, Search } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import {
  ASK_QUESTION_MAX,
  isCompleteDsl,
  useAskInterpret,
  useAskRun,
  type AskNotice,
  type AskOptions,
  type AskResultDto,
  type AskResultRow,
  type AskSource,
  type InterpretDto,
  type QueryDsl,
} from '@/api/ask';
import { isApiError } from '@/api/errors';
import { useGradebooks } from '@/api/gradebook';
import { curatedGroupsOf, useMe } from '@/api/me';
import { usePublicMeta } from '@/api/meta';
import { AiBadge } from '@/components/ai/AiBadge';
import { Button, EmptyState, ErrorState, Input, PageHeader, ResponsiveTable, Skeleton, notify, type ResponsiveTableColumn } from '@/components/ui';
import { saveFile } from '@/lib/files';
import { todayInKyiv } from '@/lib/date';
import { cn } from '@/lib/cn';
import { cellText, chipsFor, exampleGroup, exampleQuestions, exportName, exportTable, metricUnit, resultSentence, rowKey } from './model';
import { QueryChip } from './QueryChip';
import { csvBlob, xlsxBlob } from './table-files';

/**
 * «Питання» (A-02, `/me/ask`): викладач чи диспетчер пише питання звичайною мовою про свої групи — «хто має
 * більше 20 год пропусків у 4КІ1 за жовтень». Сервер розбирає його правилами (ШІ — лише коли правила не впорались,
 * і без імен студентів) і повертає запит фішками: що рахуємо, група, період, поріг. Повний запит рахується одразу,
 * а кожну фішку можна змінити — таблиця перераховується на місці. Результат — у файл CSV чи Excel.
 *
 * Питання — в адресі (`?q=`), тож посилання на сторінку відкриває ту саму відповідь.
 */
export default function AskPage() {
  const [params, setParams] = useSearchParams();
  const question = (params.get('q') ?? '').trim();
  const interpret = useAskInterpret(question);
  // правки фішок належать конкретному питанню: нове питання починає з того, як його зрозумів сервер
  const [edits, setEdits] = useState<{ question: string; dsl: QueryDsl } | null>(null);
  const base = interpret.data;
  const dsl = edits?.question === question ? edits.dsl : (base?.dsl ?? null);
  const runDsl = base && isCompleteDsl(dsl) ? dsl : null;
  const result = useAskRun(runDsl);

  const ask = (text: string) => {
    const next = text.trim();
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        if (next) copy.set('q', next);
        else copy.delete('q');
        return copy;
      },
      { replace: false },
    );
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Питання" size="headline" />
      <QuestionForm key={question} initial={question} onAsk={ask} error={interpret.error} />
      {!question ? (
        <Examples onAsk={ask} />
      ) : interpret.isPending ? (
        <InterpretSkeleton />
      ) : interpret.error ? (
        isRequestProblem(interpret.error) ? null : (
          <ErrorState error={interpret.error} align="start" size="sm" onRetry={() => void interpret.refetch()} retrying={interpret.isFetching} />
        )
      ) : base && dsl ? (
        <>
          <Understanding
            base={base}
            dsl={dsl}
            onChange={(next) => setEdits({ question, dsl: next })}
            changed={edits?.question === question}
            onReset={() => setEdits(null)}
          />
          {runDsl ? (
            <Results
              result={result.data}
              pending={result.isPending}
              fetching={result.isFetching}
              stale={result.isPlaceholderData}
              error={result.error}
              onRetry={() => void result.refetch()}
              options={base.options}
              onDropThreshold={() => setEdits({ question, dsl: { ...dsl, comparator: null, threshold: null } })}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** 400/403/404/422 — відповідь про саме питання: пояснюємо біля поля, а не блоком помилки. */
function isRequestProblem(error: unknown): boolean {
  return isApiError(error) && error.kind === 'http' && error.status >= 400 && error.status < 500 && error.status !== 429;
}

function problemText(error: unknown): string | null {
  if (!isApiError(error) || !isRequestProblem(error)) return null;
  const fields = error.errors.map((e) => e.message).filter(Boolean);
  return fields.length > 0 ? [...new Set(fields)].join(' ') : error.message;
}

// ───────────────────────── Питання ─────────────────────────

function QuestionForm({ initial, onAsk, error }: { initial: string; onAsk: (text: string) => void; error: unknown }) {
  const [text, setText] = useState(initial);
  const inputId = useId();
  const errorId = useId();
  const tooLong = text.trim().length > ASK_QUESTION_MAX;
  const serverProblem = text.trim() === initial ? problemText(error) : null;
  const message = tooLong ? `Питання задовге: до ${ASK_QUESTION_MAX} символів.` : serverProblem;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || tooLong) return;
    onAsk(text);
  };
  return (
    <form role="search" aria-label="Питання про ваші групи" noValidate onSubmit={submit} className="flex max-w-3xl flex-col gap-2">
      <label htmlFor={inputId} className="text-caption font-[650] text-primary">
        Що хочете дізнатися?
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={inputId}
          size="lg"
          value={text}
          onChange={(event) => setText(event.target.value)}
          iconStart={<Search aria-hidden="true" className="size-5" />}
          placeholder="Про пропуски чи оцінки ваших груп"
          autoComplete="off"
          enterKeyHint="search"
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? errorId : undefined}
          wrapperClassName="min-w-0 flex-1"
        />
        <Button type="submit" variant="primary" size="lg" disabled={!text.trim() || tooLong}>
          Запитати
        </Button>
      </div>
      {message ? (
        <p id={errorId} role="alert" className="flex items-start gap-2 text-ui text-primary">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
          <span className="min-w-0 text-pretty">{message}</span>
        </p>
      ) : null}
    </form>
  );
}

/** Без питання: три приклади з першою групою людини (куратор, далі викладач) — натиск питає одразу. */
function Examples({ onAsk }: { onAsk: (text: string) => void }) {
  const me = useMe();
  const curated = curatedGroupsOf(me.data);
  const semesterId = usePublicMeta().data?.semester?.id ?? null;
  // the taught groups only when no curated group answers (the list is shared with «Журнал»)
  const owned = useGradebooks(curated.length === 0 ? semesterId : null);
  const examples = exampleQuestions(exampleGroup(curated, owned.data));
  return (
    <section aria-labelledby="ask-examples" className="flex max-w-3xl flex-col gap-2">
      <h2 id="ask-examples" className="text-ui text-secondary">
        Можна спитати про пропуски й оцінки своїх груп, наприклад:
      </h2>
      <ul className="flex flex-col">
        {examples.map((example) => (
          <li key={example}>
            <button
              type="button"
              onClick={() => onAsk(example)}
              className={cn(
                'flex min-h-11 w-full items-center rounded-control px-2 text-start text-ui text-accent -mx-2',
                'hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
              )}
            >
              «{example}»
            </button>
          </li>
        ))}
      </ul>
      <p className="text-caption text-muted">Відповіді — лише про групи, де ви викладаєте або є куратором.</p>
    </section>
  );
}

function InterpretSkeleton() {
  return (
    <div aria-busy="true" aria-label="Розбираємо питання" className="flex flex-col gap-3">
      <Skeleton className="h-5 w-40" />
      <div className="flex flex-wrap gap-2">
        {[28, 16, 36, 24].map((w) => (
          <Skeleton key={w} className="h-9 rounded-full" style={{ width: `${w * 4}px` }} />
        ))}
      </div>
    </div>
  );
}

// ───────────────────────── Як зрозуміли ─────────────────────────

const SOURCE_TEXT: Record<AskSource, string | null> = {
  RULES: 'Розібрали за правилами, без ШІ.',
  LIVE: null,
  DEMO: null,
};

interface UnderstandingProps {
  base: InterpretDto;
  dsl: QueryDsl;
  changed: boolean;
  onChange: (next: QueryDsl) => void;
  onReset: () => void;
}

function Understanding({ base, dsl, changed, onChange, onReset }: UnderstandingProps) {
  const studentChip = base.interpretation.chips.find((c) => c.field === 'student');
  const chips = chipsFor(dsl, base.options, { student: studentChip?.label ?? null });
  const complete = isCompleteDsl(dsl);
  const disciplinesGroupId = base.dsl.scope?.groupId ?? null;
  return (
    <section aria-labelledby="ask-understood" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="ask-understood" className="text-ui font-semibold text-primary">
          Ми зрозуміли так
        </h2>
        {base.source === 'RULES' ? (
          <span className="text-caption text-muted">{SOURCE_TEXT.RULES}</span>
        ) : (
          <AiBadge mode={base.source} variant="full" />
        )}
      </div>
      <ul aria-label="Частини питання" className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <li key={`${chip.field}-${chip.state}`} className="max-w-full min-w-0">
            <QueryChip chip={chip} dsl={dsl} options={base.options} disciplinesGroupId={disciplinesGroupId} onChange={onChange} />
          </li>
        ))}
      </ul>
      {changed ? (
        <div>
          <Button variant="ghost" size="sm" onClick={onReset} className="-ms-3">
            Як у питанні
          </Button>
        </div>
      ) : null}
      {!complete ? (
        <p className="flex max-w-3xl items-start gap-2 text-ui text-primary">
          <CircleHelp aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
          <span className="min-w-0 text-pretty">{base.clarification ?? 'Оберіть частини, позначені пунктиром, і таблиця зʼявиться.'}</span>
        </p>
      ) : null}
      <Notices notices={base.notices} />
    </section>
  );
}

function Notices({ notices }: { notices: readonly AskNotice[] }) {
  if (notices.length === 0) return null;
  return (
    <ul className="flex max-w-3xl flex-col gap-1">
      {notices.map((notice) => (
        <li key={notice.code} data-notice={notice.code} className="flex items-start gap-2 text-caption text-secondary">
          <Info aria-hidden="true" className="mt-px size-4 shrink-0" />
          <span className="min-w-0 text-pretty">{notice.message}</span>
        </li>
      ))}
    </ul>
  );
}

// ───────────────────────── Результат ─────────────────────────

interface ResultsProps {
  result: AskResultDto | undefined;
  pending: boolean;
  fetching: boolean;
  /** Показано попередню таблицю, поки рахується нова. */
  stale: boolean;
  error: unknown;
  onRetry: () => void;
  options: AskOptions | null;
  onDropThreshold: () => void;
}

function Results({ result, pending, fetching, stale, error, onRetry, options, onDropThreshold }: ResultsProps) {
  if (error && !stale) {
    const text = problemText(error);
    return text ? (
      <p role="alert" className="flex max-w-3xl items-start gap-2 text-ui text-primary">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
        <span className="min-w-0 text-pretty">{text}</span>
      </p>
    ) : (
      <ErrorState error={error} align="start" size="sm" onRetry={onRetry} retrying={fetching} />
    );
  }
  if (pending || !result) {
    return (
      <div aria-busy="true" aria-label="Рахуємо" className="flex flex-col gap-3">
        <Skeleton className="h-7 w-72 max-w-full" />
        <Skeleton className="h-40 w-full rounded-panel" />
      </div>
    );
  }
  return (
    <section aria-labelledby="ask-result" aria-busy={fetching || undefined} className={cn('flex max-w-4xl flex-col gap-4 transition-opacity duration-150', stale && 'opacity-60')}>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <h2 id="ask-result" className="text-title text-primary text-balance" aria-live="polite">
          {resultSentence(result)}
        </h2>
        {result.rows.length > 0 ? <Downloads result={result} options={options} /> : null}
      </div>
      {result.rows.length === 0 ? (
        <EmptyState
          size="sm"
          align="start"
          title={result.dsl.comparator ? 'Спробуйте інший поріг або період.' : 'Спробуйте інший період або групу.'}
          action={
            result.dsl.comparator ? (
              <Button variant="ghost" size="sm" onClick={onDropThreshold}>
                Без порогу
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ResultTable result={result} />
      )}
      <Notices notices={result.notices} />
    </section>
  );
}

function ResultTable({ result }: { result: AskResultDto }) {
  const unit = metricUnit(result.dsl.metric);
  const columns: Array<ResponsiveTableColumn<AskResultRow>> = result.columns.map((column) => ({
    id: column.key,
    header: column.label,
    numeric: column.key === 'value' || column.key === 'secondary',
    cell: (row) => {
      const text = cellText(row, column.key);
      return text === '—' ? <span className="text-muted">—</span> : column.key === 'value' ? <span className="font-semibold">{text}</span> : text;
    },
  }));
  const labelColumns = result.columns.filter((c) => c.key === 'student' || c.key === 'discipline' || c.key === 'group');
  const secondary = result.columns.find((c) => c.key === 'secondary');
  // рядок закінчився на межі видимої частини: індекс у ключі лишає ключі стабільними, коли id однакові
  const keyed = result.rows.map((row, index) => ({ row, key: rowKey(row, index) }));
  const byRow = new Map(keyed.map((k) => [k.row, k.key]));
  return (
    <ResponsiveTable<AskResultRow>
      caption={resultSentence(result)}
      columns={columns}
      rows={result.rows}
      getRowId={(row) => byRow.get(row) ?? ''}
      mobileRow={(row) => {
        const [first, ...rest] = labelColumns;
        const restText = rest.map((c) => cellText(row, c.key)).join(', ');
        const second = secondary && row.secondary !== null ? `${secondary.label}: ${cellText(row, 'secondary')}` : null;
        return {
          title: first ? cellText(row, first.key) : '—',
          caption: [restText, second].filter(Boolean).join(' · ') || undefined,
          trailing: `${cellText(row, 'value')}${unit === 'год' ? ' год' : ''}`,
        };
      }}
    />
  );
}

function Downloads({ result, options }: { result: AskResultDto; options: AskOptions | null }) {
  const download = (format: 'xlsx' | 'csv') => {
    const table = exportTable(result);
    const name = exportName(result, options, todayInKyiv());
    const blob = format === 'xlsx' ? xlsxBlob(table, name) : csvBlob(table);
    // без await перед saveFile: меню «Поділитися» на телефоні працює лише прямо з натискання
    saveFile(blob, `${name}.${format}`).catch((error: unknown) => notify.error(error, 'Не вдалося зберегти файл'));
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" size="sm" onClick={() => download('xlsx')}>
        Завантажити Excel
      </Button>
      <Button variant="secondary" size="sm" onClick={() => download('csv')}>
        CSV
      </Button>
    </div>
  );
}
