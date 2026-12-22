import { BellRing, CalendarPlus, CircleCheck, DoorOpen, PencilLine, UserRoundPen, Undo2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useBells } from '@/api/meta';
import type { ChangeDto, Uuid } from '@/api/types';
import { Button, MoreMenu, type MoreMenuItem } from '@/components/ui';
import { useFocusRescue } from '@/hooks/useFocusRescue';
import { changeTimes } from '@/lib/change-pairs';
import { cn } from '@/lib/cn';
import { changeSummary, movedRoomText } from '../format';
import { canEditRoom, isOpenObjection, lessonState, noticeAnswer, removesLesson, revisionOf } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';
import { DecisionEditor, type DecisionEdit } from './DecisionEditors';
import { prefillFromDeclined, prefillFromPublished, standaloneHeading, type NewChangePrefill } from './new-change';
import type { DecisionBusy } from './useDecisionActions';
import { useOwnTeacherNotice, useTeacherReply } from './useTeacherReply';

const STATUS_WORD: Record<ChangeDto['status'], string> = {
  DRAFT: 'чернетка',
  PENDING_CONFIRMATION: 'чекає відповіді',
  CONFIRMED: 'підтверджено',
  DECLINED: 'відмова',
  CANCELLED: 'скасовано',
  APPLIED: 'у розпорядженні',
};

/** Опублікована зміна, яку вже вирішено інакше: сама вона лишається в розпорядженні, а діє новіша. */
const REVISION_WORD = { corrected: 'змінено виправленням', prepared: 'у розпорядженні, зміну вже підготовлено' } as const;

/** Причину цих змін розпорядження не друкує (додаткова пара, аудиторія) або вона лише одна («Вичит.»). */
const FIXED_REASON: ReadonlySet<ChangeDto['kind']> = new Set(['ADDITIONAL', 'ROOM_CHANGE', 'DISCIPLINE_FINISHED']);

interface RowActions {
  onCancel: (change: ChangeDto) => void;
  /** Диспетчер домовився сам: зміна підтверджена без відповіді викладача. */
  onConfirm: (change: ChangeDto) => void;
  /** Нагадати про прохання чи надіслати його ще раз після відмови. */
  onResend: (change: ChangeDto) => void;
  /** Що зараз виконується над зміною. */
  busyFor: (changeId: Uuid) => DecisionBusy | null;
  /** Інше рішення для тієї самої пари: після відмови викладача — лише інший викладач, після публікації — будь-яке. */
  onReplace: (prefill: NewChangePrefill) => void;
}

interface StandaloneChangesProps extends RowActions {
  changes: readonly ChangeDto[];
  /** Усі зміни періоду, з відсутностями теж: серед них може бути та, що вже змінила опубліковану. */
  allChanges: readonly ChangeDto[];
  showDates: boolean;
  /** Зміна, на яку вело посилання (зі стрічки подій): рядок підсвічено, на нього переводиться фокус. */
  targetId?: Uuid | null;
  /** Ref рядка цілі: сторінка переводить на нього фокус і прокручує до нього. */
  targetRef?: (element: HTMLLIElement | null) => void;
}

/**
 * Список «Інші зміни»: додаткові пари, заміни аудиторій і ручні заміни, що не повʼязані з відсутністю, і опубліковані
 * рішення, чию відсутність потім скасували. Без нього їх не було б видно на цій сторінці — лише в розпорядженні.
 */
export function StandaloneChanges({ changes, targetId = null, targetRef, ...row }: StandaloneChangesProps) {
  const ownNotice = useOwnTeacherNotice(changes);
  if (changes.length === 0) return null;
  return (
    <section aria-labelledby="standalone-heading" className="flex flex-col gap-1">
      <h2 id="standalone-heading" className="px-3 pt-2 text-ui font-[650] text-secondary">
        Інші зміни
      </h2>
      <ul className="flex flex-col gap-0.5">
        {changes.map((change) => (
          <StandaloneRow key={change.id} change={change} targetRef={change.id === targetId ? targetRef : undefined} target={change.id === targetId} ownNotice={ownNotice} {...row} />
        ))}
      </ul>
    </section>
  );
}

interface StandaloneRowProps extends RowActions, Pick<StandaloneChangesProps, 'allChanges' | 'showDates' | 'targetRef'> {
  change: ChangeDto;
  target: boolean;
  /** Чи має диспетчер сам повідомити викладача знятої чи перенесеної пари: один запит на весь список. */
  ownNotice: ReturnType<typeof useOwnTeacherNotice>;
}

