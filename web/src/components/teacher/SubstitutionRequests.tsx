import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useServerEvent } from '@/api/live';
import { useBells } from '@/api/meta';
import { useMyChanges, useReplyToChange, type ReplyVariables } from '@/api/me';
import type { ChangeDto, Uuid } from '@/api/types';
import { trackSending } from '@/auth/pendingActions';
import { Button, notify } from '@/components/ui';
import { useElementRegistry } from '@/hooks/useElementRegistry';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useNow } from '@/hooks/useNow';
import { now as clockNow } from '@/lib/clock';
import { changePairs, changeTimes } from '@/lib/change-pairs';
import { changesCountForms, changeWords } from '@/lib/change-words';
import { changeHasTeacher } from '@/lib/change-sides';
import { formatDayMonth, relativeDayLabel, todayInKyiv } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { atClock, awaitingAnswer, changePassed, isUnansweredNotice, mostUrgent, nearestTodayHidden, REPLY_UNDO_MS } from './change-text';
import { keepClearOfToast } from './clear-of-toast';
import { flushOnLeave } from './flushOnLeave';
import { linkedChange } from './linked-change';
import { SubstitutionCard } from './SubstitutionCard';

/** Другий клік подвійного приходить швидше, а прочитати наступний запит за цей час не можна. */
const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 10;

/** Коротко, про які пари: «4КІ2, завтра 1 пара» або «4КІ2, 16 листопада, 3–4 пари». */
function shortTitle(change: ChangeDto): string {
  const relative = relativeDayLabel(change.date, todayInKyiv());
  return relative
    ? `${change.group.code}, ${relative.toLocaleLowerCase('uk')} ${changePairs(change)}`
    : `${change.group.code}, ${formatDayMonth(change.date)}, ${changePairs(change)}`;
}

/**
 * Що сказати після відповіді — до того, як вона піде на сервер: один рядок і «Скасувати» (DESIGN §11.6).
 * Решту каже сам список: рядок зник, пара зʼявиться в розкладі.
 */
function replyToast(change: ChangeDto, decision: ReplyVariables['decision']): string {
  const title = shortTitle(change);
  if (decision === 'CONFIRM') return `Підтверджено: ${title}`;
  return change.approvalMode === 'NOTIFY' && change.status === 'APPLIED'
    ? `Диспетчера повідомлено: ${title}`
    : `Ви відмовилися: ${title}`;
}

/** Відповідь, що чекає кінця вікна «Скасувати». */
interface PendingReply {
  timer: ReturnType<typeof setTimeout>;
  variables: ReplyVariables;
  toast: string | number;
}

/**
 * Відповідь з можливістю передумати: рядок зникає одразу, а запит іде лише через 8 с, якщо людина не натиснула
 * «Скасувати» (так само, як видалення відсутності). Піти зі сторінки — не передумати: відкладені відповіді
 * йдуть одразу — і коли кабінет закривають у застосунку (unmount), і коли ховають чи закривають саму вкладку
 * або PWA (pagehide, visibilitychange → hidden): тоді таймер уже може не спрацювати. Запит із keepalive
 * (src/api/me.ts) доходить і після закриття. Вихід з облікового запису теж спершу надсилає їх і чекає відповіді
 * (auth/pendingActions.ts): після нього токена немає. Кожна відповідь іде рівно раз: хто перший забрав її з черги
 * (таймер, приховування, unmount, вихід), той і шле. Якщо сервер відмовив, рядок повертається з поясненням.
 */
