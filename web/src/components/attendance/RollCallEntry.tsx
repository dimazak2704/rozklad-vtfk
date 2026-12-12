import { UserCheck } from 'lucide-react';
import { Link } from 'react-router';
import { useJournalToday, type TodayPairDto } from '@/api/attendance';
import { pairToMark } from './roll-call-model';
import { buttonClass } from '@/components/ui';

function sentence(pair: TodayPairDto): string {
  const target = pair.targets[0];
  const what = [target?.discipline.shortName, [...new Set(pair.targets.map((t) => t.group.code))].join(', ')].filter(Boolean).join(', ');
  if (pair.state === 'CURRENT') return `Зараз ${pair.pair} пара — ${what}${pair.attendanceTaken ? '' : ', присутність ще не відмічено'}.`;
  if (pair.state === 'NEXT') return `Далі ${pair.pair} пара${pair.startsAt ? ` о ${pair.startsAt}` : ''} — ${what}.`;
  return `${pair.pair} пара — ${what}: присутність не відмічено.`;
}

/**
 * Вхід до переклички в «Мій розклад»: одне речення про пару і кнопка «Відмітити присутність». Без пар із журналом
 * сьогодні (чи поки сервер не відповів) нічого не показує: кабінет працює і без цього блоку.
 */
export function RollCallEntry() {
  const today = useJournalToday();
  const pair = today.data ? pairToMark(today.data.pairs) : null;
  if (!pair) return null;
  const columnId = pair.targets[0]?.columnId;
  // поточну й наступну пару сторінка знаходить сама; минулу — лише за стовпцем
  const to = pair.state !== 'PAST' || !columnId ? '/me/journal/now' : `/me/journal/now?columnId=${encodeURIComponent(columnId)}`;
  return (
    <section aria-labelledby="rc-entry" className="flex flex-wrap items-center gap-x-6 gap-y-3 border-y border-separator py-4">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
        <h2 id="rc-entry" className="text-heading font-bold text-primary">
          Перекличка
        </h2>
        <p className="text-ui text-pretty text-secondary">{sentence(pair)}</p>
      </div>
      <Link to={to} className={buttonClass({ variant: 'primary', className: 'max-sm:w-full' })}>
        <UserCheck aria-hidden="true" className="size-4" />
        Відмітити присутність
      </Link>
    </section>
  );
}
