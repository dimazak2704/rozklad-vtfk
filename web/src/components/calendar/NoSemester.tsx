import { CalendarPlus } from 'lucide-react';
import { Link } from 'react-router';
import { buttonClass, EmptyState } from '@/components/ui';

/**
 * Ні поточного, ні активного семестру (перший запуск або семестр ще не зробили активним): сторінка, що живе
 * в межах семестру, веде до календаря. Її запити без семестру вимкнені, тож скелет стояв би без кінця.
 */
export function NoSemester({ description }: { description: string }) {
  return (
    <EmptyState
      title="Активного семестру ще немає."
      description={description}
      action={
        <Link to="/admin/calendar" className={buttonClass({ variant: 'primary' })}>
          <CalendarPlus aria-hidden="true" className="size-4" />
          До календаря
        </Link>
      }
    />
  );
}
