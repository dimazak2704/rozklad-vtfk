import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useGrantGroupAccounts, useGroupAccountsPlan, type GroupAccountsDto, type StudentAccountRowDto } from '@/api/contingent';
import { isApiError } from '@/api/errors';
import type { Uuid } from '@/api/types';
import { Button, Dialog, DialogContent, ErrorState, notify, SkeletonText } from '@/components/ui';
import { countLabel } from '@/lib/labels';
import { actionCaption, grantCount, groupPlanRows, PLAN_SECTIONS, planSummary, rowName, sectionTitle, type PlanSection } from './account-labels';
import { STUDENT_FORMS } from './labels';

interface GroupAccessDialogProps {
  groupId: Uuid;
  groupCode: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Відкрити картку студента (виправити e-mail): шторка закривається першою. */
  onOpenStudent: (studentId: Uuid) => void;
}

/**
 * «Надати доступ групі»: спершу план без змін (dryRun) — хто отримає доступ, у кого дані треба виправити, хто вже
 * має; потім одна кнопка робить саме це. Ті, кому потрібна дія людини, — першими, з переходом у картку студента.
 * Нижче 768 px — шторка знизу.
 */
export function GroupAccessDialog({ groupId, groupCode, open, onOpenChange, onOpenStudent }: GroupAccessDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <GroupAccessContent groupId={groupId} groupCode={groupCode} onClose={() => onOpenChange(false)} onOpenStudent={onOpenStudent} /> : null}
    </Dialog>
  );
}

function GroupAccessContent({ groupId, groupCode, onClose, onOpenStudent }: Omit<GroupAccessDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const grant = useGrantGroupAccounts(groupId);
  const [result, setResult] = useState<GroupAccountsDto | null>(null);
  // після запуску план більше не потрібен: показуємо, що сталося
  const plan = useGroupAccountsPlan(groupId, result === null);
  const shown = result ?? plan.data;
  const toGrant = plan.data ? grantCount(plan.data) : 0;
  const conflict = isApiError(grant.error) && grant.error.status === 409;

  const apply = async () => {
    try {
      const done = await grant.mutateAsync();
      setResult(done);
      const granted = grantCount(done);
      notify.success(granted > 0 ? `${groupCode}: доступ отримали ${countLabel(granted, STUDENT_FORMS)}` : `${groupCode}: нових доступів не додано`);
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        // хтось інший щойно змінив доступ: перепитуємо план, нічого не збережено
        void plan.refetch();
        return;
      }
      notify.error(error, 'Не вдалося надати доступ');
    }
  };

  const footer = result ? (
    <Button variant="primary" onClick={onClose}>
      Готово
    </Button>
  ) : (
    <>
      <Button variant="secondary" onClick={onClose}>
        Скасувати
      </Button>
      <Button variant="primary" onClick={() => void apply()} loading={grant.isPending} disabled={!plan.data || toGrant === 0 || plan.isFetching}>
        {toGrant > 0 ? `Надати доступ: ${toGrant}` : 'Надати доступ'}
      </Button>
    </>
  );

  return (
    <DialogContent title={`Доступ до кабінету: ${groupCode}`} description={shown ? planSummary(shown) : undefined} footer={footer} size="md">
      <div aria-live="polite" aria-busy={plan.isFetching && !shown} className="flex flex-col gap-5">
        {conflict ? (
          <p role="alert" className="text-ui text-change">
            Поки ви дивилися план, доступ когось із групи змінили. Нічого не збережено; ось оновлений план.
          </p>
        ) : null}
        {shown ? (
          <PlanSections plan={shown} onOpenStudent={onOpenStudent} />
        ) : plan.isError ? (
          <ErrorState
            error={plan.error}
            title={isApiError(plan.error) && plan.error.status === 503 ? 'Сервіс входу зараз недоступний' : 'План не завантажено'}
            onRetry={() => void plan.refetch()}
            retrying={plan.isFetching}
          />
        ) : (
          <SkeletonText lines={6} />
        )}
        {!result ? (
          <p className="text-caption text-muted">Студенти входять через Google з e-mail, вказаним у їхній картці. Повторний запуск нічого не дублює.</p>
        ) : null}
      </div>
    </DialogContent>
  );
}

function PlanSections({ plan, onOpenStudent }: { plan: GroupAccountsDto; onOpenStudent: (id: Uuid) => void }) {
  const sections = groupPlanRows(plan.students);
  return (
    <>
      {PLAN_SECTIONS.map((section) => {
        const rows = sections.get(section) ?? [];
        if (rows.length === 0) return null;
        const title = `${sectionTitle(section, plan.dryRun)} · ${rows.length}`;
        // ті, хто вже мав доступ, — найменш цікаві: згорнуто
        return section === 'keep' ? (
          <details key={section} className="group flex flex-col gap-2">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-control text-ui font-semibold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none" />
              {title}
            </summary>
            <PlanRows rows={rows} section={section} dryRun={plan.dryRun} onOpenStudent={onOpenStudent} />
          </details>
        ) : (
          <section key={section} aria-label={sectionTitle(section, plan.dryRun)} className="flex flex-col gap-2">
            <h3 className={section === 'attention' ? 'text-ui font-semibold text-change' : 'text-ui font-semibold text-primary'}>{title}</h3>
            <PlanRows rows={rows} section={section} dryRun={plan.dryRun} onOpenStudent={onOpenStudent} />
          </section>
        );
      })}
    </>
  );
}

function PlanRows({ rows, section, dryRun, onOpenStudent }: { rows: readonly StudentAccountRowDto[]; section: PlanSection; dryRun: boolean; onOpenStudent: (id: Uuid) => void }) {
  const fixable = section === 'attention' || section === 'disabled';
  return (
    <ul className="flex flex-col divide-y divide-separator border-y border-separator">
      {rows.map((row) => (
        <li key={row.studentId} className="flex min-h-12 items-center gap-3 py-2">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-ui font-[650] break-words text-primary">{rowName(row)}</span>
            {actionCaption(row, dryRun) ? <span className="text-caption break-words text-secondary">{actionCaption(row, dryRun)}</span> : null}
          </span>
          {fixable ? (
            <Button size="sm" variant="ghost" className="shrink-0" aria-label={`Картка: ${rowName(row)}`} onClick={() => onOpenStudent(row.studentId)}>
              Картка
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
