import { ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useMe, useMyChanges } from '@/api/me';
import { useBells, useTelegramEnabled } from '@/api/meta';
import type { BellSlotDto, ChangeDto, IsoDate, Uuid } from '@/api/types';
import { DetailsTrigger } from '@/components/schedule/DetailsTrigger';
import { LessonDetails } from '@/components/schedule/LessonDetails';
import { LessonLinksContext, type LessonLinks } from '@/components/schedule/lesson-links';
import { usePhoneLayout } from '@/components/schedule/usePhoneLayout';
import type { BadgeTone } from '@/components/ui';
import { ErrorState, notify, Skeleton } from '@/components/ui';
import { washWhenSettled } from '@/components/timetable/targetWash';
import { useElementRegistry } from '@/hooks/useElementRegistry';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { changePairs, changeTimeText } from '@/lib/change-pairs';
import { changeWords } from '@/lib/change-words';
import { cn } from '@/lib/cn';
import { todayInKyiv } from '@/lib/date';
import { lineAttr } from '@/lib/discipline-color';
import { subgroupLabel } from '@/lib/labels';
import { changeDetailsLesson, changeStatusNote } from './change-details';
import {
  awaitingAnswer,
  changeDisciplineTitle,
  changeJoinNote,
  changeReplaced,
  changeRoom,
  changeStatusBadge,
  changeSubgroup,
  changeTitle,
  changeWhen,
  upcomingChanges,
} from './change-text';
import { linkedChange } from './linked-change';

const TONE_TEXT: Partial<Record<BadgeTone, string>> = {
  success: 'text-add',
  accent: 'text-secondary',
  cancel: 'text-cancel',
  change: 'text-change',
};

/**
 * Посилання з листа `/me?change={id}` на запит, що вже не чекає відповіді: рядок у «Моїх замінах» прокручено
 * й коротко підсвічено, а одне сповіщення каже, що з ним (підтверджено, відмовилися, скасовано, не знайдено).
 * Кожне посилання — один раз і лише за першими даними: відповідь, дана вже на сторінці, нікуди її не смикає.
 */
function useLinkedChangeNotice(rowFor: (id: string) => HTMLElement | null): void {
  const changes = useMyChanges();
  const [params] = useSearchParams();
  const linked = params.get('change');
  const handled = useRef<string | null>(null);
  const data = changes.data;
  useEffect(() => {
    if (linked === null || !data || handled.current === linked) return;
    handled.current = linked;
    const state = linkedChange(data, linked, todayInKyiv());
    if (state.kind === 'waiting') return;
    notify.info(state.message, state.description ? { description: state.description } : undefined);
    if (state.kind !== 'listed') return;
    const row = rowFor(state.change.id);
    if (!row) return;
    row.scrollIntoView?.({ block: 'center' });
    washWhenSettled(row);
  }, [linked, data, rowFor]);
}

/**
 * Рядок — кнопка деталей, як рядок публічних замін: під мишею тло підсвічується (на 8 px ширше за текст, тож
 * розкладка не зсувається), натискання коротко темнішає (без зсуву), фокус — кільцем. Стрілка праворуч і «Деталі»
 * на ширшому екрані кажуть, що рядок відкривається, ще до наведення — і на дотик теж.
 */
const ROW_TRIGGER = [
  'group/row relative isolate grid w-full grid-cols-[6.5rem_minmax(0,1fr)_auto] gap-x-4 rounded-control text-start',
  'before:absolute before:-inset-x-2 before:-inset-y-1.5 before:-z-10 before:rounded-control',
  'before:transition-[background-color] before:duration-150 hover-fine:before:bg-hover active:before:bg-active',
  'aria-expanded:before:bg-hover',
  'focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus',
].join(' ');

/** Рядок картки деталей у тому ж ритмі, що «Веде / Де / Коли / Група» в `LessonDetails`. */
function DetailsRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.25rem_minmax(0,1fr)] items-baseline gap-x-2">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="min-w-0 text-ui wrap-anywhere text-primary">{children}</dd>
    </div>
  );
}

