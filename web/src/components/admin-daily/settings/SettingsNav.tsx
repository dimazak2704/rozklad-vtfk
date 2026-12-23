import { ArrowLeftRight, CalendarDays, Cpu, FileText, Globe, type LucideIcon } from 'lucide-react';
import { Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { reducedMotion, SETTINGS_SECTIONS, useActiveSection, type SettingsNavSection } from './sections';

const icons: Record<string, LucideIcon> = { changes: ArrowLeftRight, orders: FileText, schedule: CalendarDays, public: Globe, ai: Cpu };

/** Прокручує до розділу й переводить на його заголовок фокус клавіатури (без другого стрибка прокрутки). */
function goTo(id: string) {
  const section = document.getElementById(id);
  if (!section) return;
  section.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  const heading = section.querySelector<HTMLElement>('h2');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

/**
 * Зміст налаштувань: п'ять розділів, у яких без нього треба гортати 2000 px (на телефоні — 3000).
 * На широкому екрані — колонка ліворуч від форми, як профілі в «Календарі»; на планшеті — рядок вкладок над
 * формою; на телефоні — список «Розділ». Усі три липкі й показують розділ, який зараз на екрані.
 */
export function SettingsNav({ sections = SETTINGS_SECTIONS }: { sections?: readonly SettingsNavSection[] }) {
  const [active, select] = useActiveSection(sections.map((section) => section.id));
  const open = (id: string) => {
    select(id);
    goTo(id);
  };

  return (
    <nav
      aria-label="Розділи налаштувань"
      className={cn(
        // липка під шапкою; на вузьких екранах — смуга на всю ширину полотна, щоб текст форми під нею не просвічував
        'sticky top-(--sticky-top) z-10 -mx-(--page-gutter) bg-canvas px-(--page-gutter) lg:-mx-8 lg:px-8',
        'xl:top-[calc(var(--sticky-top)+2rem)] xl:mx-0 xl:bg-transparent xl:px-0',
      )}
    >
      <div className="py-2 sm:hidden">
        <Select<string>
          aria-label="Розділ налаштувань"
          className="w-full"
          value={active ?? sections[0]?.id ?? ''}
          onValueChange={open}
          options={sections.map((section) => ({ value: section.id, label: section.label }))}
        />
      </div>
      <ul className="hidden sm:flex sm:flex-wrap sm:gap-1 sm:py-2 xl:flex-col xl:py-0">
        {sections.map((section) => {
          const current = section.id === active;
          const Icon = icons[section.id];
          return (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                aria-current={current ? 'location' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  open(section.id);
                }}
                className={cn(
                  'inline-flex min-h-10 items-center gap-2.5 rounded-control px-3 text-ui font-semibold whitespace-nowrap xl:flex pointer-coarse:min-h-11',
                  'transition-colors duration-150 ease-out',
                  'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
                  current ? 'bg-selected text-accent' : 'text-secondary hover-fine:bg-hover hover-fine:text-primary active:bg-active',
                )}
              >
                {Icon ? <Icon aria-hidden="true" className="hidden size-4 shrink-0 xl:block" /> : null}
                {section.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
