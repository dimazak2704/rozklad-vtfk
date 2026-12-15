import type { CSSProperties, ReactNode } from 'react';
import type { ChangeDto, OrderDto, OrderItemDto, Uuid } from '@/api/types';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatLongDate, formatOrderDateLine } from '@/lib/date';
import { CHANGE_KIND_LABEL, CHANGE_STATUS_LABEL } from '@/lib/labels';
import { ChangeTimeline } from '../ChangeTimeline';
import {
  cellLines,
  COLUMN_TWIPS,
  HEADER_TWIPS,
  mergedText,
  ORDER_DENSITY_METRICS,
  orderDensity,
  orderReasonText,
  SIGNATURE_GAP_AFTER_NOTES,
  SIGNATURE_GAP_AFTER_TABLE,
} from './density';

/**
 * Ширини колонок — ті самі, що в DOCX (twips 1000/760/1300/1900/1250/1300/1900/795 із 10205, 18 см), у відсотках.
 * «Пара» й «Ауд.» жирним курсивом 11 pt уміщаються цілими словами: у файлі коледжу вони ламаються на «Пар-а» й «А-у-д», тут — ні.
 */
const COLUMNS = COLUMN_TWIPS.map((width) => `${((width / COLUMN_TWIPS.reduce((sum, w) => sum + w, 0)) * 100).toFixed(2)}%`);
/**
 * Усі розміри аркуша — у пунктах A4: 1 pt = ширина аркуша / 595.28, тож пропорції ті самі, що в PDF.
 * Відступи комірок — як у DOCX і у файлах коледжу: 5.4 pt (0.19 см) з боків, згори й знизу 0 (рядок тримає мінімальна висота).
 * Без переносів за складами: Word їх не робить; розрив посеред слова — лише крайній випадок.
 * Колір — чистий чорний, як у PDF (токен --color-black у theme.css; без нього `border-black` не давав би CSS).
 */
const CELL = 'border border-black px-[calc(5.4*var(--pt))] py-0 [overflow-wrap:break-word]';
/** Комірка тіла таблиці: текст зліва вгорі, мінімальна висота рядка залежить від щільності. */
const BODY = cn(CELL, 'h-[var(--row-h)] text-left align-top');
/** Шапка: мінімум 32 pt — два рядки 11 pt («Причина / заміни») з повітрям до ліній. */
const HEAD = cn(CELL, 'h-[var(--head-h)] text-center align-middle');
const SERIF = '"Times New Roman", "Liberation Serif", Tinos, "Noto Serif", Times, serif';

/**
 * «РОЗПОРЯДЖЕННЯ» розрідженими літерами: +4 pt між літерами при 14 pt, як у DOCX (самі літери, не CSS-капітель).
 * Після останньої літери розрядки немає (від’ємний відступ її знімає), тож «Я №70» — звичайний пробіл, а слово по центру.
 */
function Spaced({ children }: { children: string }) {
  return <span className="me-[-0.2857em] tracking-[0.2857em]">{children}</span>;
}

/**
 * Текст комірки. Кілька підгруп сервер передає через перенесення рядка («Харченко О.\nМихальчук»), а в
 * комірках викладача й аудиторії — ще й через «/» («304/309»): друкуємо їх одне під одним, як DOCX.
 */
function Text({ value, slash = false }: { value: string | null; slash?: boolean }) {
  const lines = cellLines(value, slash);
  if (lines.length === 0) return null;
  return <span className="whitespace-pre-line">{lines.join('\n')}</span>;
}

function Merged({ children, span }: { children: ReactNode; span: number }) {
  return (
    <td colSpan={span} className={BODY}>
      {children}
    </td>
  );
}