/**
 * Деталі моєї заміни: та сама картка заняття, що й у сітці (дисципліна, де, коли, група, кого заміняю), і стан
 * заміни з поясненням. Усе — з даних кабінету: до публікації публічна сітка групи ще показує стару пару.
 * Якщо виправлення розпорядження забрало пару, стан стоїть першим, а колишня заміна — нижче, під підписом:
 * хто прочитає лише верх картки, не прийде на чужу пару.
 */
function ChangeDetails({
  change,
  bells,
  teacherId,
  onNavigate,
}: {
  change: ChangeDto;
  bells?: readonly BellSlotDto[];
  teacherId: Uuid | null;
  onNavigate?: () => void;
}) {
  const lesson = changeDetailsLesson(change, bells, teacherId);
  const status = changeStatusBadge(change);
  const note = changeStatusNote(change);
  const superseded = Boolean(change.supersededBy);
  const details = lesson ? <LessonDetails lesson={lesson} date={change.date} onNavigate={onNavigate} /> : null;
  const state = (
    <dl className={cn('flex flex-col gap-1.5', lesson && !superseded && 'border-t border-separator pt-3')}>
      <DetailsRow label="Стан">
        <span className={cn('font-[650]', status ? (TONE_TEXT[status.tone] ?? 'text-secondary') : 'text-secondary')}>
          {status?.label ?? changeWords(change.kind).title}
        </span>
        {note ? <span className="mt-0.5 block text-caption text-secondary">{note}</span> : null}
      </DetailsRow>
      {change.responseComment ? <DetailsRow label="Коментар">{change.responseComment}</DetailsRow> : null}
    </dl>
  );
  return (
    <div className="flex w-full max-w-full flex-col gap-3 sm:w-80">
      {superseded ? (
        <>
          {state}
          {details ? (
            <section aria-label="До виправлення" className="flex flex-col gap-2 border-t border-separator pt-3">
              <p className="text-caption text-muted">До виправлення було так:</p>
              {details}
            </section>
          ) : null}
        </>
      ) : (
        <>
          {details}
          {state}
        </>
      )}
    </div>
  );
}

/**
 * Одна моя заміна: коли (день, пара, час), що й у якої групи, де, замість кого і стан. Рядок цілком — кнопка:
 * на компʼютері відкриває картку (наведення, клік, Enter; Escape закриває й повертає фокус), на телефоні — шторку.
 */
function ChangeRow({ change, today, teacherId, phone }: { change: ChangeDto; today: IsoDate; teacherId: Uuid | null; phone: boolean }) {
  const bells = useBells(change.date);
  const slots = bells.data?.slots;
  const status = changeStatusBadge(change);
  const discipline = change.new.discipline ?? change.original.discipline;
  const time = changeTimeText(change, slots);
  const room = changeRoom(change, teacherId);
  const replaced = changeReplaced(change);
  const mySubgroup = changeSubgroup(change, teacherId);
  const subgroup = mySubgroup > 0 ? subgroupLabel(mySubgroup) : changeJoinNote(change);
  const title = changeTitle(change, today);
  const details = `Деталі ${changeWords(change.kind).genitive}: `;
  const where = [room, replaced ? `замість ${replaced}` : null].filter(Boolean).join(' · ');

  return (
    <DetailsTrigger
      phone={phone}
      label={`${details}${title}`}
      content={(onNavigate) => <ChangeDetails change={change} bells={slots} teacherId={teacherId} onNavigate={onNavigate} />}
    >
      <button type="button" className={ROW_TRIGGER}>
        <span className="sr-only">{details}</span>
        <span className="flex flex-col">
          <span className="text-caption text-secondary">{changeWhen(change, today)}</span>
          <span className="text-ui font-[650] text-primary figures">{changePairs(change)}</span>
          {time ? <span className="text-caption text-secondary figures">{time}</span> : null}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2 text-ui font-[650] text-primary">
            {discipline ? (
              <span {...lineAttr(discipline)} aria-hidden="true" className="size-2 shrink-0 self-center rounded-full bg-[var(--line-dot)]" />
            ) : null}
            {/* повна назва переноситься, а не обрізається: з дотику підказки при наведенні немає */}
            <span className="min-w-0 wrap-anywhere">
              {changeDisciplineTitle(change)}
              <span className="whitespace-nowrap">
                <span className="font-[500] text-muted">{' · '}</span>
                <span className="font-display font-semibold tracking-[0.01em]">{change.group.code}</span>
                {subgroup ? <span className="font-[500] text-secondary">, {subgroup}</span> : null}
              </span>
            </span>
          </span>
          {where ? <span className="text-caption text-secondary figures">{where}</span> : null}
          {status ? <span className={cn('text-caption', TONE_TEXT[status.tone] ?? 'text-secondary')}>{status.label}</span> : null}
        </span>
        <span aria-hidden="true" className="flex items-center gap-1 self-center text-caption text-muted transition-colors duration-150 group-hover/row:text-accent">
          <span className="hidden sm:inline">Деталі</span>
          <ChevronRight className="size-4" />
        </span>
      </button>
    </DetailsTrigger>
  );
}

