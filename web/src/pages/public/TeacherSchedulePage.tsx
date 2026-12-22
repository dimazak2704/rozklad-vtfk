import { useMemo } from 'react';
import { useParams } from 'react-router';
import { isApiError } from '@/api/errors';
import { usePublicSchedule, usePublicTeachers } from '@/api/public';
import { paths } from '@/app/routes';
import { isHistoryClosed } from '@/components/public/history';
import { ScheduleHeaderSkeleton, ScheduleLoadError } from '@/components/public/schedule/ScheduleHeader';
import { SchedulePage } from '@/components/public/schedule/SchedulePage';
import { ScheduleSkeleton } from '@/components/public/schedule/ScheduleSkeleton';
import { useScheduleParams } from '@/components/public/schedule/schedule-params';
import { mainDisciplines, PHONE_LINE, phoneLine } from '@/components/public/schedule/schedule-utils';
import { TargetNotFound } from '@/components/public/schedule/TargetNotFound';
import { formatTeacherName } from '@/lib/teacher-name';

/** Розклад викладача /t/:id — «Прізвище Імʼя По батькові» лише з дозволу налаштувань, інакше з ініціалами (UI.md §1). */
export default function TeacherSchedulePage() {
  const { id = '' } = useParams();
  const params = useScheduleParams({ nextDayAfterLastBell: true });
  const teachers = usePublicTeachers();
  // id відомий з адреси — розклад вантажимо одразу, паралельно з довідником
  const query = usePublicSchedule('TEACHER', id, params.week.from, params.week.to);
  const teacher = teachers.data?.find((t) => t.id === id);
  // «Прізвище Імʼя По батькові», якщо імʼя відоме й налаштування дозволяє його показувати; інакше «Кренцін М. Д.»
  const label = teacher ? formatTeacherName(teacher, 'full') : query.data?.owner.label;
  // поки їде новий тиждень, рядок лишається від попереднього, як і сама сітка: не блимає на кожному гортанні
  const loaded = query.data;
  // одна-дві дисципліни — повними назвами: клітинки кажуть лише скорочення, а підзаголовок має місце. На телефоні
  // рядок один, тож довші назви там скорочено
  const [teaches, teachesShort] = useMemo(() => {
    const short = mainDisciplines(loaded);
    if (short.length === 0) return [null, null];
    const names = `Веде ${(short.length <= 2 ? mainDisciplines(loaded, 2, 'full') : short).join(', ')}`;
    return [names, names.length <= PHONE_LINE ? names : phoneLine('Веде', short)];
  }, [loaded]);

  // 404 «архів недоступний» (давній тиждень для гостя) — не «такого викладача немає»: пояснює сам розклад
  const historyClosed = isHistoryClosed(query.error);
  const missing = (isApiError(query.error) && query.error.isNotFound && !historyClosed) || (teachers.isSuccess && !teacher);
  if (missing) {
    return (
      <TargetNotFound
        title="Такого викладача в розкладі немає"
        description="Посилання могло застаріти: знайдіть викладача за прізвищем — пошук розуміє й англійську розкладку."
      />
    );
  }

  if (!label) {
    if (query.isError && !historyClosed) {
      return (
        <ScheduleLoadError heading="Розклад викладача" error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      );
    }
    // давній тиждень гостю (імені розклад не несе), а довідник не завантажився: імені взяти нізвідки — кажемо про збій
    // довідника, а не крутимо силует без кінця; щойно він завантажиться, сторінка пояснить архів
    if (historyClosed && teachers.isError) {
      return (
        <ScheduleLoadError
          heading="Розклад викладача"
          error={teachers.error}
          onRetry={() => void teachers.refetch()}
          retrying={teachers.isFetching}
        />
      );
    }
    return (
      <div className="flex flex-col gap-6">
        <ScheduleHeaderSkeleton />
        <ScheduleSkeleton view={params.view} />
      </div>
    );
  }

  // під іменем — циклова комісія і що викладач веде цього тижня («СТП, ДК»): імʼя саме по собі мало каже. На телефоні
  // місце є лише для другого
  const details = [teacher?.cycleCommission, teaches].filter(Boolean).join(' · ');

  return (
    <SchedulePage
      target={{ type: 'TEACHER', id, label, url: paths.teacher(id) }}
      kindLabel="Розклад викладача"
      documentTitle={`${label} — розклад викладача`}
      weekDetails={details || null}
      weekDetailsShort={teachesShort ?? undefined}
      perspective="teacher"
      query={query}
      params={params}
      ics={{ owner: 'TEACHER', id, fileName: `rozklad-${label.replace(/[^\p{L}\p{N}]+/gu, '-')}.ics` }}
    />
  );
}
