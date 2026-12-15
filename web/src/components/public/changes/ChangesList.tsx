import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { publicScheduleQuery } from '@/api/public';
import type { ChangeView, IsoDate, OrderRowType, Uuid } from '@/api/types';
import { usePublicViewer } from '@/auth/usePublicViewer';
import { DetailsTrigger } from '@/components/schedule/DetailsTrigger';
import { LessonLinksContext, type LessonLinks } from '@/components/schedule/lesson-links';
import { usePhoneLayout } from '@/components/schedule/usePhoneLayout';
import { cn } from '@/lib/cn';
import { roomLabel } from '@/lib/schedule';
import { useEntrance } from '../entrance';
import { GroupHint } from '../GroupHint';
import { studyWeek } from '../schedule/schedule-params';
import { reasonHint } from '../schedule/schedule-utils';
import { ChangeLessonDetails } from './ChangeLessonDetails';
import { changeRowText, isJoinRow, movedPairHints, ROOM_CHANGE_TITLE, sortByPair } from './change-rows';
import { changeGroupKey, isMyGroup, type ChangeGroup } from './changes-filter';

/** Слово стану над рядком — у кольорі стану, без «таблички». Звичайні рядки розпорядження — тихо. */
const STATE: Record<OrderRowType, { word: string; tone: string }> = {
  REPLACEMENT: { word: 'Заміна', tone: 'text-change' },
  CANCELLATION: { word: 'Пари не буде', tone: 'text-cancel' },
  ADDITIONAL: { word: 'Додаткова пара', tone: 'text-add' },
  BLOCK: { word: 'Блок пар', tone: 'text-secondary' },
  FINISHED: { word: 'Вичитано', tone: 'text-secondary' },
  AS_SCHEDULED: { word: 'За розкладом', tone: 'text-secondary' },
  ROOM_CHANGE: { word: 'Інша аудиторія', tone: 'text-room' },
  MERGE_SUBGROUPS: { word: 'Обʼєднання підгруп', tone: 'text-change' },
};

const STRUCK = 'line-through decoration-[var(--text-decoration-color-change)]';

/** Посилання з картки (викладач, аудиторія, група) відкривають день заняття — як посилання на групу в списку. */
const CARD_LINKS: LessonLinks = { self: null, search: '?view=day' };

/**
 * Скільки миша чи фокус мають пробути на рядку, щоб почати вантажити розклад групи: прохід курсором чи Tab
 * через список запитів не шле.
 */
const PREFETCH_DELAY_MS = 150;

const ROW = 'grid w-full grid-cols-[minmax(0,1fr)] gap-x-4 text-start sm:grid-cols-[5rem_minmax(0,1fr)_auto]';

/**
 * Рядок — кнопка деталей, як клітинка розкладу: під мишею тло підсвічується (на 8 px ширше за текст, тож розкладка
 * не зсувається), фокус — кільцем.
 */
const ROW_TRIGGER = [
  ROW,
  'relative isolate rounded-control before:absolute before:-inset-x-2 before:-inset-y-1.5 before:-z-10 before:rounded-control',
  'before:transition-[background-color] before:duration-150 hover-fine:before:bg-hover',
  'focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus',
].join(' ');