/** Комірки рядка за його типом (DOMAIN §8): обʼєднані «ДОДАТКОВО», «За розкладом», «Пари не буде». */
function RowCells({ item }: { item: OrderItemDto }) {
  const left =
    item.rowType === 'ADDITIONAL' ? (
      <Merged span={2}>ДОДАТКОВО</Merged>
    ) : item.rowType === 'AS_SCHEDULED' ? (
      <Merged span={2}>За розкладом</Merged>
    ) : (
      <>
        <td className={BODY}>
          <Text value={item.fromDiscipline} />
        </td>
        <td className={BODY}>
          <Text value={item.fromTeacher} slash />
        </td>
      </>
    );
  const right =
    item.rowType === 'CANCELLATION' ? (
      <Merged span={2}>Пари не буде</Merged>
    ) : item.rowType === 'MERGE_SUBGROUPS' ? (
      // той самий текст, що друкує DOCX: «Об’єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи»
      <Merged span={2}>{mergedText(item)}</Merged>
    ) : (
      <>
        <td className={BODY}>
          <Text value={item.toDiscipline} />
        </td>
        <td className={BODY}>
          <Text value={item.toTeacher} slash />
        </td>
      </>
    );
  return (
    <>
      <td className={BODY}>{item.groupCode}</td>
      <td className={cn(BODY, 'whitespace-nowrap')}>{item.pairLabel}</td>
      {left}
      <td className={BODY}>
        {/* вичитаний предмет без причини — «Вичит.», як у DOCX */}
        <Text value={orderReasonText(item)} />
      </td>
      {right}
      <td className={BODY}>
        <Text value={item.roomText} slash />
      </td>
    </>
  );
}

/** Порожній рядок із лініями всіх колонок — роздільник і заглушка, як у паперових розпорядженнях. */
function BlankRow() {
  return (
    <tr aria-hidden="true">
      {COLUMNS.map((_, index) => (
        <td key={index} className={BODY} />
      ))}
    </tr>
  );
}

function ChangeHover({ change }: { change: ChangeDto }) {
  return (
    <div className="flex w-[min(20rem,calc(100vw-3rem))] flex-col gap-2.5 font-sans">
      <p className="text-ui font-semibold text-primary">
        {CHANGE_KIND_LABEL[change.kind]} · {change.group.code}, {change.pairFrom} пара
      </p>
      <p className="text-caption text-secondary">Стан: {CHANGE_STATUS_LABEL[change.status]}</p>
      <ChangeTimeline change={change} />
    </div>
  );
}

interface OrderSheetProps {
  order: OrderDto;
  /** Номер основного розпорядження — для шапки доповнення й виправлення (його номер не змінюється). */
  parentNumber?: number | null;
  /** Зміни дати: наведення на рядок показує, хто й коли її погодив. */
  changes?: ReadonlyMap<Uuid, ChangeDto>;
  /** Рядки, що щойно зʼявилися (живе оновлення). */
  fresh?: ReadonlySet<Uuid>;
  className?: string;
}

/**
 * Аркуш розпорядження у форматі коледжу (DOMAIN §8, фото seed/orders): A4, Times New Roman, шапка
 * з обʼєднаними колонками, усі типи рядків, «ЗАМІНА АУДИТОРІЙ», примітки й підпис. Розміри й пропорції —
 * ті самі, що в DOCX/PDF (OrderDocxRenderer): поля 1.5 см, текст 12 pt, шапка таблиці 11 pt жирним курсивом.
 * Завжди світлий («острівець» data-theme="light"), масштабується за шириною, як сторінка в переглядачі.
 */
