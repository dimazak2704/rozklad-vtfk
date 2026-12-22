import type { ComponentProps, ReactNode } from 'react';
import { Drawer, DrawerContent } from '../ui/Drawer';
import { LessonDetails } from './LessonDetails';

/**
 * Вміст картки деталей: пропси `LessonDetails` або функція, що малює картку сама (отримує `onNavigate`, який
 * закриває шторку при переході; у картці при наведенні — без нього).
 */
export type LessonSheetContent = ComponentProps<typeof LessonDetails> | ((onNavigate?: () => void) => ReactNode);

export interface LessonSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  content: LessonSheetContent;
  /** Куди повернути фокус після закриття (рядок чи клітинка, з якої відкрили), якщо він ще на сторінці. */
  returnFocusTo?: () => HTMLElement | null;
}

/**
 * Деталі пари на телефоні — шторка знизу (vaul). Окрема частина коду: LessonCell вантажить її з першим
 * дотиком до пари, а не разом з розкладом, і монтує одну шторку на клітинку лише після першого відкриття.
 */
export function LessonSheet({ open, onOpenChange, label, content, returnFocusTo }: LessonSheetProps) {
  // перехід з шторки (викладач, аудиторія, група) закриває її: нова сторінка не відкривається під шторкою
  const close = () => onOpenChange(false);
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        title={label}
        titleClassName="sr-only"
        onCloseAutoFocus={(event) => {
          // iOS Safari не фокусує кнопку від дотику: без цього фокус після закриття падав на <body>
          // (чи на давно сфокусований елемент), і читач екрана починав сторінку спочатку
          const trigger = returnFocusTo?.();
          if (!trigger?.isConnected) return;
          event.preventDefault();
          trigger.focus({ preventScroll: true });
        }}
      >
        {typeof content === 'function' ? content(close) : <LessonDetails {...content} onNavigate={close} />}
      </DrawerContent>
    </Drawer>
  );
}