/** Одна зміна: що, у якому вона стані й що з нею можна зробити — ті самі дії, що й у картці рішення пари відсутнього. */
function StandaloneRow({ change, allChanges, showDates, target, targetRef, ownNotice, onCancel, onConfirm, onResend, busyFor, onReplace }: StandaloneRowProps) {
  const name = useTeacherLabel();
  const [edited, setEdited] = useState<DecisionEdit | null>(null);
  // натиснута кнопка зникає разом зі своїм станом: фокус лишається на цій зміні
  const rowRef = useRef<HTMLLIElement | null>(null);
  const headingRef = useRef<HTMLSpanElement>(null);
  useFocusRescue(rowRef, headingRef);

  const declined = change.status === 'DECLINED';
  // призначений викладач сам відсутній: зміна не відбудеться, і підтверджувати чи публікувати її сервер не дасть
  const absent = change.assignedTeacherAbsent === true;
  const state = lessonState(change, absent);
  const revision = revisionOf(change, allChanges);
  // «Не можу» після публікації: пара просить іншого рішення так само, як після звичайної відмови
  const objected = isOpenObjection(change, allChanges);
  // кінець пари потрібен там, де чекаємо викладача (відповіді на прохання чи звістки про призначену заміну) або маємо
  // повідомити його самі
  const waiting = state === 'pending' || declined || noticeAnswer(change) === 'waiting';
  const bells = useBells(waiting || ownNotice(change, null) ? change.date : null);
  const { endsAt } = changeTimes(change, bells.data?.slots);
  const reply = useTeacherReply(change, state, endsAt);
  const pending = state === 'pending';
  const busy = busyFor(change.id);

  // відмова: пари немає, доки диспетчер не обере іншого викладача чи не прибере її
  const retry = declined ? prefillFromDeclined(change) : objected ? prefillFromPublished(change) : null;
  // опубліковану core вже не скасовує — її змінює нове рішення (якщо його ще немає)
  const revise = revision || objected ? null : prefillFromPublished(change);
  const canEdit: Record<DecisionEdit, boolean> = {
    room: !absent && canEditRoom(change),
    reason: !absent && change.status !== 'APPLIED' && !FIXED_REASON.has(change.kind),
  };
  const editing = edited && canEdit[edited] ? edited : null;

  const menu: MoreMenuItem[] = [];
  if (canEdit.room && editing !== 'room') {
    menu.push({ label: 'Змінити аудиторію', icon: <DoorOpen aria-hidden="true" />, onSelect: () => setEdited('room') });
  }
  if (canEdit.reason && editing !== 'reason') {
    menu.push({ label: 'Змінити причину', icon: <PencilLine aria-hidden="true" />, onSelect: () => setEdited('reason') });
  }
  if (revise) {
    const removed = removesLesson(change);
    menu.push({
      label: removed ? 'Повернути пару' : 'Змінити рішення',
      icon: removed ? <CalendarPlus aria-hidden="true" /> : <PencilLine aria-hidden="true" />,
      onSelect: () => onReplace(revise),
    });
  } else if (change.status !== 'APPLIED') {
    menu.push({
      label: declined ? 'Прибрати зміну' : 'Скасувати зміну',
      icon: <Undo2 aria-hidden="true" />,
      tone: 'danger',
      onSelect: () => onCancel(change),
      separatorBefore: menu.length > 0,
    });
  }

  let status: string = STATUS_WORD[change.status];
  if (absent) status = 'замінник відсутній, скасуйте зміну';
  else if (objected) status = 'у розпорядженні, викладач не може';
  else if (revision) status = REVISION_WORD[revision];
  else if (change.absenceId !== null && change.status === 'APPLIED') status = 'у розпорядженні, а відсутність уже скасовано';
  else if (reply.needsCall) status = 'потрібен дзвінок';
  else if (reply.pending) status = `${status} · ${reply.pending.label}`;
  const asks = declined || objected || reply.needsCall || reply.pending?.overdue;
  const movedRoom = movedRoomText(change);
  // замінену виправленням зміну викладач уже не веде: про неї йому не кажемо
  const warning = revision ? null : reply.sentence?.tone === 'warn' ? reply.sentence.text : ownNotice(change, endsAt);
  const canAsk = reply.canAsk && !absent && change.new.teacher !== null && !change.secondSubgroup;

  return (
    <li
      ref={(element) => {
        rowRef.current = element;
        targetRef?.(element);
      }}
      tabIndex={target ? -1 : undefined}
      aria-current={target ? 'true' : undefined}
      className={cn(
        'flex flex-col gap-2 rounded-popover px-3 py-2',
        // та сама заливка, що й в обраної пари: видно, до якої зміни привело посилання
        target && 'bg-selected focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
      )}
    >
      <span className="flex items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            ref={headingRef}
            tabIndex={-1}
            className="rounded-tag text-cell font-[650] text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {standaloneHeading(change, showDates)}
          </span>
          <span className="text-caption text-pretty text-secondary">{changeSummary(change, name)}</span>
          {movedRoom ? <span className="text-caption text-secondary">{movedRoom}</span> : null}
          <span className={cn('text-caption', absent ? 'font-semibold text-cancel' : asks ? 'font-semibold text-change' : 'text-muted')}>{status}</span>
        </span>
        {menu.length > 0 ? <MoreMenu label={`Дії зі зміною: ${standaloneHeading(change, true)}`} items={menu} /> : null}
      </span>
      {warning ? (
        <p role="status" className="text-caption text-pretty text-change">
          {warning}
        </p>
      ) : null}
      {editing ? <DecisionEditor key={editing} edit={editing} change={change} onDone={() => setEdited(null)} /> : null}
      {retry || pending || canAsk ? (
        <span className="flex flex-wrap gap-2">
          {retry ? (
            <Button size="sm" variant="secondary" iconStart={<UserRoundPen aria-hidden="true" className="size-4" />} onClick={() => onReplace(retry)}>
              {objected ? 'Змінити рішення' : 'Інший викладач…'}
            </Button>
          ) : null}
          {pending ? (
            <Button
              size="sm"
              variant={reply.needsCall || reply.over ? 'primary' : 'secondary'}
              iconStart={<CircleCheck aria-hidden="true" className="size-4" />}
              loading={busy === 'confirm'}
              disabled={busy !== null && busy !== 'confirm'}
              onClick={() => onConfirm(change)}
            >
              Підтвердити за викладача
            </Button>
          ) : null}
          {canAsk ? (
            <Button
              size="sm"
              variant="secondary"
              iconStart={<BellRing aria-hidden="true" className="size-4" />}
              loading={busy === 'resend'}
              disabled={busy !== null && busy !== 'resend'}
              onClick={() => onResend(change)}
            >
              {declined ? 'Надіслати прохання ще раз' : reply.viaTelegram ? 'Нагадати в Telegram' : 'Нагадати'}
            </Button>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}
