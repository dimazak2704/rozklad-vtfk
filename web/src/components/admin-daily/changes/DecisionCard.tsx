import { BellRing, CalendarPlus, CircleCheck, DoorOpen, FileText, PencilLine, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ChangeDto, IsoTime, TeacherRef, Uuid } from '@/api/types';
import { Button, buttonClass, MoreMenu, type MoreMenuItem } from '@/components/ui';
import { changePairs } from '@/lib/change-pairs';
import { cn } from '@/lib/cn';
import { formatDayMonth, formatInstantTime } from '@/lib/date';
import { ChangeTimeline } from '../ChangeTimeline';
import { decisionSummary, movedRoomText, newSideText, originalSideText, reasonWords } from '../format';
import { canEditRoom, mustCancelFirst, noticeAnswer, orderHref, removesLesson, type LessonState } from '../model';
import { StateText } from '../StateBadge';
import { useTeacherLabel } from '../useTeacherLabel';
import { DecisionEditor, type DecisionEdit } from './DecisionEditors';
import { useTeacherReply, type Sentence } from './useTeacherReply';

interface DecisionCardProps {
  change: ChangeDto;
  state: LessonState;
  /** Кінець пари за дзвінками (для блоку — останньої): після нього викладача вже не питають. */
  lessonEndsAt?: IsoTime | null;
  /** Замінник, якого теж не буде, коли він відомий: пару поділено на двох, а відсутній лише один. */
  absentSubstitute?: TeacherRef | null;
  /** Опубліковані рішення, які `change` змінило чи змінює виправленням, найдавніше перше (`LessonEntry.replaced`). */
  replaced?: readonly ChangeDto[];
  /** Чинні зміни після публікації, які рішення не заміняють: інша аудиторія чи одна з кількох його пар. */
  later?: readonly ChangeDto[];
  /** Додаткова пара, якою зняту вже повернули (`LessonEntry.returned`): вдруге її не пропонуємо. */
  returned?: ChangeDto;
  busy: 'resend' | 'confirm' | 'cancel' | null;
  onResend: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  /** Інше рішення замість опублікованого (саме воно вже не скасовується). */
  onRevise: () => void;
}

const WORD: Record<LessonState, string> = {
  uncovered: 'Потрібне рішення',
  declined: 'Відмова',
  substituteAbsent: 'Замінник відсутній',
  teacherKept: 'Без викладача',
  objected: 'Потрібне виправлення',
  pending: 'Чекає відповіді',
  confirmed: 'Підтверджено',
  cancelled: 'Пари не буде',
  applied: 'У розпорядженні',
};

/**
 * Ухвалене рішення щодо пари: стан словом, «було → стало» (старе закреслено), одне речення про те, що
 * далі, і до двох дій; рідші дії (змінити аудиторію чи причину, скасувати рішення) — у «⋯». Історія — на вимогу.
 */
