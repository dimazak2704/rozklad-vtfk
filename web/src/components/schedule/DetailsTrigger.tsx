import { cloneElement, useEffect, useState, type ComponentProps, type MouseEvent, type ReactElement } from 'react';
import { useLazyComponent } from '@/hooks/useLazyComponent';
import { HoverDetails } from '../ui/HoverCard';
import { notify } from '../ui/toast';
import { LessonDetails } from './LessonDetails';
import type { LessonSheetContent, LessonSheetProps } from './LessonSheet';

const loadSheet = () => import('./LessonSheet').then((module) => module.LessonSheet);

function notifySheetFailed() {
  notify.error('Не вдалося відкрити деталі пари', undefined, { description: 'Перевірте звʼязок і оновіть сторінку.' });
}

/**
 * Телефон: дотик відкриває шторку з деталями. Код шторки (vaul) вантажиться з першим дотиком, а сама шторка
 * монтується лише відтоді — сотня клітинок тижня не тримає по шторці кожна. Не завантажилась — пояснюємо.
 */
function SheetTrigger({ label, content, children }: Omit<LessonSheetProps, 'open' | 'onOpenChange' | 'returnFocusTo'> & { children: ReactElement<ComponentProps<'button'>> }) {
  const [open, setOpen] = useState(false);
  // з чого відкрили: туди повертається фокус після закриття, навіть коли дотик кнопку не фокусував (iOS)
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const { Component: Sheet, failed } = useLazyComponent(loadSheet, open);
  // збій завантаження після першого дотику; далі кожен дотик одразу пояснює те саме
  useEffect(() => {
    if (failed) notifySheetFailed();
  }, [failed]);
  return (
    <>
      {cloneElement(children, {
        'aria-haspopup': 'dialog',
        'aria-expanded': open && !failed,
        onClick: (event: MouseEvent<HTMLButtonElement>) => {
          setTrigger(event.currentTarget);
          if (failed) notifySheetFailed();
          else setOpen(true);
        },
      })}
      {Sheet ? <Sheet open={open} onOpenChange={setOpen} label={label} content={content} returnFocusTo={() => trigger} /> : null}
    </>
  );
}

/**
 * Деталі пари: на компʼютері — картка при наведенні/Enter, на телефоні — шторка знизу. Спільна для клітинки
 * розкладу й рядка замін, тож картка всюди та сама (`LessonDetails`). `content` — пропси картки або функція,
 * що малює її сама (рядок замін спершу довантажує заняття з розкладу групи).
 */
export function DetailsTrigger({
  phone,
  label,
  content,
  children,
}: {
  phone: boolean;
  label: string;
  content: LessonSheetContent;
  children: ReactElement<ComponentProps<'button'>>;
}) {
  if (phone) {
    return (
      <SheetTrigger label={label} content={content}>
        {children}
      </SheetTrigger>
    );
  }
  return (
    <HoverDetails label={label} content={typeof content === 'function' ? content() : <LessonDetails {...content} />}>
      {children}
    </HoverDetails>
  );
}
