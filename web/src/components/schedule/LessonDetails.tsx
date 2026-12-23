import { ArrowUpRight, MonitorSmartphone } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { EntityType, IsoDate, WeekParity } from '@/api/types';
import { paths } from '@/app/routes';
import { useTeacherFullName } from '@/hooks/useTeacherNames';
import { changePairs, type LessonSpan } from '@/lib/change-pairs';
import { cn } from '@/lib/cn';
import { formatWeekdayDate } from '@/lib/date';
import { lineAttr } from '@/lib/discipline-color';
import { capitalize, ENTITY_SCHEDULE, lessonStateLabel, openScheduleHint, reasonInWords, ROOM_TYPE_LABEL, subgroupLabel } from '@/lib/labels';
import { pairOrdinalGenitive, pairOrdinalLabel } from '@/lib/ordinal';
import { LESSON_TONE, lessonTime, roomLabel } from '@/lib/schedule';
import { ParityMark } from '../ui/ParityBadge';
import { Tooltip } from '../ui/Tooltip';
import { lessonGroupTarget, lessonLinkTarget, useLessonLinks } from './lesson-links';

const STATE_WORD = {
  change: 'text-change',
  cancel: 'text-cancel',
  add: 'text-add',
  room: 'text-room',
  regular: 'text-secondary',
  block: 'text-secondary',
} as const;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.25rem_minmax(0,1fr)] items-baseline gap-x-2">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="min-w-0 text-ui wrap-anywhere text-primary">{children}</dd>
    </div>
  );
}

interface LessonDetailsProps {
  /** З `pairTo` — зміна на кілька пар: «Коли» називає їх усі. */
  lesson: LessonSpan;
  date?: IsoDate;
  /**
   * `grid` — картку відкрито з сітки тижня чи списку дня: день уже видно, тож «Коли» — лише пара й час.
   * `standalone` (за замовчуванням) — деінде (списки змін, пошук): з повною датою.
   */
  context?: 'grid' | 'standalone';
  /** Перехід за посиланням у картці: закрити шторку, у якій вона стоїть. */
  onNavigate?: () => void;
  /**
   * Посилання відкривають розклад у новій вкладці: картка стоїть на робочому екрані (рішення диспетчера), який
   * не можна загубити.
   */
  newTab?: boolean;
}

/** Accent and an arrow identify links without hover. Touch targets have extra vertical padding. */
const VALUE_LINK =
  'rounded-tag font-semibold text-accent underline-offset-4 hover:underline pointer-coarse:py-2.5 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

const PARITY_ONLY: Record<WeekParity, string> = {
  NUMERATOR: 'лише по чисельниках',
  DENOMINATOR: 'лише по знаменниках',
};

/**
 * Значення, що веде на свій розклад (з тим самим поданням, на день заняття), або простий текст, якщо це сутність сторінки.
 * Підказка праворуч, у тому ж рядку: сусідні рядки картки лишаються видимими. Біля краю екрана Radix перекидає
 * її ліворуч, на підпис рядка, тож крізь неї проходить миша (`passThrough`): курсор, що йде до сусіднього
 * посилання, не впирається в підказку, і картка під нею не закривається. На дотик підказки немає — тап одразу
 * переходить.
 */
function EntityValue({
  to,
  search,
  plain,
  type,
  onNavigate,
  newTab = false,
  children,
}: {
  to: string;
  /** Рядок запиту переходу: подання сторінки й день заняття (`lessonLinkTarget`). */
  search: string;
  plain: boolean;
  type: EntityType;
  onNavigate?: () => void;
  newTab?: boolean;
  children: ReactNode;
}) {
  if (plain) return <>{children}</>;
  return (
    <Tooltip content={openScheduleHint(type)} side="right" passThrough>
      <Link
        to={{ pathname: to, search }}
        className={VALUE_LINK}
        onClick={onNavigate}
        {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}
      >
        {children}
        <ArrowUpRight aria-hidden="true" className="ms-0.5 inline size-3.5 align-[-0.125em]" />
        {/* у режимі перегляду читач екрана підказки не відкриває: куди веде посилання — в самій назві */}
        <span className="sr-only">{`, ${ENTITY_SCHEDULE[type]}${newTab ? ' (нова вкладка)' : ''}`}</span>
      </Link>
    </Tooltip>
  );
}