export function DecisionCard({
  change,
  state,
  lessonEndsAt = null,
  absentSubstitute = null,
  replaced = [],
  later = [],
  returned,
  busy,
  onResend,
  onConfirm,
  onCancel,
  onRevise,
}: DecisionCardProps) {
  // натиснута кнопка не вимикається, а лише показує «Виконується» (Button з loading сам ігнорує повторне
  // натискання): вимкнена кнопка втрачає фокус, і клавіатура опинялася на body. Вимикаються лише інші дії
  const otherBusy = (action: NonNullable<DecisionCardProps['busy']>) => busy !== null && busy !== action;
  const { over, needsCall, canAsk, viaTelegram, sentence: replySentence } = useTeacherReply(change, state, lessonEndsAt);
  const name = useTeacherLabel();
  const substitute = change.new.teacher ? name(change.new.teacher) : 'Викладач';
  const canCancel = state === 'pending' || state === 'confirmed' || state === 'cancelled';
  // рішення, з яким пари не буде кому провести: єдиний крок далі — скасувати його
  const cancelFirst = mustCancelFirst(state);
  const roomOnly = change.kind === 'ROOM_CHANGE';
  // «було» — пара з розкладу: у ланцюжку її знає перше рішення, а останнє — лише те, що стояло перед ним
  const first = replaced[0] ?? change;
  const previous = replaced.findLast((other) => other.kind !== 'ROOM_CHANGE') ?? replaced.at(-1);
  const movedRoom = movedRoomText(change, first);
  // форма належить своїй зміні: у новому рішенні тієї ж пари її вже немає
  const [edited, setEdited] = useState<{ id: Uuid; edit: DecisionEdit } | null>(null);
  // core дозволяє правити відкриті й відхилені рішення, крім тих, чий замінник відсутній (409); «вичитано» має лише одну причину
  const canEditReason =
    state !== 'applied' && state !== 'objected' && state !== 'uncovered' && state !== 'substituteAbsent' && change.kind !== 'DISCIPLINE_FINISHED';
  const canMoveRoom = (state === 'pending' || state === 'confirmed') && canEditRoom(change);
  const editing = edited?.id === change.id && (edited.edit === 'room' ? canMoveRoom : canEditReason) ? edited.edit : null;

  // одне речення про те, що далі (найважливіше з можливих)
  let sentence: Sentence | null = null;
  if (state === 'substituteAbsent') {
    const who = absentSubstitute ? name(absentSubstitute) : change.secondSubgroup ? 'Один із двох замінників' : substitute;
    sentence = { tone: 'alert', text: `${who} теж відсутній на цій парі. Скасуйте рішення й оберіть інше.` };
  } else if (state === 'teacherKept') {
    const teacher = change.original.teacher ? name(change.original.teacher) : 'Викладач';
    sentence = {
      tone: 'alert',
      text: roomOnly
        ? `Змінено лише аудиторію, а ${teacher} відсутній. Скасуйте заміну аудиторії, щоб обрати рішення для пари.`
        : `За цим рішенням пару веде ${teacher}, а цього викладача не буде. Скасуйте рішення й оберіть інше.`,
    };
  } else if (state === 'objected') {
    sentence = {
      tone: 'alert',
      text: `${substitute} не може провести пару, а розпорядження вже опубліковане. Оберіть інше рішення — воно піде у виправлення.`,
    };
  } else if (replySentence) {
    sentence = replySentence;
  } else if (noticeAnswer(change) === 'ok') {
    sentence = {
      tone: 'plain',
      text: (
        <>
          Викладач підтвердив{change.respondedAt ? <span className="figures"> о {formatInstantTime(change.respondedAt)}</span> : null}.
        </>
      ),
    };
  } else if (state === 'confirmed' || state === 'cancelled') {
    sentence = {
      tone: 'plain',
      text: (
        <>
          <Link to={`/admin/orders?date=${change.date}`} className="font-semibold text-accent underline-offset-4 hover-fine:underline">
            Переглянути чернетку на {formatDayMonth(change.date)}
          </Link>
        </>
      ),
    };
  }

  const more: MoreMenuItem[] = [];
  if (canMoveRoom && editing !== 'room') {
    more.push({ label: 'Змінити аудиторію', icon: <DoorOpen aria-hidden="true" />, onSelect: () => setEdited({ id: change.id, edit: 'room' }) });
  }
  if (canEditReason && editing !== 'reason') {
    more.push({ label: 'Змінити причину', icon: <PencilLine aria-hidden="true" />, onSelect: () => setEdited({ id: change.id, edit: 'reason' }) });
  }
  if (canCancel) {
    more.push({ label: 'Скасувати рішення', icon: <Undo2 aria-hidden="true" />, onSelect: onCancel, tone: 'danger', separatorBefore: more.length > 0 });
  }

  return (
    <section
      aria-label="Рішення щодо пари"
      className={cn(
        'flex flex-col gap-3 rounded-popover border-s-4 px-4 py-3.5',
        state === 'declined' || cancelFirst
          ? 'border-danger bg-danger-subtle'
          : state === 'pending'
            ? 'border-accent-subtle bg-today-wash'
            : 'border-separator bg-sunken',
      )}
    >
      <div className="flex min-h-9 items-center justify-between gap-2">
        <StateText state={state} className="text-ui">
          {WORD[state]}
        </StateText>
        {more.length > 0 ? <MoreMenu items={more} label="Ще дії з рішенням" /> : null}
      </div>

      {roomOnly ? (
        <p className="text-cell font-[650] text-primary">{decisionSummary(change, name)}</p>
      ) : !removesLesson(change) ? (
        <p className="flex flex-wrap items-baseline gap-x-2 text-cell">
          <s className="text-muted decoration-[var(--fill-muted)]">{originalSideText(first, name)}</s>
          <span aria-hidden="true" className="text-muted">
            →
          </span>
          <span className="sr-only">замінено на</span>
          <span className="font-[650] text-primary">{newSideText(change, name)}</span>
        </p>
      ) : (
        <p className="text-cell">
          <s className="text-muted decoration-[var(--fill-cancel)]">{originalSideText(first, name)}</s>{' '}
          <span className="font-[650] text-cancel">— {change.kind === 'CANCEL' ? 'пари не буде' : 'вичитано, пари не буде'}</span>
        </p>
      )}

      {/* аудиторія в заголовку — з розкладу; куди перейде пара, каже лише рішення */}
      {movedRoom ? <p className="text-ui text-primary">{movedRoom}</p> : null}

      {/* нове рішення замість опублікованого: що люди бачать у розпорядженні, доки виправлення не вийшло */}
      {previous ? (
        <p className="text-ui text-secondary">
          {state === 'applied' || state === 'objected' ? 'До виправлення було' : 'Піде у виправлення. У розпорядженні поки що'}: {decisionSummary(previous, name)}
        </p>
      ) : null}
      {later.length > 0 ? (
        <div className="text-ui text-secondary">
          <p>Змінено після публікації:</p>
          <ul>
            {later.map((other) => (
              <li key={other.id} className="text-primary">
                {[
                  // з кількох пар рішення (блок, поділ) змінили одну — кажемо, яку саме
                  change.pairTo > change.pairFrom ? changePairs(other) : null,
                  change.secondSubgroup && other.subgroup > 0 ? `${other.subgroup}\u00a0п/г` : null,
                  decisionSummary(other, name),
                  other.status === 'APPLIED' ? null : 'піде у виправлення',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {returned ? (
        <p className="text-ui text-primary">
          {returned.status === 'APPLIED' ? 'Пару повернуто додатковою' : 'Пару повертаємо додатковою, вона піде у виправлення'}: {newSideText(returned, name)}
        </p>
      ) : null}

      {sentence ? (
        <p
          role={sentence.tone === 'plain' ? 'status' : 'alert'}
          className={cn('text-ui', sentence.tone === 'alert' ? 'text-danger' : sentence.tone === 'warn' ? 'text-change' : 'text-secondary')}
        >
          {sentence.text}
        </p>
      ) : null}

      {/* чому відмовився викладач — його слова окремим рядком; «Причина» нижче — це код розпорядження, а не його мотив */}
      {state === 'declined' && change.responseComment ? (
        <p className="text-ui text-secondary">
          {substitute}: «{change.responseComment}»
        </p>
      ) : null}
      <p className="text-caption text-secondary">
        Причина в розпорядженні: <span className="text-secondary">{reasonWords(change.reasonCode, change.reasonText)}</span>
      </p>
      {editing ? <DecisionEditor edit={editing} change={change} onDone={() => setEdited((now) => (now?.id === change.id ? null : now))} /> : null}

      {change.history.length > 0 ? (
        <details>
          <summary className="inline-flex min-h-8 cursor-pointer list-none items-center rounded-tag text-ui font-semibold text-accent underline-offset-4 hover-fine:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            Історія рішення
          </summary>
          <ChangeTimeline change={change} className="mt-2" />
        </details>
      ) : null}

      {state === 'applied' || state === 'objected' ? (
        <div className="flex flex-wrap gap-2">
          {returned ? null : (
            <Button
              size="sm"
              variant={state === 'objected' ? 'primary' : 'secondary'}
              onClick={onRevise}
              iconStart={removesLesson(change) ? <CalendarPlus aria-hidden="true" className="size-4" /> : <PencilLine aria-hidden="true" className="size-4" />}
            >
              {removesLesson(change) ? 'Повернути пару' : 'Змінити рішення'}
            </Button>
          )}
          {/* саме той документ, у який внесено заміну: на дату їх буває кілька (розпорядження, доповнення) */}
          <Link
            to={change.orderId ? orderHref({ id: change.orderId, date: change.date }) : `/admin/orders?date=${change.date}`}
            className={buttonClass({ variant: 'secondary', size: 'sm' })}
          >
            <FileText aria-hidden="true" className="size-4" />
            Відкрити розпорядження
          </Link>
        </div>
      ) : state === 'pending' || (state === 'declined' && canAsk) || cancelFirst ? (
        <div className="flex flex-wrap gap-2">
          {state === 'pending' && canAsk ? (
            <Button size="sm" variant="secondary" loading={busy === 'resend'} disabled={otherBusy('resend')} onClick={onResend} iconStart={<BellRing aria-hidden="true" className="size-4" />}>
              {viaTelegram ? 'Нагадати в Telegram' : 'Нагадати'}
            </Button>
          ) : null}
          {state === 'pending' ? (
            <Button
              size="sm"
              variant={needsCall || over ? 'primary' : 'secondary'}
              loading={busy === 'confirm'}
              disabled={otherBusy('confirm')}
              onClick={onConfirm}
              iconStart={<CircleCheck aria-hidden="true" className="size-4" />}
            >
              Підтвердити за викладача
            </Button>
          ) : null}
          {state === 'declined' && canAsk ? (
            // core не дає підтвердити відхилену заміну (422 CHANGE_DECLINED): викладача питаємо ще раз
            <Button size="sm" variant="secondary" loading={busy === 'resend'} disabled={otherBusy('resend')} onClick={onResend} iconStart={<BellRing aria-hidden="true" className="size-4" />}>
              Надіслати прохання ще раз
            </Button>
          ) : null}
          {cancelFirst ? (
            <Button size="sm" variant="secondary" loading={busy === 'cancel'} disabled={otherBusy('cancel')} onClick={onCancel} iconStart={<Undo2 aria-hidden="true" className="size-4" />}>
              {roomOnly ? 'Скасувати заміну аудиторії' : 'Скасувати рішення'}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
