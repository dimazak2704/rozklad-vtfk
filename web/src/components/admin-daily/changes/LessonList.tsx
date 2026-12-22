import { Pencil, UserRoundCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AbsenceDto, ChangeDto, IsoTime, Uuid } from '@/api/types';
import { HoverPeek, MoreMenu } from '@/components/ui';
import type { RegisterRef } from '@/hooks/useElementRegistry';
import { LessonDetails } from '@/components/schedule';
import { cn } from '@/lib/cn';
import { formatWeekdayDate } from '@/lib/date';
import { lineAttr } from '@/lib/discipline-color';
import { ABSENCE_REASON_LABEL } from '@/lib/labels';
import { ABSENCE_SOURCE_TEXT, absencePeriod, decisionSummary, momentText } from '../format';
import { lessonButtonId, noticeAnswer, removesLesson, type LessonEntry, type TeacherGroup } from '../model';
import { PendingCountdown, StateText } from '../StateBadge';
import type { TeacherLabel } from '../teacher-label';
import { useTeacherLabel } from '../useTeacherLabel';
import { useTeacherReply } from './useTeacherReply';

/** Хто відмовився і коли — тихий рядок аудиту під станом пари; відмова не сьогодні — з датою. */
function declinedLine(change: ChangeDto | null, name: TeacherLabel): string | null {
  if (!change) return null;
  const last = [...change.history].reverse().find((step) => step.to === 'DECLINED');
  if (!last) return null;
  return `Відмова: ${change.new.teacher ? name(change.new.teacher) : 'викладач'}, ${momentText(last.at)}`;
}

/** Скільки ще чекати відповіді; прохання до викладача не дійшло — відповіді не буде, тож замість відліку просимо подзвонити. */
function PendingLine({ change, endsAt }: { change: ChangeDto; endsAt: IsoTime | null }) {
  const { needsCall } = useTeacherReply(change, 'pending', endsAt);
  if (needsCall) return <span className="block text-change">потрібен дзвінок</span>;
  if (!change.confirmDeadline) return null;
  return (
    <span className="block font-normal text-secondary">
      <PendingCountdown deadline={change.confirmDeadline} lesson={{ date: change.date, endsAt }} />
    </span>
  );
}

/** Стан пари одним рядком: слово стану, далі — що саме вирішено. */
function StatusLine({ entry, name }: { entry: LessonEntry; name: TeacherLabel }) {
  const change = entry.change;
  // зняту пару вже повернули додатковою: «Пари не буде» тут було б неправдою
  const summary = entry.returned?.status === 'APPLIED' ? 'Пару повернуто' : change ? decisionSummary(change, name) : null;
  const rest = (content: ReactNode) => <span className="font-normal text-secondary"> · {content}</span>;
  switch (entry.state) {
    case 'uncovered':
      return <StateText state="uncovered">Потрібне рішення</StateText>;
    case 'declined':
      return (
        <StateText state="declined">
          <span>Відмова</span>
          {rest('потрібен інший варіант')}
        </StateText>
      );
    case 'substituteAbsent':
      return (
        <StateText state="substituteAbsent">
          <span>Замінник відсутній</span>
          {rest('скасуйте рішення')}
        </StateText>
      );
    case 'teacherKept':
      return (
        <StateText state="teacherKept">
          <span>Без викладача</span>
          {rest(entry.item.decision?.kind === 'ROOM_CHANGE' ? 'змінено лише аудиторію' : 'скасуйте рішення')}
        </StateText>
      );
    case 'objected':
      return (
        <StateText state="objected">
          <span>Потрібне виправлення</span>
          {rest(`${change?.new.teacher ? name(change.new.teacher) : 'викладач'} не може`)}
        </StateText>
      );
    case 'cancelled':
      return <StateText state="cancelled">Пари не буде</StateText>;
    case 'pending':
      // стан, під ним строк, а хто проведе — окремим тихим рядком нижче
      return (
        <>
          <StateText state="pending">
            <span className="whitespace-nowrap">Чекає відповіді</span>
            {/* строк — завжди окремим рядком під словом стану: так він не рветься й не починається з розділювача */}
            {change ? <PendingLine change={change} endsAt={entry.item.lesson.endsAt} /> : null}
          </StateText>
          {summary ? <span className="ps-4 text-caption text-secondary">{summary}</span> : null}
        </>
      );
    case 'confirmed':
    case 'applied': {
      const ok = noticeAnswer(change) === 'ok';
      return (
        <StateText state={entry.state}>
          <span>{entry.state === 'applied' ? 'У розпорядженні' : 'Підтверджено'}</span>
          {summary ? rest(summary) : null}
          {ok ? rest('викладач підтвердив') : null}
        </StateText>
      );
    }
  }
}

