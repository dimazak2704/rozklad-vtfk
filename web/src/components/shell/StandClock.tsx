import { Clock3 } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { usePublicMeta } from '@/api/meta';
import { useNow } from '@/hooks/useNow';
import { useClockState } from '@/lib/clock';
import { cn } from '@/lib/cn';
import { formatDayMonth, isoWeekday, minutesToTime } from '@/lib/date';
import { weekdayShort } from '@/lib/labels';
import { Badge } from '../ui/Badge';

/**
 * Тримає годинник застосунку звіреним із сервером: meta запитується на кожній сторінці (кеш спільний,
 * тож там, де її й так читають, зайвого запиту немає) і раз на 5 хвилин оновлюється.
 */
export function StandClockSync() {
  usePublicMeta();
  return null;
}

/**
 * Коли час стенда стрибнув (увімкнули чи вимкнули переведений час), сторінка будується з нуля: інакше
 * частина екрана рахувала б «сьогодні» за старим годинником. Без стрибків нічого не перемальовує.
 */
export function ClockEpoch({ children }: { children: ReactNode }) {
  const { epoch } = useClockState();
  return <Fragment key={epoch}>{children}</Fragment>;
}

/**
 * Тиха позначка в шапці, лише на тестовому стенді з переведеним часом: щоб ніхто не плутав «пʼятницю 10:00»
 * на екрані зі справжнім часом. У звичайному режимі її немає. Вужче за 640 px — лише час («10:12»), повний
 * текст — для екранного читача.
 *
 * `expand` — коли показувати повний текст: `2xl` — від 1536 px вікна (панель диспетчера: на 1280 px повний
 * текст разом із робочою датою й парністю не вміщався, і дата лягала на парність); `tools` — лише коли праву групу шапки (`@container/tools`) не тіснить нічого: у кабінеті з пʼятьма
 * розділами повний текст забирав місце в поля пошуку, і від підказки лишалася одна літера. Коли ж групі
 * тісно навіть для «пн 10:05 · тест» (кабінет на 1024 px: позначка лягала на «Розклад коледжу»), лишається час.
 */
export function StandTimeBadge({ className, expand = '2xl' }: { className?: string; expand?: '2xl' | 'tools' }) {
  const { standTime } = useClockState();
  const { clock } = useNow();
  if (!standTime) return null;
  const weekday = weekdayShort(isoWeekday(clock.date)).toLocaleLowerCase('uk');
  const time = minutesToTime(clock.minutes);
  const full = `Час стенда: ${weekday}, ${formatDayMonth(clock.date)}, ${time} (тест)`;
  return (
    <Badge
      tone="neutral"
      data-stand-time=""
      icon={<Clock3 aria-hidden="true" className="hidden size-3.5 shrink-0 sm:block" />}
      title="Тестовий стенд: годинник переведено, сайт і сервер живуть у цьому дні й часі"
      className={cn('shrink-0', className)}
    >
      <span className="sr-only">{full}</span>
      {/* телефон: лише час, без значка — поруч «Увійти» чи аватар, і шапка не має виходити за екран; у шапці
          сайту — і тоді, коли правій групі менше 17 rem (позначка, пошук і «Увійти» чи аватар); у панелі диспетчера
          вужче за 1024 px — теж лише час: поруч меню, робоча дата з «Сьогодні», журнал і пошук */}
      <span
        aria-hidden="true"
        data-stand-label="time"
        className={cn('figures sm:hidden', expand === 'tools' ? '@max-[17rem]/tools:inline' : 'sm:inline lg:hidden')}
      >
        {time}
      </span>
      <span
        aria-hidden="true"
        data-stand-label="compact"
        className={cn('figures hidden sm:inline', expand === '2xl' ? 'sm:hidden lg:inline 2xl:hidden' : '@max-[17rem]/tools:hidden @[42rem]/tools:hidden')}
      >
        {weekday} {time} · тест
      </span>
      <span
        aria-hidden="true"
        data-stand-label="full"
        className={cn('figures hidden', expand === '2xl' ? '2xl:inline' : '@[42rem]/tools:inline')}
      >
        {full}
      </span>
    </Badge>
  );
}
