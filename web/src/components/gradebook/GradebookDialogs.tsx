import { CircleExclamationPoint } from 'lucide-react';
import { useId, useState } from 'react';
import type { GradebookDto, GradebookEntryDto } from '@/api/types';
import { DraftButton } from '@/components/ai/DraftButton';
import { Button, Checkbox, Dialog, DialogContent, Field, Input, Textarea } from '@/components/ui';
import { cellText, cellCaption, auditMoment } from './grid-model';
import { cellsCount, valueText, type CellProblem, type CellValue } from './editing';
import type { FailedWrite, RejectedWrite } from './useGradebookWriter';

const COMMENT_MAX = 500;

/** Значення клітинки словами: «8 в», «порожньо»; коментар — окремо. */
function describeMine(value: CellValue | null): string {
  if (!value) return 'порожньо';
  const text = valueText(value);
  const parts = [text || 'без оцінки'];
  if (value.comment) parts.push(`коментар: ${value.comment}`);
  return parts.join(' · ');
}

function describeCurrent(entry: GradebookEntryDto | null, gradebook: GradebookDto, today: string): string {
  if (!entry) return 'порожньо (клітинку прибрали)';
  const marks = new Map(gradebook.marks.map((m) => [m.id, m]));
  const parts = [cellText(entry, marks) || 'без оцінки'];
  if (entry.comment) parts.push(`коментар: ${entry.comment}`);
  if (entry.updatedBy) parts.push(`${entry.updatedBy} ${auditMoment(entry.updatedAt, today)}`);
  return parts.join(' · ');
}

interface ConflictDialogProps {
  gradebook: GradebookDto;
  failed: FailedWrite | null;
  today: string;
  onResolve: (keepMine: boolean) => void;
}

/**
 * Конфлікт версій (§5 «CONFLICT»): клітинку змінив хтось інший після того, як я її побачив. Нічого не збережено;
 * людина бачить обидва значення й вирішує сама — записати своє поверх чи залишити як у журналі.
 */
