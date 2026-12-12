import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GradebookEntryDto } from '@/api/types';
import { Button } from '@/components/ui';
import { auditMoment } from './grid-model';

/** Ширина нотатки й відступ від клітинки, px. */
const NOTE_WIDTH = 272;
const GAP = 6;
const EDGE = 8;

export interface CellNoteProps {
  id: string;
  /** Клітинка, біля якої стоїть нотатка (елемент з `data-pos`); null — її зараз немає в DOM. */
  getAnchor: () => HTMLElement | null;
  /**
   * Прокручувана область сітки. Її `scroll-padding` — закріплені заголовок і стовпець імен: клітинка, що пішла під
   * них або за край області, нотатки не показує (нотатка не вказує в нікуди).
   */
  getViewport: () => HTMLElement | null;
  entry: GradebookEntryDto;
  /** «Студент01 І., 12.11 пара 3». */
  cell: string;
  today: string;
  /** Нотатку відкрили довгим дотиком: є кнопка «Змінити», бо Shift+F2 на планшеті немає. */
  pinned: boolean;
  /** Чи можна змінити коментар (клітинка відкрита для запису). */
  onEdit: (() => void) | null;
  onClose: () => void;
}

/**
 * Коментар клітинки, як нотатка в Google Таблицях: зʼявляється при наведенні чи фокусі на клітинці з кутиком,
 * поруч із нею, з автором і часом останньої зміни клітинки. Не перехоплює мишу (крім закріпленої довгим
 * дотиком), тож не заважає вести курсор далі сіткою. Сам текст коментаря читач екрана чує в підписі клітинки.
 */
export function CellNote({ id, getAnchor, getViewport, entry, cell, today, pinned, onEdit, onClose }: CellNoteProps) {
  const note = useRef<HTMLDivElement>(null);
  /** Де стоїть нотатка; `clipped` — клітинка вийшла з видимої частини сітки (або її вже немає в DOM). */
  const [layout, setLayout] = useState<NoteLayout | null>(null);

  useLayoutEffect(() => {
    const next = measureNote(getAnchor(), getViewport(), note.current);
    if (next) setLayout((previous) => (sameLayout(previous, next) ? previous : next));
  }, [getAnchor, getViewport, entry.comment]);

  // нотатка стоїть у вікні (fixed): її зсуває прокрутка і сітки, і сторінки, і зміна розміру вікна
  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const next = measureNote(getAnchor(), getViewport(), note.current);
        if (next) setLayout((previous) => (sameLayout(previous, next) ? previous : next));
      });
    };
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
    };
  }, [getAnchor, getViewport]);
  const clipped = layout?.clipped ?? false;

  const who = [entry.updatedBy, auditMoment(entry.updatedAt, today)].filter(Boolean).join(' · ');

  return createPortal(
    <div
      ref={note}
      id={id}
      role="note"
      aria-label={`Коментар: ${cell}`}
      data-pinned={pinned || undefined}
      className="anim-pop fixed z-40 rounded-popover border border-default bg-raised p-3 text-primary shadow-popover"
      style={{
        width: `min(${NOTE_WIDTH}px, calc(100vw - ${2 * EDGE}px))`,
        left: layout?.left ?? -9999,
        top: layout?.top ?? -9999,
        // наведена нотатка — лише для читання: миша йде крізь неї до сусідніх клітинок
        pointerEvents: pinned && !clipped ? 'auto' : 'none',
        visibility: clipped ? 'hidden' : undefined,
      }}
    >
      <p className="text-ui whitespace-pre-wrap break-words">{entry.comment}</p>
      {entry.commentPublic ? <p className="mt-1.5 text-caption font-[650] text-accent">Бачить студент</p> : null}
      {who ? <p className="mt-1.5 text-caption text-secondary">Змінено: {who}</p> : null}
      {pinned ? (
        <div className="mt-3 flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onClose}>
            Закрити
          </Button>
          {onEdit ? (
            <Button size="sm" variant="secondary" onClick={onEdit}>
              Змінити коментар
            </Button>
          ) : null}
        </div>
      ) : onEdit ? (
        <p className="mt-1.5 text-caption text-muted">Shift+F2 — змінити</p>
      ) : null}
    </div>,
    document.body,
  );
}

interface NoteLayout {
  left: number;
  top: number;
  clipped: boolean;
}

function sameLayout(a: NoteLayout | null, b: NoteLayout): boolean {
  return a !== null && a.left === b.left && a.top === b.top && a.clipped === b.clipped;
}

/**
 * Місце нотатки біля клітинки: праворуч; не влазить — ліворуч; ще ні — під клітинкою. Клітинки немає в DOM або її
 * не видно в сітці — нотатку ховаємо на старому місці. `null`: самої нотатки ще немає.
 */
function measureNote(target: HTMLElement | null, viewport: HTMLElement | null, element: HTMLElement | null): NoteLayout | null {
  if (!element) return null;
  if (!target) return { left: -9999, top: -9999, clipped: true };
  const box = target.getBoundingClientRect();
  if (outsideViewport(box, viewport)) return { left: -9999, top: -9999, clipped: true };
  const height = element.offsetHeight;
  const width = Math.min(NOTE_WIDTH, window.innerWidth - 2 * EDGE);
  let left = box.right + GAP;
  let top = box.top;
  if (left + width > window.innerWidth - EDGE) left = box.left - GAP - width;
  if (left < EDGE) {
    left = Math.max(EDGE, Math.min(box.left, window.innerWidth - EDGE - width));
    top = box.bottom + GAP;
  }
  if (top + height > window.innerHeight - EDGE) top = Math.max(EDGE, window.innerHeight - EDGE - height);
  return { left, top, clipped: false };
}

/**
 * Чи клітинка повністю поза видимою частиною сітки: за її краями або під закріпленими заголовком і стовпцем імен
 * (`scroll-padding` області). Без розкладки (нульові розміри, як у jsdom) — не ховаємо.
 */
function outsideViewport(box: DOMRect, viewport: HTMLElement | null): boolean {
  if (!viewport || (box.width === 0 && box.height === 0)) return false;
  const area = viewport.getBoundingClientRect();
  const style = window.getComputedStyle(viewport);
  const padTop = Number.parseFloat(style.scrollPaddingTop) || 0;
  const padLeft = Number.parseFloat(style.scrollPaddingLeft) || 0;
  const top = area.top + viewport.clientTop + padTop;
  const left = area.left + viewport.clientLeft + padLeft;
  const bottom = area.top + viewport.clientTop + viewport.clientHeight;
  const right = area.left + viewport.clientLeft + viewport.clientWidth;
  return box.bottom <= top || box.top >= bottom || box.right <= left || box.left >= right;
}
