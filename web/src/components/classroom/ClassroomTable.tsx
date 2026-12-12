import { ExternalLink, Link2, NotebookTabs, Unlink } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { ReactNode } from 'react';
import type { ClassroomRowDto } from '@/api/classroom';
import { MoreMenu, RowActions, StatusText, Tooltip, type MoreMenuItem } from '@/components/ui';
import { lineAttr } from '@/lib/discipline-color';
import { ClassCode } from './ClassCode';
import { COURSE_STATE_HINT, COURSE_STATE_KIND, COURSE_STATE_LABEL, curatorLine, NO_CLASS_LABEL, teachersLine } from './model';

export interface ClassroomTableProps {
  rows: readonly ClassroomRowDto[];
  /** Підпис таблиці для читача екрана. */
  caption: string;
  /** Показувати стовпець групи (у вигляді однієї групи він зайвий). */
  showGroup: boolean;
  /** Куди веде «Відкрити журнал». */
  journalHref: (row: ClassroomRowDto) => string;
  onLink?: (row: ClassroomRowDto) => void;
  onUnlink?: (row: ClassroomRowDto) => void;
}

interface RowAction {
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  to?: string;
  tone?: 'default' | 'danger';
  separatorBefore?: boolean;
}

function actionsOf(row: ClassroomRowDto, { journalHref, onLink, onUnlink }: Pick<ClassroomTableProps, 'journalHref' | 'onLink' | 'onUnlink'>): RowAction[] {
  const actions: RowAction[] = [
    {
      label: 'Відкрити журнал',
      icon: <NotebookTabs aria-hidden="true" />,
      to: journalHref(row),
    },
  ];
  if (row.canManage && !row.link && onLink) {
    actions.push({
      label: 'Привʼязати наявний клас',
      icon: <Link2 aria-hidden="true" />,
      onSelect: () => onLink(row),
    });
  }
  if (row.canManage && row.link && onUnlink) {
    actions.push({
      label: 'Відвʼязати клас',
      icon: <Unlink aria-hidden="true" />,
      onSelect: () => onUnlink(row),
      tone: 'danger',
      separatorBefore: true,
    });
  }
  return actions;
}

const rowLabel = (row: ClassroomRowDto) => `${row.discipline.name}, ${row.group.code}`;

/** Назва класу посиланням у Google Classroom (нова вкладка) і рядок про куратора. */
function CourseCell({ row }: { row: ClassroomRowDto }) {
  const link = row.link;
  if (!link) {
    return <span className="text-ui text-muted">{NO_CLASS_LABEL}</span>;
  }
  const curator = curatorLine(link.curatorState);
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      {link.alternateLink ? (
        <a
          href={link.alternateLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-w-0 items-baseline gap-1.5 text-ui font-medium text-primary underline decoration-[var(--border-color-control)] underline-offset-[3px] hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <span className="min-w-0 text-pretty break-words">{link.courseName}</span>
          <ExternalLink aria-hidden="true" className="size-3.5 shrink-0 translate-y-px text-muted" />
          <span className="sr-only">(нова вкладка)</span>
        </a>
      ) : (
        <span className="text-ui font-medium text-pretty break-words text-primary">{link.courseName}</span>
      )}
      {curator ? <span className="text-caption text-secondary">{curator}</span> : null}
    </span>
  );
}

function StateCell({ row }: { row: ClassroomRowDto }) {
  if (!row.link) return <span className="text-ui text-muted">—</span>;
  const state = row.link.state;
  return (
    <Tooltip content={COURSE_STATE_HINT[state]}>
      <span tabIndex={0} className="rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        <StatusText kind={COURSE_STATE_KIND[state]}>{COURSE_STATE_LABEL[state]}</StatusText>
      </span>
    </Tooltip>
  );
}

function CodeCell({ row, size }: { row: ClassroomRowDto; size?: 'md' | 'lg' }) {
  const code = row.link?.enrollmentCode;
  if (code) return <ClassCode code={code} subject={rowLabel(row)} size={size} />;
  if (row.link) return <span className="text-caption text-muted">Код зʼявиться, коли клас стане активним</span>;
  return <span className="text-ui text-muted">—</span>;
}

