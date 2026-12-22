import { useId, useRef, useState, type MouseEvent } from 'react';
import { useBells } from '@/api/meta';
import type { ChangeDto, Uuid } from '@/api/types';
import { Button, Popover, PopoverClose, PopoverContent, PopoverTrigger, Textarea } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { changePairs, changeTimeText } from '@/lib/change-pairs';
import { changeWords } from '@/lib/change-words';
import { cn } from '@/lib/cn';
import { todayInKyiv } from '@/lib/date';
import { lineAttr } from '@/lib/discipline-color';
import { subgroupLabel } from '@/lib/labels';
import { changeDay, changeDisciplineTitle, changeJoinNote, changePartner, changePassed, changeReplaced, changeRoom, changeSubgroup, changeTitle, changeWhen, correctedRoom, deadlineText } from './change-text';

const COMMENT_MAX = 500;

interface SubstitutionCardProps {
  change: ChangeDto;
  /** Хто відповідає: пару, поділену на підгрупи, показуємо з його підгрупою й аудиторією. */
  teacherId?: Uuid | null;
  /** Клік потрібен списку: другий клік подвійного він не рахує. */
  onConfirm: (event: MouseEvent) => void;
  onDecline: (comment: string) => void;
  /** Прохання з найближчим строком: лише воно має заповнену кнопку, а строк стоїть першим рядком. */
  primary?: boolean;
  /** Щойно прийшов через живе оновлення — коротко підсвітити. */
  fresh?: boolean;
  /** Коментар відмови, що повернулася (скасували чи сервер відмовив): поле відкривається з ним, а не порожнім. */
  draft?: string;
}

/**
 * Заміна, що чекає відповіді, — один рядок списку: коли, що провести, у якій групі й де, замість кого.
 * Однакові дії в кожному рядку — «Підтверджую» / «Не можу»: для прохання (CONFIRM) це згода, для
 * повідомлення про призначену заміну (NOTIFY) — що викладач її бачив і проведе. «Не можу» — з необовʼязковим коментарем для диспетчера.
 * Будь-яку відповідь можна скасувати в сповіщенні протягом 8 с, тому підтверджувальних діалогів немає.
 */
