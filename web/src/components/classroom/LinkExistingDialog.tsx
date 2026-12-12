import { useState } from 'react';
import { useClassroomCourses, useLinkClassroom, type ClassroomCourseDto, type ClassroomRowDto } from '@/api/classroom';
import { errorMessage } from '@/api/errors';
import { FormAlert } from '@/components/catalog/FormParts';
import { Button, Dialog, DialogContent, EmptyState, ErrorState, notify, RadioGroup, Skeleton } from '@/components/ui';
import { COURSE_STATE_LABEL } from './model';

/** Новий журнал — новий стан вибору: батько дає `key` за id журналу. */
export interface LinkExistingDialogProps {
  /** Журнал, до якого привʼязуємо; `null` — шторку закрито. */
  row: ClassroomRowDto | null;
  onClose: () => void;
}

const linkable = (course: ClassroomCourseDto) => course.linkedGradebookId === null && (course.state === 'ACTIVE' || course.state === 'PROVISIONED');

function courseNote(course: ClassroomCourseDto): string {
  if (course.linkedGradebookId) return 'Уже привʼязаний до іншого журналу';
  if (!linkable(course)) return `${COURSE_STATE_LABEL[course.state]}: привʼязати можна лише активний клас`;
  return [course.section, course.enrollmentCode ? `код ${course.enrollmentCode}` : null].filter(Boolean).join(' · ') || COURSE_STATE_LABEL[course.state];
}

/**
 * «Привʼязати наявний клас»: коли клас для журналу вже є в Google (створений вручну торік чи колегою, де я викладач),
 * замість нового — вибір з моїх класів. Привʼязані до інших журналів і неактивні класи видно, але вибрати не можна —
 * з поясненням чому.
 */
export function LinkExistingDialog({ row, onClose }: LinkExistingDialogProps) {
  const open = row !== null;
  const courses = useClassroomCourses({ enabled: open });
  const link = useLinkClassroom();
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!row || !selected) return;
    setError(null);
    try {
      await link.mutateAsync({
        gradebookId: row.gradebookId,
        courseId: selected,
      });
      notify.success('Клас привʼязано');
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      void courses.refetch();
    }
  };

  const list = courses.data?.courses ?? [];
  return (
    <Dialog open={open} onOpenChange={(next) => (!next && !link.isPending ? onClose() : undefined)}>
      <DialogContent
        title="Привʼязати наявний клас"
        description={row ? `${row.discipline.name}, ${row.group.code}. Клас у Google Classroom не зміниться.` : undefined}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={onClose} disabled={link.isPending}>
              Скасувати
            </Button>
            <Button variant="primary" onClick={() => void submit()} disabled={!selected} loading={link.isPending} loadingLabel="Привʼязуємо">
              Привʼязати
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <FormAlert message={error} />
          {courses.isPending ? (
            <div className="flex flex-col gap-3" aria-busy="true" aria-label="Завантажуємо ваші класи">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : courses.isError ? (
            <ErrorState error={courses.error} title="Ваші класи не завантажено" onRetry={() => void courses.refetch()} retrying={courses.isFetching} />
          ) : list.length === 0 ? (
            <EmptyState
              size="sm"
              align="start"
              title="У вашому Google Classroom ще немає класів."
              description="Створіть клас для журналу кнопкою «Створити відсутні»."
            />
          ) : (
            <RadioGroup
              aria-label="Ваші класи в Google Classroom"
              value={selected}
              onValueChange={setSelected}
              options={list.map((course) => ({
                value: course.courseId,
                label: course.name,
                description: courseNote(course),
                disabled: !linkable(course),
              }))}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
