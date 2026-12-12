import { useStaffHome } from '@/api/home';
import { curatorSummary, teacherSummary } from './home-summary';
import { HomeSummary, HomeSummaryError, HomeSummarySkeleton } from './HomeSummary';

/**
 * Підсумок дня на «Сьогодні» викладача (ROADMAP 3-6b): одне речення про мій день і, для куратора, по реченню на
 * кожну групу («4КІ1: сьогодні відсутні 2 студенти, 1 без поважної причини»). Без привʼязаного викладача сторінка
 * сама пояснює, що робити, тож тут нічого.
 */
export function TeacherHomeSummary() {
  const home = useStaffHome();
  if (home.isPending) return <HomeSummarySkeleton />;
  if (home.isError) return <HomeSummaryError error={home.error} onRetry={() => void home.refetch()} retrying={home.isFetching} />;
  const { teacher, curator, date } = home.data;
  if (!teacher && curator.length === 0) return null;
  return (
    <section aria-label="Підсумок дня" className="flex flex-col gap-1.5" data-testid="teacher-home">
      {teacher ? <HomeSummary parts={teacherSummary(teacher, date)} /> : null}
      {curator.map((group) => (
        <HomeSummary key={group.groupId} parts={curatorSummary(group)} testId="curator-summary" className="text-secondary" />
      ))}
    </section>
  );
}
