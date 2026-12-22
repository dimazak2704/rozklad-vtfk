import { CornerDownRight, MonitorSmartphone } from 'lucide-react';
import { memo } from 'react';
import type { IsoDate, LessonView } from '@/api/types';
import { cn } from '@/lib/cn';
import { lineAttr } from '@/lib/discipline-color';
import { lessonStateLabel } from '@/lib/labels';
import { pairOrdinalGenitive } from '@/lib/ordinal';
import { LESSON_TONE, lessonCounterpart, lessonSummary, lessonTime, provisionalText, roomLabel, type Perspective, type ProvisionalState } from '@/lib/schedule';
import { formatTeacherName } from '@/lib/teacher-name';
import { DetailsTrigger } from './DetailsTrigger';
import { useGridNames } from './grid-names';
import { usePhoneLayout } from './usePhoneLayout';

export interface LessonCellProps {
  lesson: LessonView;
  /** Чий розклад: група бачить викладача, викладач — групу, аудиторія — обох. */
  perspective?: Perspective;
  /** `grid` — клітинка тижневої сітки, `list` — рядок денного списку. */
  variant?: 'grid' | 'list';
  date?: IsoDate;
  /** Пара йде зараз (для читача екрана; лінію «зараз» малює сітка чи список). */
  now?: boolean;
  /** Застаріле: прогрес малює лінія «зараз» сітки. */
  progress?: number;
  /** Пара вже минула (сьогодні): «осідає» — назва тихіша, крапка на 40 %. */
  past?: boolean;
  /** Показати час (коли він відрізняється від часу рядка сітки, напр. у пʼятницю). */
  showTime?: boolean;
  /**
   * Зміна щойно прийшла наживо (`useArrivedChanges`): один раз проводиться лінія по старому значенню,
   * потім проявляються тло й слово стану. Без руху — одразу кінцевий стан.
   */
  arrived?: boolean;
  /**
   * Заміна ще не остаточна (кабінет викладача): запит чекає відповіді чи розпорядження не опубліковане.
   * Замість тла заміни — пунктирний контур її кольору і слово стану, що це ще не факт.
   */
  provisional?: ProvisionalState | undefined;
  className?: string;
}

/**
 * Звичайна пара — пастельна картка кольору дисципліни (lines.css): у світлій темі тон навпіл із поверхнею,
 * у темній — сам тон (низька насиченість; змішаний із темною поверхнею він бурів). Однаково в сітці й у списку.
 * Тло стану — лише в заміни й додаткової пари: тонування з відступом 4 px усередині клітинки, радіус 10.
 * «Пари не буде» без тла (значення несе закреслення), інша аудиторія змінює лише рядок аудиторії,
 * перенесена пара — пунктирний контур, блок пар — нейтральна картка з тонкою рамкою (штрихування в сітці — це день
 * без пар). Стан читається й у відтінках сірого: слово, закреслення, форма.
 */
const TONE_SURFACE = {
  regular: 'before:bg-transparent hover-fine:before:bg-hover',
  // у темній темі тло ледь тоноване, тож стан тримає ще й рамка 1 px кольору заміни (не «бурий брус»)
  change: 'before:bg-change-subtle dark:before:shadow-[inset_0_0_0_1px_var(--border-color-change)]',
  cancel: 'before:bg-transparent hover-fine:before:bg-hover',
  add: 'before:bg-add-subtle',
  room: 'before:bg-transparent hover-fine:before:bg-hover',
  block: 'before:bg-block-subtle before:shadow-[inset_0_0_0_1px_var(--border-color-default)]',
} as const;

/** Пастельна картка дисципліни; наведення — повний тон (у темній — на крок світліший). */
const LINE_TINT =
  'before:bg-[color-mix(in_oklab,var(--line-tint)_50%,var(--c-bg-surface))] hover-fine:before:bg-[var(--line-tint)] ' +
  'dark:before:bg-[var(--line-tint)] dark:hover-fine:before:bg-[color-mix(in_oklab,var(--line-tint)_90%,white)]';

