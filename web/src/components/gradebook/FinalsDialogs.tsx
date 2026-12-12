import { ChevronDown, CircleCheck, CircleX, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { isApiError } from '@/api/errors';
import { useCloseFinals, useFinalsChecklist, useReopenFinals, type FinalsCheckDto, type FinalsDto } from '@/api/finals';
import type { GradebookStudentDto, Uuid } from '@/api/types';
import { Button, Dialog, DialogContent, ErrorState, Field, Input, LoadingRegion, notify, SkeletonText } from '@/components/ui';
import { cn } from '@/lib/cn';
import { checklistBlocked, debtsText, finalText, formulaEffective, formulaText, sortChecklist } from './finals';
import { FinalExplanation } from './FinalExplanation';

type RowSeverity = FinalsCheckDto['severity'] | 'OK';

const SEVERITY: Readonly<Record<RowSeverity, { icon: LucideIcon; className: string; word: string }>> = {
  BLOCKER: { icon: CircleX, className: 'text-danger', word: 'Не дає закрити' },
  WARNING: { icon: TriangleAlert, className: 'text-change', word: 'Варто перевірити' },
  OK: { icon: CircleCheck, className: 'text-add', word: 'Гаразд' },
};

/** Рядок чек-листа: значок і слово стану (не лише колір), речення сервера. */
function CheckRow({ severity, children }: { severity: RowSeverity; children: string }) {
  const { icon: Icon, className, word } = SEVERITY[severity];
  return (
    <li className="flex items-start gap-3 py-2" data-severity={severity}>
      <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', className)} />
      <p className="text-ui text-primary">
        <span className="sr-only">{word}: </span>
        {children}
      </p>
    </li>
  );
}

export interface CloseFinalsDialogProps {
  gradebookId: Uuid;
  finals: FinalsDto;
  /** ADMIN закриває з причиною (аудит). */
  needsReason: boolean;
  onClose: () => void;
}

/**
 * «Закрити відомість» (J-03, DEC-23): чек-лист сервера (`dryRun`, блокери першими), за якою формулою рахується,
 * скільки академборгів відкриється, і одна дія. Блокер — кнопка неактивна й сказано, що виправити; попередження
 * людина бачить і підтверджує самим закриттям. Нижче 768 px — шторка знизу.
 */
export function CloseFinalsDialog({ gradebookId, finals, needsReason, onClose }: CloseFinalsDialogProps) {
  const version = finals.state.version;
  const check = useFinalsChecklist(gradebookId, version, true);
  const close = useCloseFinals(gradebookId);
  const formId = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const checklist = sortChecklist(check.data?.checklist ?? []);
  const blocked = checklistBlocked(checklist);
  const debts = check.data?.debtsOpened ?? 0;
  const ready = check.isSuccess && !blocked && (!needsReason || reason.trim() !== '');
  const formula = finals.state.formula;

  const submit = async () => {
    if (!ready) return;
    setError(null);
    try {
      const result = await close.mutateAsync({ version, reason: needsReason ? reason.trim() : null });
      notify.success(result.debtsOpened > 0 ? `Відомість закрито. Відкрито ${debtsText(result.debtsOpened)}.` : 'Відомість закрито');
      onClose();
    } catch (failure) {
      // 422 — з’явився блокер чи нове попередження, 409 — журнал щойно змінився: перечитати чек-лист і лишити вікно
      if (isApiError(failure) && (failure.status === 409 || failure.status === 422)) {
        setError(failure.message);
        void check.refetch();
      } else {
        notify.error(failure, 'Відомість не закрито');
      }
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="md"
        title="Закрити відомість"
        description="Після закриття оцінки, КП і підсумкову вже не змінити. Відкрити відомість знову може лише адміністратор, указавши причину."
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" form={formId} variant="primary" disabled={!ready} loading={close.isPending}>
              Закрити відомість
            </Button>
          </>
        }
      >
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {check.isError ? (
            <ErrorState error={check.error} title="Перевірки не завантажено" onRetry={() => void check.refetch()} retrying={check.isFetching} />
          ) : !check.data ? (
            <LoadingRegion label="Перевіряємо відомість…">
              <SkeletonText lines={3} />
            </LoadingRegion>
          ) : (
            <ul aria-label="Перевірки перед закриттям" className="flex flex-col divide-y divide-separator">
              {checklist.map((item) => (
                <CheckRow key={item.code} severity={item.severity}>
                  {item.detail}
                </CheckRow>
              ))}
              {!checklist.some((item) => item.code === 'FINALS_MISSING') ? <CheckRow severity="OK">Підсумкова є в усіх студентів.</CheckRow> : null}
              <CheckRow severity="OK">{`Формула «${formulaText(formulaEffective(formula))}»${formula.scope === 'COLLEGE' ? ' (як у коледжі)' : ''}.`}</CheckRow>
              {debts === 0 ? <CheckRow severity="OK">Академборгів не відкриється.</CheckRow> : null}
            </ul>
          )}
          {blocked ? (
            <p className="text-caption text-danger" role="note">
              Спершу виправте те, що позначено хрестиком: закрити відомість поки не можна.
            </p>
          ) : null}
          {needsReason ? (
            <Field label="Причина" required hint="Ви закриваєте чужу відомість як адміністратор: причину побачать в історії журналу.">
              <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
            </Field>
          ) : null}
          {error ? (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface ReopenFinalsDialogProps {
  gradebookId: Uuid;
  finals: FinalsDto;
  onClose: () => void;
}

/** Відкрити закриту відомість (лише ADMIN, DEC-23): причина обовʼязкова, версія — та, що зараз на екрані. */
export function ReopenFinalsDialog({ gradebookId, finals, onClose }: ReopenFinalsDialogProps) {
  const reopen = useReopenFinals(gradebookId);
  const formId = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!reason.trim()) return;
    setError(null);
    try {
      await reopen.mutateAsync({ version: finals.state.version, reason: reason.trim() });
      notify.success('Відомість відкрито: оцінки знову можна змінювати');
      onClose();
    } catch (failure) {
      if (isApiError(failure) && (failure.status === 409 || failure.status === 428)) setError(failure.message);
      else notify.error(failure, 'Відомість не відкрито');
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="sm"
        title="Відкрити відомість"
        description="Викладач знову зможе змінювати оцінки. Відкриті академборги лишаються до наступного закриття. Причину побачать в історії журналу."
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" form={formId} variant="primary" disabled={reason.trim() === ''} loading={reopen.isPending}>
              Відкрити відомість
            </Button>
          </>
        }
      >
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Field label="Причина" required>
            <Input value={reason} onChange={(event) => setReason(event.target.value)} autoFocus maxLength={500} />
          </Field>
          {error ? (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface FinalsSheetProps {
  finals: FinalsDto;
  students: readonly GradebookStudentDto[];
  onClose: () => void;
}

/**
 * Підсумкові на телефоні: список студентів з оцінкою праворуч; дотик розгортає те саме пояснення стрічкою, що й
 * поповер сітки. Нижче 768 px — шторка знизу.
 */
export function FinalsSheet({ finals, students, onClose }: FinalsSheetProps) {
  const [open, setOpen] = useState<string | null>(null);
  const byStudent = new Map(finals.finals.map((s) => [s.studentId, s]));
  const closed = finals.state.closed;
  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent size="md" title="Підсумкові за семестр" description={closed ? 'Відомість закрито: підсумкові вже не зміняться.' : 'Рахуються за формулою журналу.'}>
        <ul aria-label="Підсумкові студентів" className="-mx-2 flex flex-col">
          {students.map((row) => {
            const final = byStudent.get(row.student.id);
            if (!final) return null;
            const expanded = open === row.student.id;
            const panelId = `final-${row.student.id}`;
            const bad = final.status === 'NOT_CERTIFIED' || final.passed === false;
            return (
              <li key={row.student.id} className="border-b border-separator last:border-b-0">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={expanded ? panelId : undefined}
                  onClick={() => setOpen(expanded ? null : row.student.id)}
                  className="flex min-h-12 w-full items-center gap-3 rounded-control px-2 text-start outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                >
                  <span className="w-6 shrink-0 text-end text-caption text-muted figures">{row.position}</span>
                  <span className="min-w-0 flex-1 truncate text-ui text-primary">{row.student.shortName}</span>
                  <span className={cn('figures text-cell', final.status === 'INCOMPLETE' ? 'text-muted' : bad ? 'font-[750] text-danger' : 'font-[750] text-primary')}>
                    {finalText(final)}
                  </span>
                  <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-muted transition-transform duration-150 motion-reduce:transition-none', expanded && 'rotate-180')} />
                </button>
                {expanded ? (
                  <div id={panelId} className="px-2 pt-1 pb-3">
                    <FinalExplanation final={final} formula={finals.state.formula} closed={closed} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
