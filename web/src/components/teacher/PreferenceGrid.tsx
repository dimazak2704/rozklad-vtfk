import { Ban, ThumbsDown } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import type { BellSlotDto, PreferenceKind, Weekday } from '@/api/types';
import { cn } from '@/lib/cn';
import { capitalize, weekdayName, weekdayShort } from '@/lib/labels';
import {
  cellKey,
  KIND_CELL,
  KIND_TEXT,
  nextKind,
  PARITY_MARK,
  shorterDaysNote,
  WEEKDAYS,
  type CellKey,
  type CellLesson,
  type PreferenceMap,
} from './preferences';

/** Значок стану: на телефоні замість слова, ширше — поруч зі словом. */
function KindIcon({ kind, className }: { kind: PreferenceKind; className?: string }) {
  const Icon = kind === 'UNWANTED' ? ThumbsDown : Ban;
  return <Icon aria-hidden="true" className={cn('size-4 shrink-0', className)} />;
}

/**
 * Ключ до станів одним рядком: значок і слово. На телефоні в клітинці лише значок, тож без ключа
 * «небажано» від «неможливо» не відрізнити.
 */
export function PreferenceLegend({ className }: { className?: string }) {
  return (
    <p className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-caption font-[600]', className)}>
      {(['UNWANTED', 'UNAVAILABLE'] as const).map((kind) => (
        <span key={kind} className={cn('inline-flex items-center gap-1.5', kind === 'UNWANTED' ? 'text-change' : 'text-cancel')}>
          <KindIcon kind={kind} />
          {KIND_TEXT[kind]}
        </span>
      ))}
    </p>
  );
}

interface PreferenceGridProps {
  value: PreferenceMap;
  onCellChange: (key: CellKey, kind: PreferenceKind | null) => void;
  /** Дзвінки профілю, що діє, по днях: скільки пар і о котрій. */
  slotsByWeekday: ReadonlyMap<Weekday, readonly BellSlotDto[]>;
  /** Мої пари в клітинці за базовим розкладом семестру: «4КІ1 · СТП (чисельник)». */
  lessons?: ReadonlyMap<CellKey, readonly CellLesson[]>;
  describedBy?: string;
}

/**
 * Моя пара в клітинці — як у сітці «Мої пари»: крапка кольору дисципліни й код групи, під ними коротка назва
 * дисципліни та «чис»/«знам», якщо пара лише одного тижня. Повний текст — в aria-label кнопки, тому сам рядок
 * прихований від читача екрана.
 */
function CellLessonLine({ lesson }: { lesson: CellLesson }) {
  return (
    <span aria-hidden="true" data-line={lesson.line} className="flex max-w-full min-w-0 flex-col gap-0.5">
      {/* на телефоні клітинка вузька: код групи важливіший за крапку, тож крапка — лише ширше, а довге
          (підгрупа, назва дисципліни) переноситься, бо від «4…» чи «НД…» користі немає */}
      <span className="flex min-w-0 items-center gap-2">
        <span className="hidden size-2 shrink-0 rounded-full bg-[var(--line-dot)] sm:block" />
        <span className="min-w-0 font-display text-caption leading-4 font-semibold tracking-[0.01em] wrap-anywhere text-primary figures sm:truncate sm:text-cell sm:leading-5">
          {lesson.group}
        </span>
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-caption leading-4 text-secondary sm:flex-nowrap sm:ps-4">
        <span className="min-w-0 wrap-anywhere sm:truncate">{lesson.discipline}</span>
        {lesson.parity ? <span className="shrink-0 text-muted">{PARITY_MARK[lesson.parity]}</span> : null}
      </span>
    </span>
  );
}

/**
 * Сітка «день × пара». Клік або Enter/пробіл — наступний стан (порожньо → небажано → неможливо);
 * стрілки — переміщення, «1» — небажано, «2» — неможливо, «0» чи Delete — очистити.
 */