/** Слово стану над назвою — звичайним текстом у кольорі стану, без «таблички». */
const STATE_WORD = {
  change: 'text-change',
  cancel: 'text-cancel',
  add: 'text-add',
  room: 'text-room',
  block: 'text-secondary',
} as const;

/** Закреслений оригінал: лінія кольору позначки заміни, текст тихий. */
const STRUCK = 'line-through decoration-[var(--text-decoration-color-change)] decoration-1';
const STRUCK_CANCEL = 'line-through decoration-[var(--text-decoration-color-cancel)] decoration-2';

/** Use the available width for the subject and keep links in the hover, focus or tap details. */
function LessonCellView({
  lesson,
  perspective = 'group',
  variant = 'grid',
  date,
  now = false,
  past = false,
  showTime = false,
  arrived = false,
  provisional,
  className,
}: LessonCellProps) {
  const phone = usePhoneLayout();
  const tone = LESSON_TONE[lesson.kind];
  const cancelled = tone === 'cancel';
  const moved = lesson.kind === 'MOVED';
  const names = useGridNames();
  const counterpart = lessonCounterpart(lesson, perspective, names);
  const room = roomLabel(lesson.room?.name);
  const originalRoom = lesson.kind === 'ROOM_CHANGED' ? roomLabel(lesson.original?.room?.name) : null;
  const original = lesson.original;
  const changedDiscipline = lesson.kind === 'SUBSTITUTED' && original?.discipline && original.discipline.id !== lesson.discipline.id;
  const changedTeacher = lesson.kind === 'SUBSTITUTED' && original?.teacher && original.teacher.id !== lesson.teacher?.id;
  const replacedText =
    lesson.kind === 'SUBSTITUTED'
      ? [changedDiscipline ? original?.discipline?.shortName : null, changedTeacher && original?.teacher ? formatTeacherName(original.teacher, 'grid', names) : null]
          .filter(Boolean)
          .join(' · ')
      : null;
  const movedFrom = moved && original?.pair ? original.pair : null;
  const isList = variant === 'list';
  // слово стану завжди видно (DESIGN §3.3), «Інша аудиторія» теж: інакше зміну аудиторії лічильник «N заміни»
  // рахує, а клітинка її не називає
  const stateWord = provisional
    ? provisionalText(provisional, lesson.kind).word
    : tone === 'regular'
      ? null
      : lessonStateLabel(lesson);
  const title = lesson.discipline.name || lesson.discipline.shortName;
  // минула пара сьогодні «осідає»: назва вторинним чорнилом (контраст лишається AA), крапка на 40 %
  const titleTone = cn('anim-settle', past || cancelled ? 'text-secondary' : 'text-primary', cancelled && STRUCK_CANCEL);
  // викладачу головне — яка група: її код стає першим рядком, а дисципліна (вона в нього майже завжди та сама) —
  // тихим підписом поруч з аудиторією. Крапка лишається кольором дисципліни.
  const byGroup = perspective === 'teacher';
  const groupCode = cn('font-display font-semibold tracking-[0.01em] figures', titleTone);
  // крапка в обгортці: обгортка трохи більшає під мишею (transform), сама крапка «осідає» прозорістю
  const dot = (
    <span aria-hidden="true" className="lesson-dot mt-[0.375rem] flex shrink-0">
      <span className={cn('anim-settle size-2 rounded-full bg-[var(--line-dot)]', past && 'opacity-40')} />
    </span>
  );

  return (
    <DetailsTrigger
      phone={phone}
      label={`Деталі: ${lesson.discipline.shortName}, ${lesson.pair} пара`}
      content={{ lesson, date, context: 'grid' }}
    >
      <button
        type="button"
        // за нею «2 заміни цього тижня» знаходить клітинку зміни (ChangesNote)
        data-lesson={lesson.id}
        {...lineAttr(lesson.discipline)}
        className={cn(
          'lesson-cell group/lesson relative isolate flex w-full min-w-0 flex-col items-stretch gap-1 text-start',
          // тло стану — псевдоелемент з відступом 4 px (у сітці) і радіусом 10
          'before:absolute before:-z-10 before:rounded-cell before:transition-[background-color] before:duration-150',
          // список: картки з відступом 4 px зверху й знизу, щоб сусідні тоновані рядки лишалися окремими картками
          isList ? 'rounded-cell px-3.5 py-3.5 before:inset-x-0 before:inset-y-1' : '@container/cell h-full rounded-cell px-3.5 py-3 before:inset-1',
          'hover-fine:before:shadow-[inset_0_0_0_1.5px_var(--c-outline-focus)] aria-expanded:before:shadow-[inset_0_0_0_1.5px_var(--c-outline-focus)]',
          'focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
          // ще не остаточна заміна — без тла опублікованої, лише пунктирний контур кольору заміни
          provisional ? TONE_SURFACE.regular : TONE_SURFACE[tone],
          !provisional && tone === 'regular' && !now && LINE_TINT,
          !provisional && tone === 'regular' && !now && past && 'before:opacity-60',
          now && !provisional && tone === 'regular' && 'before:bg-selected hover-fine:before:bg-selected',
          // натискання: тло картки на мить на крок темніше (у темній — світліше), зберігаючи колір дисципліни чи стану;
          // клітинки без тла отримують заливку натискання
          'active:before:brightness-[0.94] dark:active:before:brightness-[1.18]',
          (provisional || tone === 'cancel' || tone === 'room') && 'active:before:bg-active',
          arrived && !provisional && (tone === 'change' || tone === 'add' || tone === 'block') && 'anim-wash-in',
          (provisional || moved) && 'after:pointer-events-none after:absolute after:rounded-cell after:border after:border-dashed',
          (provisional || moved) && (isList ? 'after:inset-x-0 after:inset-y-1' : 'after:inset-1'),
          provisional && 'after:border-[var(--border-color-change)]',
          // перенесена пара — пунктирний контур замість п'ятого кольору
          moved && !provisional && 'after:border-control',
          className,
        )}
      >
        {stateWord ? (
          <span className={cn('text-meta font-semibold', provisional ? 'text-change' : STATE_WORD[tone as keyof typeof STATE_WORD], arrived && 'anim-word-in')}>
            {stateWord}
          </span>
        ) : null}

        <span className="flex min-w-0 items-start gap-2">
          {dot}
          {byGroup ? (
            <span className={cn('min-w-0 truncate text-cell', groupCode)}>{lesson.group.code}</span>
          ) : isList ? (
            // список: до трьох рядків — «Надійність, діагностика та експлуатація компʼютерних систем і мереж»
            // вміщається повністю навіть на 375 px; довше обрізається трьома крапками, повна назва — у картці
            <span data-lesson-title="" className={cn('line-clamp-3 min-w-0 text-cell font-[650] text-pretty wrap-break-word', titleTone)}>
              {title}
            </span>
          ) : (
            <>
              {/* The wider cell fits up to three lines. Full titles remain available in details. */}
              <span className={cn('min-w-0 truncate text-cell font-[650] @[10.5rem]/cell:hidden', titleTone)}>
                {lesson.discipline.shortName}
              </span>
              {/* обидві назви — у доступній назві кнопки: у браузері видно (і читається) лише одна з них */}
              <span
                data-lesson-title=""
                className={cn('hidden min-w-0 text-cell font-[650] text-pretty wrap-break-word @[10.5rem]/cell:line-clamp-3', titleTone)}
              >
                {title}
              </span>
            </>
          )}
          {lesson.subgroup > 0 ? (
            <span className="ms-auto shrink-0 pt-px text-meta font-semibold whitespace-nowrap text-muted">{lesson.subgroup}&nbsp;п/г</span>
          ) : null}
        </span>

        {/* викладач ліворуч, аудиторія праворуч; не вміщаються — аудиторія переноситься, але не обрізається */}
        <span
          className={cn(
            'flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 ps-4 text-caption',
            past ? 'text-muted' : 'text-secondary',
            cancelled && 'line-through decoration-[var(--text-decoration-color-cancel)]',
          )}
        >
          {byGroup ? (
            // викладачу в списку — повна назва дисципліни до двох рядків (не обрізана одним рядком); у сітці — скорочення
            isList ? (
              <span data-lesson-title="" className="line-clamp-2 min-w-0 flex-1 basis-40 wrap-break-word">
                {title}
              </span>
            ) : (
              <span className="min-w-0 truncate">{lesson.discipline.shortName}</span>
            )
          ) : counterpart && perspective !== 'group' ? (
            // аудиторії головне, яка група: її код — шрифтом цифр і чорнилом, а не тихим підписом
            <span className="min-w-0 truncate">
              <span className={cn('font-display font-semibold tracking-[0.01em]', !past && !cancelled && 'text-primary')}>
                {lesson.group.code}
              </span>
              {perspective === 'room' && lesson.teacher ? ` · ${formatTeacherName(lesson.teacher, 'grid', names)}` : null}
            </span>
          ) : counterpart ? (
            <span className="min-w-0 truncate">{counterpart}</span>
          ) : null}
          {originalRoom ? (
            <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
              <s className={cn('text-muted', STRUCK, arrived && 'anim-strike')}>{originalRoom}</s>
              <span className="font-[650] text-room figures">{room?.replace(/^ауд\.\u00a0/, '')}</span>
            </span>
          ) : room ? (
            <span className="whitespace-nowrap">
              {room.startsWith('ауд.') ? (
                <>
                  ауд.&nbsp;<span className="figures">{room.replace(/^ауд\.\u00a0/, '')}</span>
                </>
              ) : (
                room
              )}
            </span>
          ) : null}
          {lesson.online ? (
            <span className="inline-flex items-center gap-1">
              <MonitorSmartphone aria-hidden="true" className="size-3.5 text-muted" />
              онлайн
            </span>
          ) : null}
        </span>

        {/*
          Що було замість — закресленим тихим рядком: «КМ · Колесник А.». Внутрішні коди розпорядження
          («Зв.зам.», «Відп.») у клітинку не виносимо — причину словами показує картка деталей.
        */}
        {replacedText ? (
          <span className="min-w-0 truncate ps-4 text-caption text-muted">
            <span className="sr-only">замість </span>
            <s className={cn(STRUCK, arrived && 'anim-strike')}>{replacedText}</s>
          </span>
        ) : null}
        {movedFrom ? (
          <span className="flex items-center gap-1 ps-4 text-caption text-secondary">
            <CornerDownRight aria-hidden="true" className="size-3.5 text-muted rtl:-scale-x-100" />з {pairOrdinalGenitive(movedFrom)} пари
          </span>
        ) : null}

        {showTime && lessonTime(lesson) ? <span className="ps-4 text-meta text-muted figures">{lessonTime(lesson)}</span> : null}
        {/*
          Назва кнопки починається з того, що видно (WCAG 2.5.3): голосом її викликають словами з клітинки.
          Решту — пару, час, повні імена, причину — читач екрана чує одразу після видимого тексту.
        */}
        <span className="sr-only">
          {`. ${lessonSummary(lesson, perspective, names)}${provisional ? ` ${provisionalText(provisional, lesson.kind).sentence}` : ''}${now ? ' Іде зараз.' : ''}${past ? ' Пара завершилась.' : ''}`}
        </span>
      </button>
    </DetailsTrigger>
  );
}

/**
 * Годинник «зараз» щоп'ять секунд перемальовує сітку; клітинка з тими самими пропсами (заняття — той самий
 * об'єкт із кешу запиту) не перемальовується. Так «тік» часу не коштує кадрів навіть на повному тижні.
 */
export const LessonCell = memo(LessonCellView);
