import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { classroomKeys, createClassrooms, type ClassroomRowDto } from '@/api/classroom';
import { FormAlert } from '@/components/catalog/FormParts';
import { Button, Dialog, DialogContent, Spinner, StatusText } from '@/components/ui';
import { ClassCode } from './ClassCode';
import { createLabel, DEMO_NOTE, fromError, fromResult, patchRun, runSentence, runSummary, startRun, stopRemaining, type RunRow } from './model';

export interface CreateMissingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Журнали без класу, які я можу створити. */
  rows: readonly ClassroomRowDto[];
  demo: boolean;
}

type Phase = 'preview' | 'running' | 'done';

/**
 * «Створити відсутні»: спершу назви майбутніх класів (за шаблоном коледжу), далі — хід рядок за рядком: журнали
 * йдуть на сервер по одному, тож кожен рядок отримує свій код чи свою помилку одразу, а квота Google (429) чи його
 * недоступність зупиняють решту з поясненням — уже створені класи лишаються. Повторне створення нічого не дублює:
 * сервер привʼязує клас за проєктним псевдонімом.
 */
export function CreateMissingDialog({ open, onOpenChange, rows, demo }: CreateMissingDialogProps) {
  const queryClient = useQueryClient();
  // кожне відкриття — новий екземпляр (батько змінює `key`), тож стан починається з перегляду назв
  const [phase, setPhase] = useState<Phase>('preview');
  const [run, setRun] = useState<RunRow[]>(() => startRun(rows));
  const [stopMessage, setStopMessage] = useState<string | null>(null);
  const stopRequested = useRef(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const started = useRef(false);

  const start = async () => {
    // подвійне натискання не запускає другий прохід (обидва кліки можуть прийти до перемальовування)
    if (started.current) return;
    started.current = true;
    setPhase('running');
    const abort = new AbortController();
    controller.current = abort;
    let current = startRun(rows);
    setRun(current);
    for (const row of current) {
      if (stopRequested.current) {
        setRun(stopRemaining(current, 'Зупинено.'));
        setStopMessage('Ви зупинили створення: решту класів можна створити пізніше.');
        break;
      }
      current = patchRun(current, row.gradebookId, { status: 'working' });
      setRun(current);
      try {
        const response = await createClassrooms([row.gradebookId], abort.signal);
        const result = response.results.find((r) => r.gradebookId === row.gradebookId);
        current = current.map((item) => (item.gradebookId === row.gradebookId ? fromResult(item, result) : item));
        setRun(current);
      } catch (error) {
        if (abort.signal.aborted) return;
        const { message, stopAll } = fromError(error);
        current = patchRun(current, row.gradebookId, {
          status: 'failed',
          message,
        });
        if (stopAll) {
          current = stopRemaining(current, 'Не створено.');
          setStopMessage(message);
          setRun(current);
          break;
        }
        setRun(current);
      }
    }
    setPhase('done');
    await queryClient.invalidateQueries({ queryKey: classroomKeys.all });
  };

  const summary = runSummary(run);
  const running = phase === 'running';

  // «Зупинити» стає на місце «Скасувати», а головна кнопка лишається на своєму місці й чекає: другий клік подвійного
  // натискання влучає в неї (вона нічого не робить), а не в «Зупинити»
  const footer =
    phase === 'done' ? (
      <Button variant="primary" onClick={() => onOpenChange(false)}>
        Готово
      </Button>
    ) : (
      <>
        {running ? (
          <Button
            variant="secondary"
            onClick={() => {
              stopRequested.current = true;
            }}
          >
            Зупинити
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
        )}
        <Button variant="primary" onClick={() => void start()} disabled={rows.length === 0} loading={running} loadingLabel="Створюємо класи">
          {createLabel(rows.length)}
        </Button>
      </>
    );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // поки йде створення, шторка не закривається випадковим свайпом чи Esc: є «Зупинити»
        if (!next && running) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        title={phase === 'preview' ? 'Створити класи в Google Classroom' : 'Створення класів'}
        description={phase === 'preview' ? 'Кожен журнал отримає свій клас з такою назвою. Клас бачать лише ті, хто приєднається за кодом.' : undefined}
        hideClose={running}
        footer={footer}
        size="md"
      >
        <div className="flex flex-col gap-4">
          {demo ? <p className="text-caption font-[550] text-change">{DEMO_NOTE}</p> : null}
          {phase !== 'preview' ? (
            <p aria-live="polite" className="text-body font-semibold text-primary" data-testid="create-run-summary">
              {runSentence(run)}
            </p>
          ) : null}
          {phase !== 'preview' && !summary.finished ? (
            <div
              role="progressbar"
              aria-label="Хід створення"
              aria-valuemin={0}
              aria-valuemax={summary.total}
              aria-valuenow={summary.done}
              className="h-1 w-full overflow-hidden rounded-full bg-sunken"
            >
              <div
                className="h-full rounded-full bg-[var(--fill-now)] transition-[width] duration-300 ease-out motion-reduce:transition-none"
                style={{
                  width: `${summary.total ? (summary.done / summary.total) * 100 : 0}%`,
                }}
              />
            </div>
          ) : null}
          <FormAlert message={stopMessage} />
          <ol className="flex flex-col" aria-label={phase === 'preview' ? 'Назви нових класів' : 'Класи'}>
            {run.map((row) => (
              <li key={row.gradebookId} className="flex flex-col gap-1.5 border-b border-separator py-3 last:border-b-0" data-testid="create-run-row">
                <span className="text-ui text-pretty break-words text-primary">{row.name}</span>
                {phase === 'preview' ? null : <RunState row={row} />}
              </li>
            ))}
          </ol>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RunState({ row }: { row: RunRow }) {
  switch (row.status) {
    case 'waiting':
      return <span className="text-caption text-muted">Чекає</span>;
    case 'working':
      return (
        <span className="inline-flex items-center gap-2 text-caption text-secondary">
          <Spinner size="sm" label="Створюємо" />
          Створюємо…
        </span>
      );
    case 'created':
    case 'existing':
      return (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusText kind="done">{row.status === 'created' ? 'Створено' : 'Уже був'}</StatusText>
          {row.code ? (
            <ClassCode code={row.code} subject={row.name} />
          ) : (
            <span className="text-caption text-muted">Код зʼявиться, коли клас стане активним</span>
          )}
        </span>
      );
    case 'failed':
      return (
        <span className="flex flex-col gap-0.5">
          <StatusText kind="failed">Не вдалося</StatusText>
          {row.message ? <span className="text-caption text-pretty text-secondary">{row.message}</span> : null}
        </span>
      );
    case 'stopped':
      return <StatusText kind="draft">{row.message ?? 'Не створено.'}</StatusText>;
  }
}