function useDeferredReply(onUndone: (id: Uuid) => void, onFailed: (id: Uuid) => void) {
  const reply = useReplyToChange();
  const [held, setHeld] = useState<ReadonlySet<Uuid>>(new Set());
  const pending = useRef(new Map<Uuid, PendingReply>());
  // коментар до відмови, що повернулася («Скасувати» чи відмова сервера): рядок зʼявляється знову з тим самим текстом
  const drafts = useRef(new Map<Uuid, string>());
  const { mutateAsync } = reply;

  const release = useCallback(
    (id: Uuid) =>
      setHeld((current) => {
        if (!current.has(id)) return current;
        const next = new Set(current);
        next.delete(id);
        return next;
      }),
    [],
  );

  /** Забирає відповідь із черги: після цього її вже не надішле ніхто інший і не скасує «Скасувати». */
  const take = useCallback((id: Uuid): PendingReply | undefined => {
    const entry = pending.current.get(id);
    if (!entry) return undefined;
    pending.current.delete(id);
    clearTimeout(entry.timer);
    return entry;
  }, []);

  // рядок лишається схованим, доки кеш не отримає нову відповідь (успіх) чи не повернеться назад (помилка).
  // Сповіщення з «Скасувати» закриваємо тут, а не чекаємо його власного відліку: Sonner ставить його на паузу,
  // поки над ним курсор, і кнопка пережила б уже надіслану відповідь.
  // Чекаємо саме свій запит, а не колбек mutate: коли відповідей кілька поспіль, той спрацьовує лише для останньої,
  // і рядок першої, яку сервер відхилив, лишився б схованим.
  const send = useCallback(
    (id: Uuid) => {
      const entry = take(id);
      if (!entry) return;
      notify.dismiss(entry.toast);
      const done = mutateAsync(entry.variables);
      trackSending(`Відповідь на ${changeWords(entry.variables.kind).accusative}: ${entry.variables.label ?? ''}`, done);
      done.then(
        () => {
          drafts.current.delete(id);
          release(id);
        },
        () => {
          onFailed(id); // про збій уже сказав useReplyToChange
          release(id);
        },
      );
    },
    [mutateAsync, release, take, onFailed],
  );

  useEffect(() => {
    const queue = pending.current;
    // сторінку ховають або закривають: надсилаємо зараз, «Скасувати» в сповіщенні вже нічого не скасує
    return flushOnLeave(() => {
      for (const id of [...queue.keys()]) send(id);
    });
  }, [send]);

  const answer = (change: ChangeDto, decision: ReplyVariables['decision'], comment?: string) => {
    const variables: ReplyVariables = { id: change.id, decision, comment, label: shortTitle(change), kind: change.kind };
    if (decision === 'DECLINE' && comment) drafts.current.set(change.id, comment);
    setHeld((current) => new Set(current).add(change.id));
    const timer = setTimeout(() => send(change.id), REPLY_UNDO_MS);
    const toast = notify.undo(replyToast(change, decision), {
      duration: REPLY_UNDO_MS,
      onUndo: () => {
        if (take(change.id)) {
          release(change.id);
          onUndone(change.id);
        }
        // кнопку встигли натиснути, коли відповідь уже пішла: кажемо чесно, а не мовчки закриваємо
        else notify.info('Відповідь уже надіслано, скасувати не вийде');
      },
    });
    pending.current.set(change.id, { timer, variables, toast });
  };

  const draftFor = (id: Uuid): string => drafts.current.get(id) ?? '';

  return { held, answer, draftFor };
}

/**
 * Заміни, що чекають моєї відповіді, — головна дія кабінету, тому стоять угорі. Немає запитів — немає й
 * блоку (спокійне речення про це — у «Моїх замінах»). Нові приходять наживо (SSE `change.updated`) —
 * з підсвіткою рядка й сповіщенням. Відповідь можна скасувати протягом 8 с.
 */