/**
 * Повні відомості про заняття для картки при наведенні чи шторки на телефоні: повна назва з крапкою
 * дисципліни, «Веде / Де / Коли / Група», для зміни — «Було» й причина словами. Викладач, аудиторія й група —
 * посилання на їхні розклади (крім сутності самої сторінки), тож окремих переходів унизу картки немає.
 */
export function LessonDetails({ lesson, date, context = 'standalone', onNavigate, newTab = false }: LessonDetailsProps) {
  const teacherName = useTeacherFullName();
  const { self, search: pageSearch, example = false } = useLessonLinks();
  // розклад за посиланням відкривається на дні цієї пари, а не на сьогоднішньому
  const search = lessonLinkTarget(pageSearch, date);
  const tone = LESSON_TONE[lesson.kind];
  const original = lesson.original;
  // обʼєднання підгруп: без цих слів студент іншої підгрупи бачив би чужу «Заміну» і не знав, чи йому на неї йти
  const subgroup = subgroupLabel(lesson.subgroup) ?? (lesson.mergedSubgroups ? 'обидві підгрупи разом' : null);
  const replacedDiscipline = original?.discipline && original.discipline.id !== lesson.discipline.id;
  const replacedTeacher = original?.teacher && original.teacher.id !== lesson.teacher?.id;
  const replacedRoom = original?.room && original.room.id !== lesson.room?.id;
  const movedFrom = original?.pair && original.pair !== lesson.pair ? original.pair : null;
  const pairs = lesson.pairTo && lesson.pairTo > lesson.pair ? changePairs({ pairFrom: lesson.pair, pairTo: lesson.pairTo }) : pairOrdinalLabel(lesson.pair);
  const pairAndTime = `${pairs}${lessonTime(lesson) ? ` · ${lessonTime(lesson)}` : ''}`;
  // у сітці день уже видно: лише пара й час; деінде — з датою
  const when = context === 'standalone' && date ? `${formatWeekdayDate(date)}, ${pairAndTime}` : capitalize(pairAndTime);
  const parityOnly = lesson.parity === 'NUMERATOR' || lesson.parity === 'DENOMINATOR' ? lesson.parity : null;
  // сторінка аудиторії прибирає свою аудиторію із занять (клітинки її не повторюють): у картці вона є, простим текстом
  const ownRoom = self?.kind === 'room' ? self : null;
  const room = lesson.room ?? ownRoom?.room ?? null;
  const ownRoomLabel = !room && ownRoom ? ownRoom.label : null;

  return (
    // 20rem: разом з полями картки (p-3.5 і рамка) — у межах її max-w 22rem, тож текст не лізе на праве поле;
    // max-w-full — і у вужчому контейнері (шторка, вузьке вікно)
    <div className="flex w-full max-w-full flex-col gap-3 sm:w-80">
      <div className="flex flex-col gap-1">
        {tone !== 'regular' ? (
          <span className={cn('text-meta font-semibold', STATE_WORD[tone])}>{lessonStateLabel(lesson)}</span>
        ) : null}
        <p className="flex items-start gap-2 text-heading font-semibold wrap-anywhere text-primary">
          <span {...lineAttr(lesson.discipline)} className="mt-2 size-2 shrink-0 rounded-full bg-[var(--line-dot)]" aria-hidden="true" />
          <span className={cn(tone === 'cancel' && 'line-through decoration-[var(--text-decoration-color-cancel)] decoration-2')}>
            {lesson.discipline.name || lesson.discipline.shortName}
          </span>
        </p>
      </div>

      <dl className="flex flex-col gap-2 border-t border-separator pt-3 pointer-coarse:gap-5">
        <Row label="Веде">
          {lesson.teacher ? (
            <EntityValue
              to={paths.teacher(lesson.teacher.id)}
              search={search}
              plain={example || (self?.kind === 'teacher' && self.id === lesson.teacher.id)}
              type="TEACHER"
              onNavigate={onNavigate}
              newTab={newTab}
            >
              {teacherName(lesson.teacher)}
            </EntityValue>
          ) : (
            <span className="text-muted">не призначено</span>
          )}
        </Row>
        <Row label="Де">
          {room ? (
            <>
              <EntityValue
                to={paths.room(room.id)}
                search={search}
                plain={example || (self?.kind === 'room' && self.id === room.id)}
                type="ROOM"
                onNavigate={onNavigate}
                newTab={newTab}
              >
                {roomLabel(room.name)}
              </EntityValue>
              {/* «ауд. 16 · аудиторія» — повтор; тип називаємо, лише коли він щось каже (клас, лабораторія, зал) */}
              {room.type !== 'CLASSROOM' && room.type !== 'OTHER' ? (
                <span className="text-secondary"> · {ROOM_TYPE_LABEL[room.type]}</span>
              ) : null}
            </>
          ) : ownRoomLabel ? (
            ownRoomLabel
          ) : (
            <span className="text-muted">не вказано</span>
          )}
          {lesson.online ? (
            <span className="ms-1 inline-flex items-center gap-1 text-secondary">
              <MonitorSmartphone aria-hidden="true" className="size-3.5" />
              дистанційно
            </span>
          ) : null}
        </Row>
        <Row label="Коли">
          <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span>{when}</span>
            {parityOnly ? (
              // пара не щотижня: позначка лише в такої пари; загальна парність тижня — у шапці сторінки
              <span className="inline-flex items-center gap-1 self-center rounded-tag bg-sunken px-1.5 py-px text-meta font-semibold whitespace-nowrap text-secondary">
                <ParityMark parity={parityOnly} className="size-3" />
                {PARITY_ONLY[parityOnly]}
              </span>
            ) : null}
          </span>
        </Row>
        <Row label="Група">
          <EntityValue
            to={paths.group(lesson.group.code)}
            search={lessonGroupTarget(search, lesson)}
            plain={example || (self?.kind === 'group' && self.id === lesson.group.id)}
            type="GROUP"
            onNavigate={onNavigate}
            newTab={newTab}
          >
            {lesson.group.code}
          </EntityValue>
          {subgroup ? <span className="text-secondary"> · {subgroup}</span> : null}
        </Row>
      </dl>

      {tone !== 'regular' && tone !== 'block' && (replacedDiscipline || replacedTeacher || replacedRoom || movedFrom || lesson.reasonText) ? (
        <dl className="flex flex-col gap-1.5 border-t border-separator pt-3">
          {replacedDiscipline || replacedTeacher ? (
            <Row label="Було">
              <s className="text-secondary decoration-[var(--text-decoration-color-change)]">
                {[original?.discipline?.shortName ?? lesson.discipline.shortName, original?.teacher ? teacherName(original.teacher) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </s>
            </Row>
          ) : null}
          {replacedRoom ? (
            <Row label="Аудиторія">
              <s className="text-secondary">{roomLabel(original?.room?.name)}</s> → <span className="font-[650] text-room">{roomLabel(lesson.room?.name)}</span>
            </Row>
          ) : null}
          {movedFrom ? <Row label="Перенесено">з {pairOrdinalGenitive(movedFrom)} пари</Row> : null}
          {lesson.reasonText ? (
            <Row label="Причина">
              <span className="font-[650]">{reasonInWords(lesson.reasonText)}</span>
            </Row>
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}