/**
 * Журнали та їхні класи: ≥ 768 — таблиця «Група · Дисципліна · Викладач · Клас · Код · Стан» з діями рядка в `⋯`,
 * < 768 — картки: дисципліна заголовком, код великим «квитком», бо його читають групі вголос.
 */
export function ClassroomTable({ rows, caption, showGroup, journalHref, onLink, onUnlink }: ClassroomTableProps) {
  const navigate = useNavigate();
  const handlers = { journalHref, onLink, onUnlink };
  return (
    <>
      <div className="hidden md:block">
        <table className="w-full border-collapse text-ui">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-default text-caption font-[650] text-secondary">
              {showGroup ? (
                <th scope="col" className="py-2 pe-4 text-start font-[inherit]">
                  Група
                </th>
              ) : null}
              <th scope="col" className="py-2 pe-4 text-start font-[inherit]">
                Дисципліна
              </th>
              <th scope="col" className="py-2 pe-4 text-start font-[inherit]">
                Викладач
              </th>
              <th scope="col" className="w-[30%] py-2 pe-4 text-start font-[inherit]">
                Клас
              </th>
              <th scope="col" className="py-2 pe-4 text-start font-[inherit]">
                Код
              </th>
              <th scope="col" className="py-2 pe-2 text-start font-[inherit]">
                Стан
              </th>
              <th scope="col" className="w-10 py-2">
                <span className="sr-only">Дії</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.gradebookId} className="group border-b border-separator align-middle" data-testid="classroom-row">
                {showGroup ? <td className="py-3 pe-4 font-semibold text-primary figures">{row.group.code}</td> : null}
                <th scope="row" className="py-3 pe-4 text-start font-normal">
                  <span className="flex items-baseline gap-2">
                    <span aria-hidden="true" className="size-2 shrink-0 translate-y-[-1px] rounded-full bg-[var(--line-dot)]" {...lineAttr(row.discipline)} />
                    <span className="text-pretty text-primary">{row.discipline.name}</span>
                  </span>
                </th>
                <td className="py-3 pe-4 text-secondary">{teachersLine(row)}</td>
                <td className="py-3 pe-4">
                  <CourseCell row={row} />
                </td>
                <td className="py-3 pe-4">
                  <CodeCell row={row} />
                </td>
                <td className="py-3 pe-2">
                  <StateCell row={row} />
                </td>
                <td className="py-3 text-end">
                  <RowActions
                    rowLabel={rowLabel(row)}
                    actions={actionsOf(row, handlers).map((action) => ({
                      label: action.label,
                      icon: action.icon,
                      tone: action.tone,
                      separatorBefore: action.separatorBefore,
                      onSelect: action.onSelect ?? (() => void navigate(action.to ?? '/')),
                    }))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col md:hidden" aria-label={caption}>
        {rows.map((row) => {
          const items: MoreMenuItem[] = actionsOf(row, handlers).map((action) => ({
            label: action.label,
            icon: action.icon,
            tone: action.tone,
            separatorBefore: action.separatorBefore,
            ...(action.to ? { to: action.to } : { onSelect: action.onSelect }),
          }));
          return (
            <li key={row.gradebookId} className="flex flex-col gap-3 border-b border-separator py-4" data-testid="classroom-card">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-baseline gap-2">
                    <span aria-hidden="true" className="size-2 shrink-0 translate-y-[-1px] rounded-full bg-[var(--line-dot)]" {...lineAttr(row.discipline)} />
                    <span className="text-cell text-pretty text-primary">{row.discipline.name}</span>
                  </span>
                  <span className="text-caption text-secondary">
                    {showGroup ? <span className="figures font-semibold text-primary">{`${row.group.code} · `}</span> : null}
                    {teachersLine(row)}
                  </span>
                </div>
                <MoreMenu items={items} label={`Дії: ${rowLabel(row)}`} sheetTitle={row.discipline.name} />
              </div>
              <CourseCell row={row} />
              {row.link ? (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <CodeCell row={row} size="lg" />
                  <StateCell row={row} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