/** Один рядок розпорядження реченням: що тепер (головне), що було (закреслено), де. */
function ChangeRow({
  item,
  group,
  date,
  phone,
  onIntent,
  mainOrderNumber,
  commonReason,
  moved,
}: {
  item: ChangeView;
  group: ChangeGroup['group'];
  date: IsoDate;
  phone: boolean;
  /** Миша чи фокус затрималися на рядку: розклад групи починає вантажитися, поки картка ще не відкрилась. */
  onIntent: (groupId: Uuid) => void;
  mainOrderNumber: number | null | undefined;
  commonReason: string | null;
  /** «перенесено з 2-ї пари»: рядок — половина перенесеної пари. */
  moved?: string | undefined;
}) {
  const state = STATE[item.rowType];
  const cancelled = item.rowType === 'CANCELLATION';
  const roomChange = item.rowType === 'ROOM_CHANGE';
  const { title, old, oldRoom } = changeRowText(item);
  const room = cancelled ? null : roomLabel(item.room);
  // зміна аудиторії — так само, як у клітинці на сторінці групи: «~~ауд. 406~~ 404»
  const roomText = room && oldRoom ? (
    <>
      <span className="sr-only">Замість </span>
      <s className={cn(STRUCK, 'font-normal text-muted')}>{roomLabel(oldRoom)}</s> <span className="sr-only">тепер </span>
      {item.room?.trim()}
    </>
  ) : (
    room
  );
  const reason = reasonHint(item.reasonText);
  const hint = reason && reason !== commonReason ? reason : null;
  const fromAmendment = item.orderNumber != null && item.orderNumber !== mainOrderNumber;
  const note = [moved, hint, fromAmendment ? `з доповнення №${item.orderNumber}` : null].filter(Boolean).join(' · ');

  const prefetchTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(prefetchTimer.current), []);
  const groupId = group.id;
  const intentSoon = () => {
    window.clearTimeout(prefetchTimer.current);
    if (groupId) prefetchTimer.current = window.setTimeout(() => onIntent(groupId), PREFETCH_DELAY_MS);
  };
  const intentGone = () => window.clearTimeout(prefetchTimer.current);
  // назва картки: що (для зміни аудиторії без заняття — сам стан), пара й група — у списку багато груп з тією самою парою
  const subject = title === ROOM_CHANGE_TITLE ? state.word : title;

  const content: ReactNode = (
    <>
      <span className="hidden flex-col pt-[1.125rem] sm:flex">
        <span className="text-ui font-semibold text-primary figures">{item.pairLabel} пара</span>
        {item.subgroupNote ? <span className="text-caption text-muted">{item.subgroupNote}</span> : null}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-meta font-semibold">
          {/* на телефоні пара — у рядку стану, щоб не забирати колонку */}
          <span className="text-primary sm:hidden">
            {item.pairLabel} пара{item.subgroupNote ? `, ${item.subgroupNote}` : ''} ·{' '}
          </span>
          <span className={state.tone}>{state.word}</span>
        </span>
        <span className={cn('text-cell font-[650] text-pretty', cancelled ? cn('text-secondary', 'line-through decoration-[var(--text-decoration-color-cancel)] decoration-2') : title === ROOM_CHANGE_TITLE ? 'font-[500] text-secondary' : 'text-primary')}>
          {cancelled ? <span className="sr-only">Було: </span> : null}
          {title}
          {item.rowType === 'MERGE_SUBGROUPS' || isJoinRow(item) ? <span className="font-normal text-secondary"> — обидві підгрупи</span> : null}
        </span>
        {old ? (
          <span className="text-caption text-muted">
            <span className="sr-only">Замість: </span>
            <s className={STRUCK}>{old}</s>
          </span>
        ) : null}
        {note ? <span className="text-caption text-muted">{note}</span> : null}
        {room ? <span className={cn('text-caption sm:hidden figures', roomChange ? 'font-[650] text-room' : 'text-secondary')}>{roomText}</span> : null}
      </span>
      {room ? (
        <span className={cn('hidden pt-[1.125rem] text-ui whitespace-nowrap sm:block figures', roomChange ? 'font-[650] text-room' : 'text-secondary')}>
          {roomText}
        </span>
      ) : (
        <span className="hidden sm:block" />
      )}
    </>
  );

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      {groupId ? (
        // та сама картка, що в клітинці розкладу: наведення, Enter, на телефоні — шторка
        <DetailsTrigger
          phone={phone}
          label={`Деталі: ${subject}, ${item.pairLabel} пара, ${group.code}`}
          content={(onNavigate) => <ChangeLessonDetails item={item} groupId={groupId} groupCode={group.code} date={date} onNavigate={onNavigate} />}
        >
          <button
            type="button"
            className={ROW_TRIGGER}
            onPointerEnter={intentSoon}
            onPointerLeave={intentGone}
            onFocus={intentSoon}
            onBlur={intentGone}
          >
            {content}
            {/* код групи — у сусідньому посиланні; у переліку кнопок рядки різних груп з тією самою парою інакше однакові */}
            <span className="sr-only">, {group.code}</span>
          </button>
        </DetailsTrigger>
      ) : (
        // групи немає в каталозі (давнє паперове розпорядження): розкладу, з якого взяти картку, теж немає
        <div className={ROW}>{content}</div>
      )}
    </li>
  );
}

