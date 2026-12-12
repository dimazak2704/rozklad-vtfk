import { NavLink } from 'react-router';
import { cn } from '@/lib/cn';
import { curatorPages } from './labels';

/**
 * Розділи «Моєї групи»: огляд, студенти, оцінки, пропуски, доступи студентів. Посилання, а не вкладки: у кожного розділу своя адреса,
 * якою можна поділитися. На вузькому екрані список прокручується вбік усередині себе, сторінка — ні.
 */
export function CuratorTabs({ groupId }: { groupId: string }) {
  const items = [
    { to: curatorPages.overview(groupId), label: 'Огляд', end: true },
    { to: curatorPages.students(groupId), label: 'Студенти', end: false },
    { to: curatorPages.grades(groupId), label: 'Оцінки', end: true },
    { to: curatorPages.attendance(groupId), label: 'Пропуски', end: true },
    { to: curatorPages.access(groupId), label: 'Доступи', end: true },
  ];
  return (
    <nav aria-label="Розділи групи" className="-mx-1 min-w-0 overflow-x-auto [scrollbar-width:none]">
      <ul className="flex min-w-max gap-1 border-b border-separator px-1">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  '-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-ui font-semibold outline-none focus-visible:outline-2 focus-visible:outline-focus',
                  isActive ? 'border-accent text-primary' : 'border-transparent text-secondary hover-fine:text-primary',
                )
              }
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
