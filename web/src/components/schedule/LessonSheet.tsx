import type { ComponentProps } from 'react';
import { Drawer, DrawerContent } from '../ui/Drawer';
import { LessonDetails } from './LessonDetails';

export interface LessonSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  content: ComponentProps<typeof LessonDetails>;
}

/**
 * Деталі пари на телефоні — шторка знизу (vaul). Окрема частина коду: LessonCell вантажить її з першим
 * дотиком до пари, а не разом з розкладом, і монтує одну шторку на клітинку лише після першого відкриття.
 */
export function LessonSheet({ open, onOpenChange, label, content }: LessonSheetProps) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      {/* перехід з шторки (викладач, аудиторія, група) закриває її: нова сторінка не відкривається під шторкою */}
      <DrawerContent title={label} titleClassName="sr-only">
        <LessonDetails {...content} onNavigate={() => onOpenChange(false)} />
      </DrawerContent>
    </Drawer>
  );
}