export function SubstitutionRequests({ teacherId }: { teacherId: Uuid }) {
  const changes = useMyChanges();
  // куди поставити фокус після того, як рядок пішов (відповідь) чи повернувся («Скасувати»)
  // `ifLost` — лише коли фокус загубився: відмова сервера приходить через 8 с, людина вже може бути деінде
  // `leaving` — рядок забрав диспетчер: він зникне лише з новими даними, доти фокус не чіпаємо
  const refocus = useRef<{ index: number; leaving?: Uuid } | { id: Uuid; ifLost?: boolean } | null>(null);
  const failed = useCallback((id: Uuid) => {
    refocus.current = { id, ifLost: true };
  }, []);
  const { held, answer, draftFor } = useDeferredReply((id) => {
    refocus.current = { id };
  }, failed);
  const list = useRef<HTMLUListElement>(null);
  const narrow = useMediaQuery('(max-width: 47.999rem)');
  const [expanded, setExpanded] = useState(false);
  const [fresh, setFresh] = useState<ReadonlySet<Uuid>>(new Set());

  const { clock } = useNow();
  const today = clock.date;
  const todayBells = useBells(today);
  const waiting = awaitingAnswer(changes.data ?? [], today).filter((change) => !held.has(change.id));
  const dayClock = todayBells.data ? { bells: todayBells.data.slots, minutes: clock.minutes } : null;
  // пара минула — рядок лише «Підтверджую», без заповненої кнопки: однакова ієрархія в усіх рядках
  const passed = (change: ChangeDto) => changePassed(change, today, dayClock);
  const urgent = mostUrgent(waiting, clockNow(), passed);

  // Keep the nearest actionable deadline visible before older notices, preserving the order of all other rows.
  const prioritized = urgent ? waiting.toSorted((a, b) => Number(b.id === urgent) - Number(a.id === urgent)) : waiting;

  // посилання з листа `/me?change={id}`: ця картка підсвічена й прокручена в поле зору (один раз)
  const [params] = useSearchParams();
  const linked = params.get('change');
  const linkedWaiting = linked !== null && waiting.some((change) => change.id === linked);
  const scrolled = useRef<string | null>(null);
  const cards = useElementRegistry();
  const { get: cardFor } = cards;

  useServerEvent('change.updated', (change) => {
    // пару, поділену на підгрупи, ведуть двоє: запит — кожному з них
    const mine = changeHasTeacher(change, teacherId);
    // запит був у списку, а диспетчер його скасував чи передав іншому: рядок зникне разом із вікном відмови, тож кажемо
    // чому — тими самими словами, що й за старим посиланням із листа
    const state = linkedChange(mine ? [change] : [], change.id, today);
    if (state.kind !== 'waiting' && waiting.some((item) => item.id === change.id)) {
      notify.info(state.message, { id: `request-gone-${change.id}`, description: state.description });
      const card = cardFor(change.id);
      // людина саме в цій картці чи в її вікні «Не можу» (воно в порталі)
      if (card && (card.contains(document.activeElement) || card.querySelector('[aria-expanded="true"]'))) {
        refocus.current = { index: [...(list.current?.children ?? [])].indexOf(card), leaving: change.id };
      }
      return;
    }
    if (!mine) return;
    const request = change.status === 'PENDING_CONFIRMATION';
    const notice = isUnansweredNotice(change, todayInKyiv()) && change.history.length === 1;
    if (!request && !notice) return;
    setExpanded(true);
    setFresh((current) => new Set(current).add(change.id));
    notify.info(`${notice ? 'Вам призначено' : 'Новий запит на'} ${changeWords(change.kind).accusative}: ${shortTitle(change)}`);
  });

  useEffect(() => {
    if (!linkedWaiting || linked === null || scrolled.current === linked) return;
    scrolled.current = linked;
    cardFor(linked)?.scrollIntoView?.({ block: 'center' });
  }, [linked, linkedWaiting, cardFor]);

  // Фокус не падає на <body>: рядок, на якому він був, зник (відповідь) — фокус на сусідню картку на тому ж
  // місці (чи попередню), а її кнопки — над сповіщенням «Скасувати»; карток більше немає — на «Мої пари».
  // Лише коли фокус справді загубився (на body чи у сповіщенні, що зникає): людину, яка вже пішла далі, не
  // смикаємо. «Скасувати» повертає рядок — фокус знову на ньому (якщо людина не пише в іншому полі).
  useEffect(() => {
    const target = refocus.current;
    if (target === null) return;
    if ('index' in target && target.leaving && cardFor(target.leaving)) return;
    refocus.current = null;
    const active = document.activeElement;
    const lost = active === null || active === document.body || active.closest('[data-sonner-toaster]') !== null;
    if ('id' in target) {
      // сервер відмовив, і рядок повернувся на своє місце: фокус, що впав разом із сусідньою карткою, — на ньому
      if (target.ifLost && !lost) return;
      const typing = active instanceof HTMLElement && (active.isContentEditable || active.matches('input, textarea, select'));
      const button = typing ? null : cardFor(target.id)?.querySelector<HTMLElement>('button');
      if (!button) return;
      button.focus();
      // фокус ішов зі сповіщення: Sonner, втрачаючи його, повертає фокус туди, де той був до сповіщення, —
      // уже після нашого переходу. Другий раз сповіщення вже не втручається
      if (document.activeElement !== button) button.focus();
      return;
    }
    if (!lost) return;
    const rows = [...(list.current?.children ?? [])].filter((row): row is HTMLElement => row instanceof HTMLElement);
    const row = rows[Math.min(target.index, rows.length - 1)];
    if (row) {
      row.querySelector<HTMLElement>('button')?.focus();
      keepClearOfToast(row);
      return;
    }
    const next = document.getElementById('my-lessons-heading');
    if (!next) return;
    next.tabIndex = -1;
    next.focus({ preventScroll: true });
  });

  // розгорнули кнопкою з часом сьогоднішньої пари — ця картка має опинитися в полі зору
  const reveal = useRef<Uuid | null>(null);
  const lastClick = useRef<Pick<MouseEvent, 'clientX' | 'clientY' | 'timeStamp'> | null>(null);
  useEffect(() => {
    const id = reveal.current;
    if (!expanded || id === null) return;
    reveal.current = null;
    cardFor(id)?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded, cardFor]);

  if (waiting.length === 0) return null;
  const limit = narrow ? 1 : 3;
  const showAll = expanded || linkedWaiting;
  const shown = showAll ? prioritized : prioritized.slice(0, limit);
  const reply = (change: ChangeDto, decision: ReplyVariables['decision'], comment?: string) => {
    refocus.current = { index: shown.indexOf(change) };
    answer(change, decision, comment);
  };
  // перший клік подвійного вже відповів, рядок зник, і під курсором — кнопка іншого запиту. Safari на айфоні обидва
  // дотики подвійного рахує першими (detail 1), тож дивимося ще й на місце та час; Enter (detail 0) — завжди відповідь
  const isSecondClick = ({ detail, clientX, clientY, timeStamp }: MouseEvent) => {
    const last = lastClick.current;
    lastClick.current = detail > 0 ? { clientX, clientY, timeStamp } : null;
    if (detail !== 1 || !last) return detail > 1;
    return timeStamp - last.timeStamp < DOUBLE_CLICK_MS && Math.hypot(clientX - last.clientX, clientY - last.clientY) <= DOUBLE_CLICK_PX;
  };
  const [one, few, many] = changesCountForms(waiting);
  const requestForms = [`${one} чекає`, `${few} чекають`, `${many} чекають`] as const;
  const more = prioritized.length - limit;
  // строк відповіді на завтра стоїть першим, але пара сьогодні не має ховатися мовчки: її час — на кнопці
  const soon = more > 0 ? nearestTodayHidden(prioritized.slice(limit), today, passed) : null;
  const soonStart = soon ? changeTimes(soon, todayBells.data?.slots).startsAt : null;
  const soonText = soon ? (soonStart ? `сьогодні ${atClock(soonStart)}` : `сьогодні ${changePairs(soon)}`) : null;

  return (
    <section aria-labelledby="requests-heading" aria-live="polite" className="teacher-inbox flex min-w-0 flex-col gap-2">
      <h2 id="requests-heading" className="text-body font-semibold text-primary sm:text-heading">
        {countLabel(waiting.length, requestForms)} вашої відповіді
      </h2>
      {/* пласка панель на лініях; тоноване тло найтерміновішого рядка обрізане по її радіусу */}
      <ul ref={list} id="teacher-requests" className="flex flex-col divide-y divide-[var(--border-color-separator)] overflow-clip rounded-panel border border-default bg-surface">
        {shown.map((change) => (
          <li
            key={change.id}
            id={`change-${change.id}`}
            ref={cards.register(change.id)}
            // знизу — нижнє меню телефона: прокручена до картки сторінка ставить її над ним, а не під ним
            className="scroll-mt-(--sticky-top) scroll-mb-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+0.75rem)] lg:scroll-mb-3"
          >
            <SubstitutionCard
              change={change}
              teacherId={teacherId}
              primary={change.id === urgent}
              fresh={fresh.has(change.id) || change.id === linked}
              draft={draftFor(change.id)}
              onConfirm={(event) => {
                if (!isSecondClick(event)) reply(change, 'CONFIRM');
              }}
              onDecline={(comment) => reply(change, 'DECLINE', comment)}
            />
          </li>
        ))}
      </ul>
      {more > 0 && !linkedWaiting ? (
        <Button
          variant="ghost"
          size="sm"
          // підпис стоїть на краю списку, як заголовок і картки; ціль дотику лишається 44 px
          className="-ms-3 self-start"
          aria-expanded={expanded}
          aria-controls="teacher-requests"
          onClick={() => {
            reveal.current = !expanded && soon ? soon.id : null;
            setExpanded(!expanded);
          }}
          iconEnd={<ChevronDown className={expanded ? 'size-4 rotate-180' : 'size-4'} aria-hidden="true" />}
        >
          {expanded ? 'Згорнути' : `Ще ${countLabel(more, changesCountForms(prioritized.slice(limit)))}${soonText ? ` · ${soonText}` : ''}`}
        </Button>
      ) : null}
    </section>
  );
}