interface LessonRowProps {
  entry: LessonEntry;
  selected: boolean;
  pulsing: boolean;
  onSelect: (entry: LessonEntry) => void;
  name: TeacherLabel;
  /** Ref кнопки пари: на неї J/K переводять фокус. */
  buttonRef?: ReturnType<RegisterRef>;
}

function LessonRow({ entry, selected, pulsing, onSelect, name, buttonRef }: LessonRowProps) {
  const { lesson, date } = entry.item;
  const subgroup = lesson.subgroup > 0 ? `${lesson.subgroup} п/г` : null;
  const audit = entry.state === 'declined' ? declinedLine(entry.change, name) : null;
  // пару, яку вже замінили (інша дисципліна, викладач, обмін), розклад віддає скасованою — це звільнене місце.
  // Картка ж описує пару, як вона стоїть у розкладі, а що вирішено — каже рядок стану, без «Пари не буде» поруч.
  // Скасування і «вичитано» без нової дисципліни пару справді знімають — там «Пари не буде» правда
  const decision = entry.item.decision;
  const removed = entry.change ? removesLesson(entry.change) : decision?.kind === 'CANCEL' || decision?.kind === 'DISCIPLINE_FINISHED';
  const cardLesson =
    lesson.kind === 'CANCELLED' && decision && !removed
      ? { ...lesson, kind: 'REGULAR' as const, reasonText: null, original: null }
      : lesson;
  return (
    <li>
      {/* картка деталей — лише для миші: з клавіатури ті самі відомості є в панелі варіантів */}
      <HoverPeek
        side="left"
        contentClassName="hidden lg:block"
        // розклади з картки — у новій вкладці: екран рішення не губиться
        content={<LessonDetails lesson={cardLesson} date={date} newTab />}
      >
        <button
          type="button"
          ref={buttonRef}
          id={lessonButtonId(entry)}
          aria-current={selected ? 'true' : undefined}
          onClick={() => onSelect(entry)}
          className={cn(
            'grid w-full grid-cols-[3.25rem_minmax(0,1fr)] items-start gap-x-3 rounded-popover px-3 py-2.5 text-start',
            'transition-[background-color,box-shadow] duration-150 ease-out',
            'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
            // натискання — на крок темніша заливка без зсуву (як рядки «Потребують уваги»), обраний — на крок від свого тла
            selected
              ? 'bg-selected ring-1 ring-inset ring-[var(--border-color-accent-subtle)] active:bg-selected-hover active:duration-0'
              : 'hover-fine:bg-hover active:bg-active active:duration-0',
            pulsing && 'ring-2 ring-[var(--border-color-accent-subtle)] motion-safe:animate-[live-flash_1.8s_var(--ease-out)]',
          )}
        >
          <span className="flex flex-col">
            <span className={cn('font-display text-cell font-semibold figures', selected ? 'text-accent' : 'text-primary')}>{lesson.startsAt ?? `${lesson.pair}`}</span>
            <span className="text-caption text-secondary">{lesson.pair} пара</span>
          </span>
          <span className="flex min-w-0 flex-col gap-1">
            {/* головне — група й дисципліна: на крок більше за час і стан, код групи — Geologica, як скрізь */}
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-cell font-[650] text-primary">
              <span className="font-display font-semibold tracking-[0.01em]">{lesson.group.code}</span>
              {subgroup ? <span className="text-ui font-normal text-secondary">{subgroup}</span> : null}
              {/* кольорова крапка дисципліни сама відділяє її від групи — без «·» поруч (дві крапки підряд) */}
              <span className="ms-1 inline-flex min-w-0 items-center gap-1.5">
                <span {...lineAttr(lesson.discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
                <span className="truncate">{lesson.discipline.shortName}</span>
              </span>
              {lesson.room ? <span className="text-ui font-normal text-secondary">· ауд. {lesson.room.name}</span> : null}
            </span>
            <StatusLine entry={entry} name={name} />
            {audit ? <span className="text-caption text-muted">{audit}</span> : null}
          </span>
        </button>
      </HoverPeek>
    </li>
  );
}

interface LessonListProps {
  /** Відсутність і її пари; без пар — порожні `days`: дати й скасування відсутності потрібні й тоді. */
  group: TeacherGroup;
  /** Пари не прийшли: «пар немає» було б неправдою. */
  failed?: boolean;
  /** Чи показувати дату над парами (тиждень або багатоденна відсутність). */
  showDates: boolean;
  selectedKey: string | null;
  pulsing: ReadonlySet<Uuid>;
  onSelect: (entry: LessonEntry) => void;
  onEditAbsence: (absence: AbsenceDto) => void;
  onCancelAbsence: (absence: AbsenceDto) => void;
  /** Рядок над заголовком: «‹ Усі відсутні» на телефоні. */
  before?: ReactNode;
  /** Реєстр кнопок пар (ключ — `lessonButtonId`), щоб J/K переводили на них фокус. */
  registerLesson?: RegisterRef;
}

/** Середня колонка: пари обраного відсутнього (за датою), кожна зі станом рішення одним рядком. */
export function LessonList({ group, failed = false, showDates, selectedKey, pulsing, onSelect, onEditAbsence, onCancelAbsence, before, registerLesson }: LessonListProps) {
  const { absence } = group;
  const headingId = `absence-${absence.id}`;
  const name = useTeacherLabel();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2">
      {before}
      <header className="flex items-start justify-between gap-2 border-b border-separator px-3 pb-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={headingId} className="text-heading font-bold text-primary">
            {name(absence.teacher)}
          </h3>
          <p className="text-caption text-secondary">
            {absencePeriod(absence)} · {ABSENCE_REASON_LABEL[absence.reasonCategory].toLocaleLowerCase('uk')}
            <span className="text-muted"> · {ABSENCE_SOURCE_TEXT[absence.source]}</span>
          </p>
        </div>
        <MoreMenu
          label={`Дії з відсутністю: ${name(absence.teacher)}`}
          items={[
            { label: 'Змінити дати чи пари', icon: <Pencil aria-hidden="true" />, onSelect: () => onEditAbsence(absence) },
            {
              label: 'Викладач на місці — скасувати',
              icon: <UserRoundCheck aria-hidden="true" />,
              onSelect: () => onCancelAbsence(absence),
              tone: 'danger',
              separatorBefore: true,
            },
          ]}
        />
      </header>
      {group.days.length === 0 ? (
        <p className="px-3 py-2 text-ui text-secondary">
          {failed ? 'Пари не вдалося завантажити.' : 'У цей період пар у викладача немає, рішень не потрібно.'}
        </p>
      ) : (
        group.days.map((day) => (
          <div key={day.date} className="flex flex-col gap-0.5">
            {showDates ? <h4 className="px-3 pt-2 pb-1 text-caption font-semibold text-secondary">{formatWeekdayDate(day.date)}</h4> : null}
            <ul className="flex flex-col gap-0.5">
              {day.entries.map((entry) => (
                <LessonRow
                  key={lessonButtonId(entry)}
                  entry={entry}
                  selected={selectedKey === lessonButtonId(entry)}
                  pulsing={pulsing.has(entry.item.lesson.id)}
                  onSelect={onSelect}
                  name={name}
                  buttonRef={registerLesson?.(lessonButtonId(entry))}
                />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