export function OrderSheet({ order, parentNumber = null, changes, fresh, className }: OrderSheetProps) {
  const draft = order.status === 'DRAFT';
  // виправлення друкується під номером розпорядження, яке виправляє
  const shownNumber = order.kind === 'CORRECTION' ? parentNumber : order.number;
  const number = shownNumber !== null ? `№${shownNumber}` : '№ ____';
  const empty = order.items.length === 0 && order.roomChanges.length === 0;
  const density = orderDensity(order);
  const metrics = ORDER_DENSITY_METRICS[density];
  // порожні примітки DOCX не друкує — і тут їх немає
  const notes = order.notes.filter((note) => note.trim());
  const hasNotes = notes.length > 0;
  // без парності — лише день тижня, без «ПОНЕДІЛОК - »
  const weekdayLine = [order.weekdayLabel, order.parityLabel].map((part) => part?.trim()).filter(Boolean).join(' - ');
  const label =
    order.kind === 'AMENDMENT'
      ? `Доповнення ${number} до розпорядження №${parentNumber ?? '—'} на ${formatLongDate(order.date)}`
      : order.kind === 'CORRECTION'
        ? `Виправлення розпорядження ${number} на ${formatLongDate(order.date)}`
        : `Розпорядження ${number} на ${formatLongDate(order.date)}`;

  return (
    <div data-theme="light" className={cn('@container mx-auto w-full max-w-[52rem]', className)}>
      <article
        lang="uk"
        aria-label={draft ? `${label} (чернетка)` : label}
        className="relative min-h-[90cqw] overflow-hidden border border-default bg-surface p-[calc(42.52*var(--pt))] text-black"
        style={{ '--pt': 'calc(100cqw / 595.28)', fontFamily: SERIF, fontSize: 'clamp(8px, calc(12 * var(--pt)), 16.8px)', lineHeight: 1.15 } as CSSProperties}
      >
        {draft ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-[52%] left-1/2 -translate-x-1/2 -rotate-[24deg] text-[7em] font-bold tracking-[0.18em] whitespace-nowrap text-[var(--border-color-separator)] select-none"
          >
            ЧЕРНЕТКА
          </span>
        ) : null}

        {/* 14 pt заголовок, 12 pt підзаголовок і дата, 13 pt день тижня; до таблиці — 6 pt */}
        <header className="relative mb-[0.5em] text-center font-bold">
          <p className="text-[1.1667em]">
            {order.kind === 'AMENDMENT' ? (
              <>
                <Spaced>ДОПОВНЕННЯ</Spaced> {number}
                <span className="block text-[0.8571em] font-bold">до розпорядження №{parentNumber ?? '—'}</span>
              </>
            ) : (
              <>
                <Spaced>РОЗПОРЯДЖЕННЯ</Spaced> {number}
              </>
            )}
          </p>
          {/* підзаголовок — від core; дату пишемо як коледж: «На 04 грудня 2026 рік» (так само друкує DOCX) */}
          <p>{order.subtitle}</p>
          <p>{formatOrderDateLine(order.date)}</p>
          <p className="text-[1.0833em]">{weekdayLine}</p>
        </header>

        <table
          data-density={density}
          className="relative w-full table-fixed border-collapse"
          style={
            {
              '--row-h': `calc(${metrics.rowTwips / 20} * var(--pt))`,
              '--head-h': `calc(${HEADER_TWIPS / 20} * var(--pt))`,
            } as CSSProperties
          }
        >
          <colgroup>
            {COLUMNS.map((width, index) => (
              <col key={index} style={{ width }} />
            ))}
          </colgroup>
          <thead>
            {/* шапка — 11 pt жирним курсивом, по центру в обидва боки (у коледжу підписи «висять» угорі), висота від 32 pt */}
            <tr className="text-[0.9167em] font-bold italic">
              <th scope="col" className={HEAD}>
                Група
              </th>
              <th scope="col" className={HEAD}>
                Пара
              </th>
              <th scope="colgroup" colSpan={2} className={HEAD}>
                За розкладом
              </th>
              <th scope="col" className={HEAD}>
                Причина заміни
              </th>
              <th scope="colgroup" colSpan={2} className={HEAD}>
                По заміні
              </th>
              <th scope="col" className={HEAD}>
                Ауд.
              </th>
            </tr>
          </thead>
          {/* тіло — 12 pt; довге розпорядження стискається до 11 чи 10 pt, щоб лишитися на одній сторінці A4 (як DOCX) */}
          <tbody style={{ fontSize: `${metrics.fontPt / 12}em` }}>
            {empty ? (
              <tr>
                <td colSpan={8} className={cn(CELL, 'py-[1em] text-center align-middle font-sans text-[0.9em] text-muted')}>
                  Підтверджених змін на цю дату ще немає
                </td>
              </tr>
            ) : null}
            {order.items.map((item) => {
              const change = item.changeId ? changes?.get(item.changeId) : undefined;
              const row = (
                <tr
                  key={item.id}
                  className={cn(
                    change && 'cursor-help transition-[background-color] duration-100 hover-fine:bg-[var(--background-color-selected)]',
                    item.changeId && fresh?.has(item.changeId) && 'motion-safe:animate-[live-flash_2.4s_var(--ease-out)]',
                  )}
                >
                  <RowCells item={item} />
                </tr>
              );
              if (!change) return row;
              return (
                <HoverCard key={item.id} openDelay={350} closeDelay={100}>
                  <HoverCardTrigger asChild>{row}</HoverCardTrigger>
                  <HoverCardContent side="top" align="center">
                    <ChangeHover change={change} />
                  </HoverCardContent>
                </HoverCard>
              );
            })}
            <BlankRow />
            <tr>
              {/* 2 pt згори: бревіс «Й» (вищий за великі літери) не торкається лінії, як у DOCX */}
              <th scope="rowgroup" colSpan={8} className={cn(CELL, 'h-[var(--row-h)] pt-[calc(2*var(--pt))] text-center align-middle font-normal')}>
                ЗАМІНА АУДИТОРІЙ
              </th>
            </tr>
            {order.roomChanges.map((item) => (
              <tr key={item.id}>
                <td className={BODY}>{item.groupCode}</td>
                <td className={cn(BODY, 'whitespace-nowrap')}>{item.pairLabel}</td>
                {/* пʼять окремих порожніх комірок з лініями колонок, як у №105 */}
                {COLUMNS.slice(2, 7).map((_, index) => (
                  <td key={index} className={BODY} />
                ))}
                <td className={BODY}>
                  <Text value={item.roomText} slash />
                </td>
              </tr>
            ))}
            {order.roomChanges.length === 0 ? <BlankRow /> : null}
          </tbody>
        </table>

        {hasNotes ? (
          // примітки жирним, на 2 pt більші за таблицю (14 pt при 12 pt), відступ 1.5 см зліва й 1 см справа; перед ними 12 pt
          <div
            className="relative ps-[calc(42.52*var(--pt))] pe-[calc(28.35*var(--pt))] font-bold"
            style={{ fontSize: `${metrics.notesPt / 12}em`, marginTop: `${12 / metrics.notesPt}em` }}
          >
            {notes.map((note, index) => (
              <p key={`${index}-${note}`}>{note}</p>
            ))}
          </div>
        ) : null}

        {/*
          підпис — на 1 pt більший за таблицю; 16 pt після приміток (24 pt одразу після таблиці). Як у №70 і DOCX: посада
          на 1.25 см правіше за примітки (2.75 см = 1559 twips від краю таблиці), імʼя закінчується за 1.75 см (992 twips)
          від правого краю таблиці
        */}
        <footer
          className="relative flex items-baseline justify-between gap-[2em] ps-[calc(77.95*var(--pt))] pe-[calc(49.6*var(--pt))] font-bold"
          style={{
            fontSize: `${metrics.signaturePt / 12}em`,
            marginTop: `${(hasNotes ? SIGNATURE_GAP_AFTER_NOTES : SIGNATURE_GAP_AFTER_TABLE) / 20 / metrics.signaturePt}em`,
          }}
        >
          <span>{order.signatoryPosition}</span>
          <span>{order.signatoryName}</span>
        </footer>
      </article>
    </div>
  );
}
