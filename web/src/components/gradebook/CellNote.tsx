import { useLayoutEffect, useRef, useState } from 'react';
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
  /** Перерахувати позицію, коли сітка прокрутилась (ключ змінюється — нотатка стає на нове місце). */
  scrollKey: number;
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
export function CellNote({ id, getAnchor, scrollKey, entry, cell, today, pinned, onEdit, onClose }: CellNoteProps) {
  const note = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const target = getAnchor();
    const element = note.current;
    if (!target || !element) return;
    const box = target.getBoundingClientRect();
    const height = element.offsetHeight;
    const width = Math.min(NOTE_WIDTH, window.innerWidth - 2 * EDGE);
    // праворуч від клітинки; не влазить — ліворуч; ще ні — під клітинкою
    let left = box.right + GAP;
    let top = box.top;
    if (left + width > window.innerWidth - EDGE) left = box.left - GAP - width;
    if (left < EDGE) {
      left = Math.max(EDGE, Math.min(box.left, window.innerWidth - EDGE - width));
      top = box.bottom + GAP;
    }
    if (top + height > window.innerHeight - EDGE) top = Math.max(EDGE, window.innerHeight - EDGE - height);
    setPlace((previous) => (previous && previous.left === left && previous.top === top ? previous : { left, top }));
  }, [getAnchor, scrollKey, entry.comment]);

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
        left: place?.left ?? -9999,
        top: place?.top ?? -9999,
        // наведена нотатка — лише для читання: миша йде крізь неї до сусідніх клітинок
        pointerEvents: pinned ? 'auto' : 'none',
      }}
    >
      <p className="text-ui whitespace-pre-wrap break-words">{entry.comment}</p>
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
