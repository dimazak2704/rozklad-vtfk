import { ArrowLeftRight, Pencil, Plus, Trash } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useDeleteStudent, useSetFunding, useDeleteFunding, useStudent } from '@/api/contingent';
import { qk } from '@/api/queryKeys';
import type { FundingDto, StudentDetailDto, StudentStatus, SubgroupAssignmentDto, Uuid } from '@/api/types';
import { DeleteDialog } from '@/components/catalog/DeleteDialog';
import { EmptyValue } from '@/components/catalog/FormParts';
import { Button, Drawer, DrawerContent, ErrorState, IconButton, MoreMenu, notify, SkeletonText, StatusText, type StatusKind } from '@/components/ui';
import { formatNumericDate } from '@/lib/date';
import { track } from '@/lib/undo/actions';
import { FundingDialog } from './FundingDialog';
import { FUNDING_LABEL, actionsFor, membershipEnd, membershipStart, newestFirst, STATUS_LABEL } from './labels';
import { MembershipDialog } from './MembershipDialog';
import { StudentFormDialog } from './StudentForm';

const STATUS_KIND: Record<StudentStatus, StatusKind> = {
  STUDYING: 'done',
  ACADEMIC_LEAVE: 'pending',
  EXPELLED: 'rejected',
  GRADUATED: 'done',
  NOT_ENROLLED: 'draft',
};

/** «✓ Навчається» — стан словом і формою, не лише кольором. */
export function StudentStatusText({ status }: { status: StudentStatus }) {
  return <StatusText kind={STATUS_KIND[status]}>{STATUS_LABEL[status]}</StatusText>;
}

interface StudentCardProps {
  studentId: Uuid | null;
  onClose: () => void;
}

/**
 * Картка студента у шторці праворуч: дані, історія навчання з діями, фінансування з датами й підгрупи.
 * Відкривається з будь-якого рядка списку; адреса тримає `?student=`, тож картку можна надіслати колезі.
 */
