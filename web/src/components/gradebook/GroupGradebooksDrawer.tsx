import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { useGradebookLinkPrefetch, useGroupGradebooks } from '@/api/gradebook';
import type { GradebookSummaryDto, Uuid } from '@/api/types';
import { Badge, Drawer, DrawerContent, EmptyState, ErrorState, LoadingRegion, Skeleton } from '@/components/ui';
import { formatTeacherName } from '@/lib/teacher-name';
import { isReadOnlyRole, roleLabel, roleTone } from './grid-model';

export interface GroupGradebooksDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: GradebookSummaryDto['group'];
  semesterId: Uuid;
  /** Журнал, з якого відкрили список (позначається «Ви тут»). */
  currentId: Uuid;
}

const UK = new Intl.Collator('uk');

/**
 * «Інші журнали групи» (OWNER-FEEDBACK D-F2): викладач групи бачить журнали всіх її дисциплін цього семестру,
 * чужі — лише для перегляду. Писати можна, як і раніше, лише у свої (власник, заміна на своїй парі, адміністратор
 * з причиною): так англійська другої підгрупи не поставить оцінку студентові першої.
 */
export function GroupGradebooksDrawer({ open, onOpenChange, group, semesterId, currentId }: GroupGradebooksDrawerProps) {
  const query = useGroupGradebooks(group.id, semesterId, open);
  const prefetch = useGradebookLinkPrefetch();
  const list = [...(query.data ?? [])].sort((a, b) => UK.compare(a.discipline.name, b.discipline.name));

  return (
    // шторку відкривають з меню «⋯» (чи шторки дій на телефоні), і фокус лишався на кнопці меню за шторкою:
    // autoFocus переносить його всередину, на «Закрити», як у діалогах; одна Esc закриває шторку
    <Drawer direction="right" autoFocus open={open} onOpenChange={onOpenChange}>
      {/* md:after:hidden — фон-продовження vaul (::after на 200 % ширини праворуч, для пружини свайпу) на планшеті й десктопі не потрібен:
          праворуч від шторки край екрана, а шар робив шторку ширшою за себе (перевірка переповнення, lane 1-1b) */}
      <DrawerContent
        side="right"
        title={`Журнали групи ${group.code}`}
        description="Чужі журнали відкриваються лише для перегляду."
        className="md:after:hidden"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4">
          {query.isError ? (
            <ErrorState
              error={query.error}
              title="Журнали групи не завантажено"
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
              size="sm"
            />
          ) : query.isPending ? (
            <LoadingRegion label="Завантажуємо журнали групи…">
              <div className="flex flex-col gap-2">
                {[0, 1, 2, 3].map((index) => (
                  <Skeleton key={index} className="h-16 w-full rounded-control" />
                ))}
              </div>
            </LoadingRegion>
          ) : list.length === 0 ? (
            <EmptyState size="sm" title="Інших журналів групи немає." description="Журнали зʼявляються з навантаження й розкладу групи." />
          ) : (
            <ul aria-label={`Журнали групи ${group.code}`} className="flex flex-col divide-y divide-[var(--border-color-separator)]">
              {list.map((gradebook) => {
                const here = gradebook.id === currentId;
                const teachers = gradebook.teachers.map((teacher) => formatTeacherName(teacher, 'grid')).join(', ');
                return (
                  <li key={gradebook.id}>
                    <Link
                      to={`/me/journal/${gradebook.id}`}
                      {...(here ? {} : prefetch(gradebook.id))}
                      aria-current={here ? 'page' : undefined}
                      onClick={() => onOpenChange(false)}
                      className="flex min-h-14 items-center gap-3 rounded-control px-2 py-2.5 outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="text-ui font-[650] text-primary">{gradebook.discipline.name}</span>
                        <span className="truncate text-caption text-secondary">{teachers || 'Викладача не призначено'}</span>
                      </span>
                      {here ? (
                        <span className="shrink-0 text-caption text-muted">Ви тут</span>
                      ) : (
                        <Badge tone={roleTone(gradebook.role)} size="sm">
                          {isReadOnlyRole(gradebook.role) ? 'Лише перегляд' : roleLabel(gradebook.role)}
                        </Badge>
                      )}
                      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