export function ConflictDialog({ gradebook, failed, today, onResolve }: ConflictDialogProps) {
  const others = failed ? failed.changes.length - failed.conflicts.length : 0;
  return (
    <Dialog open={failed !== null} onOpenChange={(open) => (open ? undefined : onResolve(false))}>
      {failed ? (
        <DialogContent
          size="md"
          title={failed.conflicts.length === 1 ? 'Клітинку вже змінив хтось інший' : `Хтось інший уже змінив ${cellsCount(failed.conflicts.length)}`}
          description={`Поки ви редагували, значення на сервері змінилося. Дію «${failed.options.label}» не збережено.`}
          footer={
            <>
              <Button variant="secondary" onClick={() => onResolve(false)}>
                Залишити як у журналі
              </Button>
              <Button variant="primary" onClick={() => onResolve(true)}>
                Записати моє
              </Button>
            </>
          }
        >
          <ul className="flex flex-col gap-3">
            {failed.conflicts.map((item) => (
              <li key={item.key} className="flex flex-col gap-1 rounded-control border border-separator px-3 py-2.5">
                <p className="text-ui font-[650] text-primary">{cellCaption(gradebook, item.columnId, item.studentId)}</p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-caption">
                  <dt className="text-secondary">Ваше значення</dt>
                  <dd className="font-[650] text-primary">{describeMine(item.mine)}</dd>
                  <dt className="text-secondary">Зараз у журналі</dt>
                  <dd className="font-[650] text-change">{describeCurrent(item.current, gradebook, today)}</dd>
                </dl>
              </li>
            ))}
          </ul>
          {others > 0 ? (
            <p className="mt-3 text-caption text-secondary">Решту клітинок дії ({others}) буде записано за будь-якого вибору.</p>
          ) : null}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

interface RejectedPanelProps {
  gradebook: GradebookDto;
  rejected: RejectedWrite;
  onDismiss: () => void;
}

/** Сервер відхилив дію (атомарний пакет): нічого не збережено, клітинки з причинами — над сіткою й обведені в ній. */
export function RejectedPanel({ gradebook, rejected, onDismiss }: RejectedPanelProps) {
  return (
    <section role="alert" aria-label="Зміни не збережено" className="flex flex-col gap-2 rounded-control border border-cancel bg-danger-subtle px-4 py-3 text-ui">
      <div className="flex items-start gap-2">
        <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
        <p className="min-w-0 flex-1 font-[650] text-danger">
          «{rejected.label}» не збережено: {rejected.rejections.length === 1 ? 'одну клітинку' : cellsCount(rejected.rejections.length)} записати не можна, тож не записано нічого.
        </p>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Зрозуміло
        </Button>
      </div>
      <ul className="flex flex-col gap-1 ps-6 text-caption text-primary">
        {rejected.rejections.map((item) => (
          <li key={item.key}>
            <span className="font-[650]">{cellCaption(gradebook, item.columnId, item.studentId)}</span>
            {item.text ? ` «${item.text}»` : ''} — {item.detail}
          </li>
        ))}
        {rejected.conflicts.map((item) => (
          <li key={item.key}>
            <span className="font-[650]">{cellCaption(gradebook, item.columnId, item.studentId)}</span> — клітинку вже змінив хтось інший.
          </li>
        ))}
      </ul>
    </section>
  );
}

interface PastePreviewDialogProps {
  open: boolean;
  label: string;
  problems: readonly CellProblem[];
  /** Скільки клітинок можна записати без проблемних. */
  writable: number;
  onWriteRest: () => void;
  onCancel: () => void;
}

/** До запису: частину клітинок вставки (заповнення) записати не можна. Можна записати решту або нічого. */
export function PastePreviewDialog({ open, label, problems, writable, onWriteRest, onCancel }: PastePreviewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onCancel())}>
      {open ? (
        <DialogContent
          size="md"
          title={`${label}: ${problems.length === 1 ? 'одну клітинку' : cellsCount(problems.length)} записати не можна`}
          description="Нічого ще не збережено. Запишіть лише правильні клітинки або скасуйте й виправте дані."
          footer={
            <>
              <Button variant="secondary" onClick={onCancel}>
                Скасувати
              </Button>
              <Button variant="primary" disabled={writable === 0} onClick={onWriteRest}>
                {writable === 0 ? 'Нема що записати' : `Записати решту (${writable})`}
              </Button>
            </>
          }
        >
          <ul aria-label="Клітинки, які не буде записано" className="flex max-h-72 flex-col gap-1 overflow-auto text-caption">
            {problems.map((problem) => (
              <li key={`${problem.row}:${problem.col}`}>
                <span className="font-[650] text-primary">{problem.cell}</span>
                {problem.text ? ` «${problem.text}»` : ''} — <span className="text-danger">{problem.reason}</span>
              </li>
            ))}
          </ul>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

interface CommentDialogProps {
  open: boolean;
  /** «Студент01 І., 01.09 пара 1» або «12 клітинок». */
  target: string;
  initial: string;
  /** Коментар уже видно студентові (для однієї клітинки; для виділення — false). */
  initialPublic?: boolean;
  /** `commentPublic` — показати коментар студентові (DEC-16); без тексту завжди false. */
  onSave: (comment: string | null, commentPublic: boolean) => void;
  onClose: () => void;
  /** Чернетка з ШІ для коментаря однієї клітинки (A-03): про кого й з чого почати. */
  draft?: { groupId: string; studentId: string; discipline: string; context: string };
}

/** Коментар до клітинки (чи всіх виділених): видно кутом у сітці й словами під нею. Порожній — прибрати. */
export function CommentDialog({ open, target, initial, initialPublic = false, onSave, onClose, draft }: CommentDialogProps) {
  const formId = useId();
  const [text, setText] = useState(initial);
  const [shown, setShown] = useState(initialPublic);
  const tooLong = text.trim().length > COMMENT_MAX;
  const empty = text.trim() === '';
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      {open ? (
        <DialogContent
          size="sm"
          title="Коментар"
          description={target}
          footer={
            <>
              <Button variant="secondary" onClick={onClose}>
                Скасувати
              </Button>
              <Button type="submit" form={formId} variant="primary" disabled={tooLong}>
                {text.trim() === '' && initial !== '' ? 'Прибрати коментар' : 'Зберегти'}
              </Button>
            </>
          }
        >
          <form
            id={formId}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (tooLong) return;
              onSave(text.trim() || null, shown && !empty);
            }}
          >
            <Field label="Текст коментаря" hint={`До ${COMMENT_MAX} символів`} error={tooLong ? `Не більше ${COMMENT_MAX} символів` : undefined}>
              <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} autoFocus />
            </Field>
            {draft ? (
              <DraftButton
                className="mt-2"
                kind="GRADE_COMMENT"
                groupId={draft.groupId}
                studentId={draft.studentId}
                discipline={draft.discipline}
                context={draft.context}
                onInsert={setText}
              />
            ) : null}
            <Checkbox
              className="mt-2"
              label="Коментар бачить студент"
              description={empty ? 'Спершу напишіть коментар.' : shown ? 'Студент побачить його у «Моїх оцінках».' : 'Інакше коментар бачите лише ви й інші викладачі журналу.'}
              checked={shown && !empty}
              disabled={empty}
              onCheckedChange={(value) => setShown(value === true)}
            />
          </form>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

interface ReasonDialogProps {
  open: boolean;
  onSubmit: (reason: string | null) => void;
}

/** Адміністратор пише в журнал лише з причиною (§11.2): її зберігає аудит. Питаємо один раз на сторінку. */
export function ReasonDialog({ open, onSubmit }: ReasonDialogProps) {
  const formId = useId();
  const [text, setText] = useState('');
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onSubmit(null))}>
      {open ? (
        <DialogContent
          size="sm"
          title="Причина змін"
          description="Ви змінюєте чужий журнал як адміністратор. Причину побачать в історії кожної клітинки."
          footer={
            <>
              <Button variant="secondary" onClick={() => onSubmit(null)}>
                Скасувати
              </Button>
              <Button type="submit" form={formId} variant="primary" disabled={text.trim() === ''}>
                Записати
              </Button>
            </>
          }
        >
          <form
            id={formId}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim()) onSubmit(text);
            }}
          >
            <Field label="Причина" required>
              <Input value={text} onChange={(event) => setText(event.target.value)} autoFocus maxLength={500} />
            </Field>
          </form>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
