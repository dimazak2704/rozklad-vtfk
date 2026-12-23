import { Dumbbell, FlaskConical, Monitor } from 'lucide-react';
import { Link } from 'react-router';
import type { FreeRoomDto, IsoDate } from '@/api/types';
import { paths } from '@/app/routes';
import { cn } from '@/lib/cn';
import { groupByBuilding, NO_BUILDING, placesLabel, roomDetails, roomTitle } from './free-rooms';

/** Іконка — лише для незвичайних приміщень: у звичайної аудиторії її однакова «двері» нічого не кажуть. */
const ICONS = {
  COMPUTER_LAB: Monitor, LAB: FlaskConical, GYM: Dumbbell, SPORTS_GROUND: Dumbbell,
} as const satisfies Partial<Record<FreeRoomDto['type'], unknown>>;

/**
 * Плитка аудиторії: номер великим, під ним — тип і місткість, якщо відомі. Уся плитка — посилання на день
 * аудиторії; стрілок «назовні» немає: це перехід усередині сайту.
 */
function FreeRoomTile({ room, date }: { room: FreeRoomDto; date: IsoDate }) {
  const numbered = /^\d/.test(room.name);
  const title = roomTitle(room);
  const typeInTitle = !numbered && room.type !== 'CLASSROOM' && room.type !== 'OTHER';
  const details = roomDetails(room, !typeInTitle);
  const places = placesLabel(room);
  const Icon = room.type in ICONS ? ICONS[room.type as keyof typeof ICONS] : null;
  return (
    // текстова назва («Спортмайданчик (с.п.)») не влазить у плитку номера — вона на весь рядок
    <li className={cn('min-w-0', !numbered && 'col-span-full sm:col-span-2')}>
      <Link
        to={{ pathname: paths.room(room.id), search: `?date=${date}&view=day` }}
        aria-label={[title, details, places].filter(Boolean).join(', ')}
        className={cn(
          'group/room flex h-full min-h-12 flex-col justify-center gap-0.5 rounded-control border border-separator bg-surface px-3 py-2',
          'transition-[background-color,border-color,color] duration-150 hover-fine:border-accent hover-fine:bg-today-wash active:bg-active',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none',
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {Icon ? <Icon className="size-4.5 shrink-0 text-secondary group-hover/room:text-accent" strokeWidth={1.75} aria-hidden="true" /> : null}
          <span
            className={cn(
              'min-w-0 font-semibold text-primary group-hover/room:text-accent',
              numbered ? 'font-display text-title figures' : 'text-ui wrap-anywhere',
            )}
          >
            {numbered ? room.name : title}
          </span>
        </span>
        {details || places ? (
          <span className="flex flex-wrap gap-x-2 text-caption text-secondary">
            {details}
            {places ? <span className="font-semibold text-add">{places}</span> : null}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

export function FreeRoomsList({ rooms, date }: { rooms: readonly FreeRoomDto[]; date: IsoDate }) {
  const buildings = groupByBuilding(rooms);
  return (
    <div className="flex flex-col gap-6">
      {buildings.map((group) => {
        const showBuilding = buildings.length > 1 || group.label !== NO_BUILDING;
        return (
          <section key={group.label} aria-label={showBuilding ? group.label : 'Аудиторії'} className="flex min-w-0 flex-col gap-2.5">
            {showBuilding ? (
              <h3 className="text-ui font-semibold text-secondary">
                {group.label}
                {buildings.length > 1 ? <span className="font-normal text-muted"> · {group.rooms.length}</span> : null}
              </h3>
            ) : null}
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
              {group.rooms.map((room) => <FreeRoomTile key={room.id} room={room} date={date} />)}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