interface ChangesListProps {
  groups: readonly ChangeGroup[];
  date: IsoDate;
  myGroupIds: ReadonlySet<string>;
  /** Номер основного розпорядження: рядки з іншим номером надруковані в доповненні. */
  mainOrderNumber?: number | null;
  /** Причина, спільна для більшості рядків (див. `dominantReason`): у рядках її не повторюємо. */
  commonReason?: string | null;
}

/**
 * Заміни дня за групами (DESIGN §8.3): код групи — посилання на її день, під ним кожна зміна одним
 * рядком «що тепер / що було / де». Без табличок-бейджів: стан — словом у своєму кольорі. Свої групи —
 * першими й на тонованому тлі.
 */
export function ChangesList({ groups, date, myGroupIds, mainOrderNumber, commonReason = null }: ChangesListProps) {
  const sorted = [...groups].sort((a, b) => Number(isMyGroup(myGroupIds, b.group.id)) - Number(isMyGroup(myGroupIds, a.group.id)));
  const ref = useRef<HTMLUListElement>(null);
  // перша поява: групи проявляються згори вниз (DESIGN §6)
  useEntrance(ref, sorted.length > 0);
  const phone = usePhoneLayout();
  const queryClient = useQueryClient();
  const viewer = usePublicViewer();
  const week = studyWeek(date);
  // картка рядка — заняття з розкладу групи на цей тиждень: вантажимо його з наведенням, щоб до кінця затримки
  // наведення (~0,5 с) він уже був і картка відкрилась одразу з даними
  const prefetch = useCallback(
    (groupId: Uuid) => {
      if (viewer) void queryClient.prefetchQuery(publicScheduleQuery('GROUP', groupId, week.from, week.to, viewer));
    },
    [queryClient, viewer, week.from, week.to],
  );
  return (
    <LessonLinksContext value={CARD_LINKS}>
      <ul ref={ref} className="flex flex-col divide-y divide-[var(--border-color-separator)] rounded-panel border border-default bg-surface">
        {sorted.map(({ group, items }) => {
          const own = isMyGroup(myGroupIds, group.id);
          const moved = movedPairHints(items);
          return (
            <li
              key={changeGroupKey(group)}
              className={cn('grid gap-x-6 gap-y-1 px-4 py-4 first:rounded-t-panel last:rounded-b-panel md:grid-cols-[7rem_minmax(0,1fr)] md:px-5', own && 'bg-selected')}
            >
              <GroupHint code={group.code} when="на цей день">
                <Link
                  to={`/g/${encodeURIComponent(group.code)}?date=${date}&view=day`}
                  aria-label={`${group.code}${own ? ', ваша група' : ''}: розклад на цей день`}
                  className="-ms-1 inline-flex h-11 w-fit items-center self-start rounded-control px-1 font-display text-title font-semibold text-primary figures transition-colors duration-150 hover-fine:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus md:mt-1"
                >
                  <span className="u-line">{group.code}</span>
                </Link>
              </GroupHint>
              <ol className="flex flex-col divide-y divide-[var(--border-color-separator)]">
                {sortByPair(items).map((item, index) => (
                  <ChangeRow
                    key={`${item.pairLabel}-${index}`}
                    item={item}
                    group={group}
                    date={date}
                    phone={phone}
                    onIntent={prefetch}
                    mainOrderNumber={mainOrderNumber}
                    commonReason={commonReason}
                    moved={moved.get(item)}
                  />
                ))}
              </ol>
            </li>
          );
        })}
      </ul>
    </LessonLinksContext>
  );
}