/**
 * Мої майбутні заміни: підтверджені й ті, що вже в опублікованому розпорядженні. Стан — словом у кольорі,
 * без табличок. Якщо замін немає й нічого не чекає відповіді — одне спокійне речення про те, що буде далі.
 */
export function MyUpcomingChanges() {
  const changes = useMyChanges();
  const telegram = useTelegramEnabled();
  const today = todayInKyiv();
  const all = changes.data ?? [];
  const upcoming = upcomingChanges(all, today);
  const waiting = awaitingAnswer(all, today).length;
  const teacher = useMe().data?.teacher ?? null;
  const teacherId = teacher?.id ?? null;
  // низьке вікно (компʼютер при масштабі 200 %): картка під рядком не вміщається й не гортається — тоді шторка
  const short = useMediaQuery('(max-height: 599.98px)');
  const phone = usePhoneLayout() || short;
  // день заміни — подання «День»: група й аудиторія відкриваються саме на ньому, а не на поточному тижні
  const links = useMemo<LessonLinks>(
    () => ({ self: teacher ? { kind: 'teacher', id: teacher.id, label: teacher.shortName } : null, search: '?view=day' }),
    [teacher],
  );
  const rows = useElementRegistry();
  useLinkedChangeNotice(rows.get);

  let body;
  if (changes.isPending) {
    body = (
      <div className="flex flex-col gap-2" aria-hidden="true">
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-5 w-1/2" />
      </div>
    );
  } else if (changes.isLoadingError) {
    body = <ErrorState error={changes.error} size="sm" onRetry={() => void changes.refetch()} retrying={changes.isFetching} className="py-0" />;
  } else if (upcoming.length === 0) {
    // нічого не чекає й нічого не заплановано — кажемо, що буде, коли щось зʼявиться
    if (waiting > 0) return null;
    body = (
      <p className="text-ui text-secondary">
        Нових запитів на заміну немає. Коли диспетчер попросить вас замінити колегу, запит зʼявиться вгорі цієї сторінки й {telegram ? 'у Telegram' : 'прийде листом'}.
      </p>
    );
  } else {
    body = (
      // картка деталей — у порталі, але з цим контекстом: «Веде» — я сам (простим текстом), а група й аудиторія
      // ведуть на свій розклад саме на день заміни
      <LessonLinksContext value={links}>
        <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
          {upcoming.map((change) => (
            <li
              key={change.id}
              id={`change-${change.id}`}
              ref={rows.register(change.id)}
              // посилання з листа прокручує сюди: рядок не ховається під шапкою чи нижнім меню телефона
              className="relative scroll-mt-(--sticky-top) scroll-mb-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+0.75rem)] py-3 first:pt-0 last:pb-0 lg:scroll-mb-3"
            >
              <ChangeRow change={change} today={today} teacherId={teacherId} phone={phone} />
            </li>
          ))}
        </ul>
      </LessonLinksContext>
    );
  }

  return (
    <section aria-labelledby="my-changes-heading" className="flex flex-col gap-3">
      <h2 id="my-changes-heading" className="text-title text-primary">
        Мої заміни
      </h2>
      {body}
    </section>
  );
}