export function StudentCard({ studentId, onClose }: StudentCardProps) {
  const detail = useStudent(studentId);
  const data = detail.data;
  return (
    <Drawer direction="right" open={studentId !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DrawerContent side="right" title={data?.student.fullName ?? 'Студент'} className="sm:max-w-md">
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-4">
          {detail.isPending ? (
            <SkeletonText lines={6} />
          ) : detail.isError ? (
            <ErrorState error={detail.error} title="Картку не завантажено" onRetry={() => void detail.refetch()} retrying={detail.isFetching} />
          ) : data ? (
            <StudentCardBody detail={data} onDeleted={onClose} />
          ) : null}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-caption text-muted">{term}</dt>
      <dd className="min-w-0 text-ui break-words text-primary">{children}</dd>
    </div>
  );
}

function CardSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 border-t border-separator pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-heading font-bold text-primary">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function StudentCardBody({ detail, onDeleted }: { detail: StudentDetailDto; onDeleted: () => void }) {
  const { student } = detail;
  const [dialog, setDialog] = useState<'edit' | 'membership' | 'funding' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const remove = useDeleteStudent();
  const setFunding = useSetFunding(student.id);
  const deleteFunding = useDeleteFunding(student.id);
  const actions = actionsFor(student.status);
  const memberships = newestFirst(detail.memberships);
  const funding = newestFirst(detail.funding);

  const dropFunding = async (record: FundingDto) => {
    await deleteFunding.mutateAsync(record.id);
    track({
      label: `${student.shortName}: прибрано запис «${FUNDING_LABEL[record.funding]} з ${formatNumericDate(record.validFrom)}»`,
      invalidate: [qk.contingent.all],
      undo: () => setFunding.mutateAsync({ funding: record.funding, validFrom: record.validFrom }),
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-col gap-0.5">
          <StudentStatusText status={student.status} />
          <span className="text-caption text-secondary">
            {student.group ? `Група ${student.group.code}` : 'Зараз не в групі'}
            {student.funding ? ` · ${FUNDING_LABEL[student.funding].toLocaleLowerCase('uk')}` : ''}
          </span>
        </span>
        <span className="flex items-center gap-1">
          <Button size="sm" variant="secondary" iconStart={<Pencil aria-hidden="true" className="size-4" />} onClick={() => setDialog('edit')}>
            Редагувати
          </Button>
          <MoreMenu
            label={`Ще: ${student.shortName}`}
            items={[{ label: 'Видалити студента', icon: <Trash aria-hidden="true" />, tone: 'danger', onSelect: () => setDeleting(true) }]}
          />
        </span>
      </div>

      <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1.5">
        <Fact term="№ залікової">{student.recordBookNo ?? <EmptyValue />}</Fact>
        <Fact term="E-mail">{student.email ?? <EmptyValue />}</Fact>
        {student.note ? <Fact term="Примітка">{student.note}</Fact> : null}
        {student.needsReview ? <Fact term="Позначка">Дані треба перевірити</Fact> : null}
      </dl>

      <CardSection
        title="Навчання"
        action={
          actions.length > 0 ? (
            <Button size="sm" variant="ghost" iconStart={<ArrowLeftRight aria-hidden="true" className="size-4" />} onClick={() => setDialog('membership')}>
              Змінити
            </Button>
          ) : null
        }
      >
        {memberships.length === 0 ? (
          <p className="text-ui text-secondary">Ще не зараховано в жодну групу. «Змінити» → зарахувати.</p>
        ) : (
          <ol className="flex flex-col gap-2" aria-label="Історія навчання">
            {memberships.map((m) => (
              <li key={m.id} className="flex flex-col gap-0.5 border-s-2 border-separator ps-3">
                <span className="text-ui font-semibold text-primary">
                  {m.group.code}
                  {m.validTo ? null : <span className="font-normal text-secondary"> · зараз</span>}
                </span>
                <span className="text-caption text-secondary">{membershipStart(m)}</span>
                {membershipEnd(m) ? <span className="text-caption text-secondary">{membershipEnd(m)}</span> : null}
              </li>
            ))}
          </ol>
        )}
      </CardSection>

      <CardSection
        title="Фінансування"
        action={
          <Button size="sm" variant="ghost" iconStart={<Plus aria-hidden="true" className="size-4" />} onClick={() => setDialog('funding')}>
            Додати запис
          </Button>
        }
      >
        {funding.length === 0 ? (
          <p className="text-ui text-secondary">Не вказано. Рейтинг потребуватиме цих даних.</p>
        ) : (
          <ul className="flex flex-col gap-1" aria-label="Історія фінансування">
            {funding.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2">
                <span className="text-ui text-primary">
                  {FUNDING_LABEL[f.funding]} <span className="text-secondary">з {formatNumericDate(f.validFrom)}</span>
                </span>
                <IconButton
                  size="sm"
                  variant="ghost"
                  label={`Прибрати запис «${FUNDING_LABEL[f.funding]} з ${formatNumericDate(f.validFrom)}»`}
                  icon={<Trash aria-hidden="true" />}
                  disabled={deleteFunding.isPending}
                  onClick={() => void dropFunding(f).catch((error: unknown) => notify.error(error, 'Не вдалося прибрати запис'))}
                />
              </li>
            ))}
          </ul>
        )}
      </CardSection>

      <CardSection title="Підгрупи">
        <SubgroupHistory rows={detail.subgroups} />
      </CardSection>

      {dialog === 'edit' ? (
        <StudentFormDialog key={student.version} student={student} open onOpenChange={(open) => (open ? undefined : setDialog(null))} />
      ) : null}
      {dialog === 'membership' ? <MembershipDialog student={student} open onOpenChange={(open) => (open ? undefined : setDialog(null))} /> : null}
      {dialog === 'funding' ? (
        <FundingDialog student={student} history={detail.funding} open onOpenChange={(open) => (open ? undefined : setDialog(null))} />
      ) : null}
      <DeleteDialog
        target={deleting ? { id: student.id, name: student.fullName } : null}
        onClose={() => setDeleting(false)}
        title="Видалити студента?"
        description="Разом зі студентом зникнуть історія навчання, фінансування й підгрупи. Якщо студент пішов, краще оформіть відрахування — історія лишиться."
        onDelete={async (id) => {
          await remove.mutateAsync(id);
          onDeleted();
        }}
        successMessage={(name) => `Видалено студента ${name}`}
      />
    </>
  );
}

function SubgroupHistory({ rows }: { rows: readonly SubgroupAssignmentDto[] }) {
  if (rows.length === 0) return <p className="text-ui text-secondary">Не розподілено: на поділених парах студент поки ні в якій підгрупі.</p>;
  return (
    <ul className="flex flex-col gap-1" aria-label="Історія підгруп">
      {newestFirst(rows).map((row) => (
        <li key={row.id} className="text-ui text-primary">
          {row.subgroupNumber} підгрупа
          <span className="text-secondary">
            {' '}
            · {row.discipline ? row.discipline.shortName : 'усі поділені дисципліни'} · з {formatNumericDate(row.validFrom)}
            {row.validTo ? ` по ${formatNumericDate(row.validTo)}` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}
