import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import type { FreeRoomDto } from '@/api/types';
import { paths } from '@/app/routes';
import { groupByBuilding, placesLabel, roomDetails, roomTitle } from './free-rooms';

function FreeRoomRow({ room }: { room: FreeRoomDto }) {
  const details = roomDetails(room);
  const places = placesLabel(room);
  return (
    <li>
      <Link
        to={paths.room(room.id)}
        className="group/room flex min-h-14 items-center gap-3 rounded-control px-3 py-2.5 outline-none transition-colors duration-100 hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-ui font-semibold text-primary">{roomTitle(room)}</span>
          {details || places ? (
            <span className="text-caption text-secondary">
              {details}
              {details && places ? ' · ' : null}
              {places ? <span className="font-semibold text-add">{places}</span> : null}
            </span>
          ) : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
      </Link>
    </li>
  );
}

/** Вільні аудиторії, згруповані за корпусами; кожна веде на свій розклад. */
export function FreeRoomsList({ rooms }: { rooms: readonly FreeRoomDto[] }) {
  return (
    <div className="flex flex-col gap-6">
      {groupByBuilding(rooms).map((group) => (
        <section key={group.label} aria-label={group.label} className="flex min-w-0 flex-col gap-2">
          <h2 className="text-heading font-bold text-primary">
            {group.label} <span className="font-normal text-muted">· {group.rooms.length}</span>
          </h2>
          <ul className="grid gap-x-3 gap-y-1 rounded-panel border border-default bg-surface p-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {group.rooms.map((room) => (
              <FreeRoomRow key={room.id} room={room} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