export function SubstitutionCard({ change, teacherId = null, onConfirm, onDecline, primary = false, fresh = false, draft = '' }: SubstitutionCardProps) {
  const bells = useBells(change.date);
  const { now, clock } = useNow();
  const [comment, setComment] = useState(draft);
  // відмову надіслано: рядок зникає разом зі спливним вікном, і фокус ставить список, а не Radix
  const declined = useRef(false);
  const commentId = useId();
  const today = todayInKyiv(now);
  const pairs = changePairs(change);
  const several = change.pairTo > change.pairFrom;
  const time = changeTimeText(change, bells.data?.slots);
  const deadline = change.confirmDeadline ? new Date(change.confirmDeadline) : null;
  const overdue = deadline !== null && deadline.getTime() <= now.getTime();
  const discipline = change.new.discipline ?? change.original.discipline;
  const room = changeRoom(change, teacherId);
  const replaced = changeReplaced(change);
  const notice = change.approvalMode === 'NOTIFY';
  const mySubgroup = changeSubgroup(change, teacherId);
  // обʼєднання підгруп: пара для всієї групи замість двох пар підгруп — кажемо прямо, бо прийде вдвічі більше людей
  const subgroup = mySubgroup > 0 ? subgroupLabel(mySubgroup) : changeJoinNote(change);
  // пару групи поділено на підгрупи: хто веде іншу
  const partner = changePartner(change, teacherId);
  // пара вже скінчилася: «Не можу» нічого не змінить, лишається тільки сказати, що бачили
  const past = changePassed(change, today, bells.data ? { bells: bells.data.slots, minutes: clock.minutes } : null);

  // одне речення про стан замість трьох табличок: що це, до коли відповісти; строк — одним шматком, без переносу
  const due = deadline ? <span className="whitespace-nowrap">{deadlineText(deadline, today)}</span> : null;
  // додаткова пара й блок пар нікого не заміняють: у них свої слова
  const words = changeWords(change.kind);
  const assigned = `Вам призначено ${words.accusative}`;
  const asked = words === changeWords() ? 'Просять замінити' : `Просять провести ${words.accusative}`;
  const state = past ? (
    `${notice ? assigned : asked} · ${several ? 'пари вже минули' : 'пара вже минула'}`
  ) : notice ? (
    change.status === 'APPLIED' ? (
      `${words.title} ${words.masculine ? 'уже' : 'вже'} в розпорядженні${correctedRoom(change, teacherId) ? ', аудиторію змінено' : ''}`
    ) : (
      assigned
    )
  ) : overdue ? (
    'Строк відповіді минув'
  ) : due ? (
    <>Відповісти {due}</>
  ) : (
    asked
  );

  return (
    <article
      // у підписі для читача екрана рядок не переноситься: пробіл звичайний
      aria-label={`${notice ? `${words.masculine ? 'Новий' : 'Нова'} ${words.title.toLocaleLowerCase('uk')}` : `Запит на ${words.accusative}`}: ${change.group.code}, ${changeDay(change).toLocaleLowerCase('uk')}, ${pairs.replace('\u00a0', ' ')}`}
      className={cn(
        'grid gap-x-3 gap-y-2 px-3.5 py-3 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto] sm:items-center sm:px-4',
        // найтерміновіший рядок лише ледь тоновано: про строк каже бурштиновий рядок стану й заповнена кнопка, а не смуга збоку
        primary && 'bg-today-wash',
        // прийшов наживо: закреслення по старому значенню, слово стану заходить на 4 px, рядок ледь тоновано
        // й тоновання тихо сходить — один раз, лише transform, opacity і clip-path
        fresh && 'anim-arrive relative isolate',
      )}
    >
      <p className="flex flex-wrap items-baseline gap-x-2 sm:flex-col sm:gap-0.5">
        <span className="text-ui font-[650] text-secondary">{changeWhen(change, today)}</span>
        <span className="text-body font-bold text-primary figures">{pairs}</span>
        {time ? <span className="text-ui whitespace-nowrap text-secondary figures">{time}</span> : null}
      </p>

      <div className="flex min-w-0 flex-col gap-0.5">
        <p
          className={cn(
            primary && due && !overdue ? 'text-body font-[650]' : 'text-caption font-[600]',
            overdue ? 'text-cancel' : 'text-change',
            fresh && 'anim-word-in',
          )}
        >
          {state}
        </p>
        {/* що й у кого провести — головний рядок: дисципліна жирно, код групи — Geologica в кольорі тексту */}
        <p className="flex min-w-0 items-baseline gap-2 text-ui font-[650] wrap-anywhere text-primary">
          {discipline ? (
            <span {...lineAttr(discipline)} aria-hidden="true" className="relative -top-px size-2 shrink-0 self-center rounded-full bg-[var(--line-dot)]" />
          ) : null}
          <span className="min-w-0">
            {changeDisciplineTitle(change)}
            {/* група тримається за останнє слово назви: рядок не починається з «·» */}
            <span className="whitespace-nowrap">
              <span className="font-[500] text-muted">{' · '}</span>
              <span className="font-display font-semibold tracking-[0.01em]">{change.group.code}</span>
              {subgroup ? <span className="font-[500] text-secondary">, {subgroup}</span> : null}
            </span>
          </span>
        </p>
        <p className="text-caption text-secondary">
          {replaced ? (
            <>
              замість <s className={cn('decoration-[var(--text-decoration-color-change)]', fresh && 'anim-strike')}>{replaced}</s>
            </>
          ) : null}
          {replaced && room ? ' · ' : null}
          {room ? <span className="figures">{room}</span> : null}
        </p>
        {partner ? <p className="text-caption text-secondary">{partner}</p> : null}
      </div>

      <div className={cn('flex flex-wrap items-center gap-1', past ? 'sm:max-w-44' : 'sm:flex-nowrap')}>
        {/* заповнена лише в найтерміновішому рядку, і ніколи — у рядку про пару, що минула */}
        <Button
          size="sm"
          variant={primary && !past ? 'primary' : 'secondary'}
          onClick={onConfirm}
        >
          Підтверджую
        </Button>
        {past ? (
          // замість «Не можу» — чому його немає: пару вже провели, відмова нічого не змінить
          <span className="text-caption text-muted">Відмовитися вже не можна</span>
        ) : (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="ghost">Не можу</Button>
            </PopoverTrigger>
            <PopoverContent
              width="md"
              title={notice ? `Не можете провести ${several ? 'ці пари' : 'цю пару'}?` : `Відмовитися від ${words.genitive}?`}
              onCloseAutoFocus={(event) => {
                if (declined.current) event.preventDefault();
              }}
            >
              <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  declined.current = true;
                  onDecline(comment);
                }}
              >
                {/* вікно закриває сусідні рядки: про яку саме пару мова, видно в ньому самому */}
                <p className="-mt-2 text-ui text-secondary figures">{changeTitle(change, today)}</p>
                <label htmlFor={commentId} className="text-caption font-[650] text-primary">
                  Коментар для диспетчера <span className="font-[500] text-muted">(необовʼязково)</span>
                </label>
                <Textarea
                  id={commentId}
                  value={comment}
                  maxLength={COMMENT_MAX}
                  placeholder="Наприклад: маю пару в іншому корпусі"
                  onChange={(event) => setComment(event.target.value)}
                  rows={2}
                />
                <div className="flex justify-end gap-2">
                  <PopoverClose asChild>
                    <Button variant="ghost" size="sm">
                      {notice ? 'Не повідомляти' : 'Не відмовлятися'}
                    </Button>
                  </PopoverClose>
                  {/* відмова — не втрата даних: звичайна кнопка, а передумати можна в сповіщенні */}
                  <Button type="submit" variant="secondary" size="sm">
                    {notice ? 'Повідомити диспетчера' : 'Відмовитися'}
                  </Button>
                </div>
              </form>
            </PopoverContent>
          </Popover>
        )}
      </div>
    </article>
  );
}