export function PreferenceGrid({ value, onCellChange, slotsByWeekday, lessons, describedBy }: PreferenceGridProps) {
  const maxPairs = Math.max(0, ...[...slotsByWeekday.values()].map((slots) => slots.length));
  const pairs = Array.from({ length: maxPairs }, (_, index) => index + 1);
  const exists = (weekday: number, pair: number) => (slotsByWeekday.get(weekday as Weekday)?.length ?? 0) >= pair;
  const [active, setActive] = useState<CellKey>(cellKey(1, 1));
  const buttons = useRef(new Map<CellKey, HTMLButtonElement>());

  const move = (weekday: number, pair: number) => {
    if (weekday < 1 || weekday > 5 || pair < 1 || pair > maxPairs || !exists(weekday, pair)) return;
    const key = cellKey(weekday, pair);
    setActive(key);
    buttons.current.get(key)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, weekday: number, pair: number) => {
    const key = cellKey(weekday, pair);
    switch (event.key) {
      case 'ArrowRight':
        move(weekday + 1, pair);
        break;
      case 'ArrowLeft':
        move(weekday - 1, pair);
        break;
      case 'ArrowDown':
        move(weekday, pair + 1);
        break;
      case 'ArrowUp':
        move(weekday, pair - 1);
        break;
      case 'Home':
        move(1, pair);
        break;
      case 'End':
        move(exists(5, pair) ? 5 : 4, pair);
        break;
      case '1':
        onCellChange(key, 'UNWANTED');
        break;
      case '2':
        onCellChange(key, 'UNAVAILABLE');
        break;
      case '0':
      case 'Delete':
      case 'Backspace':
        onCellChange(key, null);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const note = shorterDaysNote(slotsByWeekday, maxPairs);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-x-auto rounded-hero border border-separator bg-surface">
        <table className="w-full min-w-[17rem] table-fixed border-separate border-spacing-0 sm:min-w-[34rem]">
          <caption className="sr-only">Побажання: дні тижня й пари</caption>
          <colgroup>
            <col className="w-11 min-[360px]:w-12 sm:w-[5.5rem]" />
            {WEEKDAYS.map((weekday) => (
              <col key={weekday} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {/* шапка — як у сітці тижня, лише без дат: побажання діють на кожен такий день семестру */}
              <th scope="col" className="h-14 border-b border-separator px-2 text-start sm:px-4">
                <span className="hidden text-caption font-semibold text-muted sm:inline">Пара</span>
                <span className="sr-only sm:hidden">Пара</span>
              </th>
              {WEEKDAYS.map((weekday) => (
                <th key={weekday} scope="col" className="h-14 border-b border-separator px-2 text-start text-ui font-semibold text-secondary sm:px-3.5">
                  <span className="min-[1100px]:hidden">{weekdayShort(weekday)}</span>
                  <span className="hidden min-[1100px]:inline">{capitalize(weekdayName(weekday))}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pairs.map((pair, index) => {
              const rowTime = slotsByWeekday.get(1)?.find((s) => s.pair === pair);
              // як у сітці тижня: лише лінії між рядками, без рамки довкола кожної клітинки
              const rule = index < pairs.length - 1 ? 'border-b border-separator' : '';
              return (
                <tr key={pair}>
                  <th scope="row" className={cn('px-1 py-2 text-start align-top min-[360px]:px-2 sm:px-4', rule)}>
                    <span className="block text-title leading-7 font-semibold text-primary figures">{pair}</span>
                    {rowTime ? <span className="text-caption font-normal text-secondary figures">{rowTime.startsAt}</span> : null}
                  </th>
                  {WEEKDAYS.map((weekday) => {
                    if (!exists(weekday, pair)) {
                      return (
                        <td key={weekday} className={cn('h-px p-1', rule)}>
                          {/* у цей день стільки пар за дзвінками немає: заштриховане місце, а пояснення — один раз під сіткою */}
                          <span aria-hidden="true" className="block h-full min-h-14 rounded-cell hatch" />
                          <span className="sr-only">пари немає</span>
                        </td>
                      );
                    }
                    const key = cellKey(weekday, pair);
                    const kind = value.get(key) ?? null;
                    const slot = slotsByWeekday.get(weekday)?.find((s) => s.pair === pair);
                    const mine = lessons?.get(key) ?? [];
                    const state = kind ? KIND_TEXT[kind] : 'без побажань';
                    // моя пара без позначки — пастельне тло дисципліни, як картка в «Моїх парах»; позначка — тло стану
                    const line = mine[0]?.line;
                    return (
                      // h-px + h-full у кнопці: рядок росте за найвищою клітинкою, а кольорове тло стану — на всю клітинку
                      <td key={weekday} className={cn('h-px p-1', rule)}>
                        <button
                          ref={(element) => {
                            if (element) buttons.current.set(key, element);
                            else buttons.current.delete(key);
                          }}
                          type="button"
                          data-line={kind ? undefined : line}
                          tabIndex={key === active ? 0 : -1}
                          aria-label={`${capitalize(weekdayName(weekday))}, ${pair} пара${slot ? ` (${slot.startsAt}–${slot.endsAt})` : ''}: ${state}${mine.length > 0 ? `. Ваші пари тут: ${mine.map((lesson) => lesson.label).join('; ')}` : ''}`}
                          aria-describedby={describedBy}
                          onFocus={() => setActive(key)}
                          onClick={() => onCellChange(key, nextKind(kind))}
                          onKeyDown={(event) => onKeyDown(event, weekday, pair)}
                          className={cn(
                            // вміст посередині клітинки за висотою; позначка без пари — ще й за шириною
                            'flex h-full min-h-14 w-full flex-col justify-center gap-1 rounded-cell px-1 py-2 text-start sm:px-2.5',
                            mine.length > 0 ? 'items-start' : 'items-center',
                            'transition-[background-color] duration-100 ease-out',
                            'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                            kind
                              ? KIND_CELL[kind]
                              : line === undefined
                                ? 'hover-fine:bg-hover active:bg-active'
                                : // натискання на крок сильніше за наведення: тон лінії з домішкою кольору тексту
                                  // (у світлій темі темнішає, у темній світлішає), без зсуву
                                  'bg-[color-mix(in_oklab,var(--line-tint)_50%,var(--c-bg-surface))] hover-fine:bg-[var(--line-tint)] active:bg-[color-mix(in_oklab,var(--line-tint)_88%,var(--c-text-primary))]',
                          )}
                        >
                          {kind ? (
                            <span className="inline-flex max-w-full items-center gap-1.5 text-caption font-[650]">
                              <KindIcon kind={kind} />
                              <span className="hidden truncate sm:inline">{KIND_TEXT[kind]}</span>
                            </span>
                          ) : null}
                          {mine.map((lesson) => (
                            <CellLessonLine key={lesson.label} lesson={lesson} />
                          ))}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {note ? <p className="text-caption text-secondary">{note}</p> : null}
    </div>
  );
}
