import { CalendarRange } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link } from 'react-router';
import { useBells, usePublicMeta } from '@/api/meta';
import { useMarkCabinetSeen, useStudentSchedule } from '@/api/student';
import { paths } from '@/app/routes';
import { useCurrentProfile } from '@/auth/useCurrentProfile';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { StudentHomeSummary } from '@/components/home/StudentHomeSummary';
import { DayList, DayListSkeleton } from '@/components/schedule/DayList';
import { EmptyState, PageErrorBanner, PageErrorScope, PageHeader, Skeleton, buttonClass } from '@/components/ui';
import { isWeekend } from '@/lib/date';
import { CalendarCard } from './CalendarCard';
import { changesSentence, toDayDto } from './grades-model';
import { studentContext } from './today';

const TITLE = 'Сьогодні';

/**
 * «Сьогодні» студента: пари своєї групи й підгрупи на сьогодні (у вихідний — на найближчий навчальний день,
 * і сторінка прямо каже, що сьогодні пар немає), з живою лінією «зараз». Дані — з кабінетного розкладу
 * (`/student/me/schedule`, лейн 2-3b): сервер сам лишає пари моєї підгрупи на цю дату й позначає заміни; ті, яких
 * студент ще не бачив, підсвічено. Під заголовком — підсумок одним реченням (3-6b): пари, пропуски проти порогу. Внизу — підписка на розклад у календарі телефону (ICS).
 */
export default function TodayPage() {
  const profile = useCurrentProfile();
  const student = profile.student;
  const meta = usePublicMeta();
  // у навчальний день — сьогодні, інакше найближчий навчальний (null — семестр скінчився)
  const date = meta.data ? (meta.data.studyDay ? meta.data.today : (meta.data.nextStudyDay?.date ?? null)) : null;
  const schedule = useStudentSchedule(student && date ? date : null, student && date ? date : null);
  const bells = useBells(date);
  const seen = useMarkCabinetSeen();
  const markSeen = seen.mutate;
  const loaded = schedule.isSuccess && !schedule.isPlaceholderData;
  useEffect(() => {
    if (loaded) markSeen('schedule');
  }, [loaded, markSeen]);
  const studentDay = schedule.data?.days.find((d) => d.date === date);
  // підсвітка змін, яких студент ще не бачив (до цього відкриття «Сьогодні»)
  const unseen = useMemo(() => new Set(studentDay?.lessons.filter((l) => l.unseen).map((l) => l.id) ?? []), [studentDay]);

  useDocumentTitle(student ? `${student.groupCode} — сьогодні` : null);

  if (profile.profilePending) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <span className="sr-only" role="status">
          Відкриваємо кабінет…
        </span>
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-4 w-32" />
        <DayListSkeleton />
      </div>
    );
  }
  if (profile.profileError) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={TITLE} size="headline" back={false} />
        <PageErrorBanner
          error={profile.profileError}
          title="Не вдалося відкрити кабінет"
          onRetry={profile.refetchProfile}
          retrying={profile.profileFetching}
        />
      </div>
    );
  }
  if (!student) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={TITLE} size="headline" back={false} />
        <EmptyState
          align="start"
          title="Обліковий запис ще не повʼязаний зі студентом."
          description="Кабінет показує пари вашої групи й підгрупи. Попросіть куратора чи диспетчера привʼязати обліковий запис до вас у списку групи."
          action={
            <Link to="/" className={buttonClass({ variant: 'secondary' })}>
              Розклад коледжу
            </Link>
          }
        />
      </div>
    );
  }

  const day = studentDay ? toDayDto(studentDay) : undefined;
  const changes = studentDay ? changesSentence(studentDay) : null;
  const subgroup = student.subgroups.length === 1 ? student.subgroups[0] : undefined;
  const weekLink = `${paths.group(student.groupCode)}${subgroup ? `?sub=${subgroup}` : ''}`;
  // не навчальний день: показуємо найближчий, але без підміни «сьогодні»
  const dayOff = meta.data && !meta.data.studyDay && date ? (isWeekend(meta.data.today) ? 'Сьогодні вихідний' : 'Сьогодні пар немає') : null;

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageErrorScope queries={[meta, schedule, bells]} className="gap-6 lg:gap-8">
        <PageHeader title={TITLE} size="headline" back={false} meta={studentContext(student)} />
        <StudentHomeSummary />
        {meta.data && date === null ? (
          <EmptyState align="start" title="Навчальних днів у цьому семестрі більше немає." />
        ) : day ? (
          <div className="flex flex-col gap-3">
            {dayOff ? (
              <p className="text-body text-secondary">
                <span className="font-[650] text-primary">{dayOff}.</span> Нижче — пари найближчого навчального дня.
              </p>
            ) : null}
            {changes ? (
              <p className="text-body text-primary" role="status" data-testid="today-changes">
                {changes}.
              </p>
            ) : null}
            <DayList day={day} bells={bells.data?.slots} perspective="group" today={meta.data?.today} headingLevel={2} arrived={unseen} />
          </div>
        ) : schedule.isError || meta.isError ? null : (
          <DayListSkeleton />
        )}
        <Link to={weekLink} className={buttonClass({ variant: 'ghost', className: '-ms-3 self-start' })}>
          <CalendarRange aria-hidden="true" className="size-4" />
          Розклад групи на тиждень
        </Link>
        <CalendarCard />
      </PageErrorScope>
    </div>
  );
}
