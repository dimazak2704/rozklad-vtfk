import { useStudentHome } from '@/api/home';
import { studentSummary } from './home-summary';
import { HomeSummary, HomeSummaryError, HomeSummarySkeleton } from './HomeSummary';

/**
 * Підсумок на «Сьогодні» студента (ROADMAP 3-6b): скільки пар і коли, нові зміни, пропуски семестру проти порогу
 * куратора. Поріг перейдено — шматок речення червоний і веде на «Пропуски»; інакше це просто факт.
 */
export function StudentHomeSummary() {
  const home = useStudentHome();
  if (home.isPending) return <HomeSummarySkeleton />;
  if (home.isError) return <HomeSummaryError error={home.error} onRetry={() => void home.refetch()} retrying={home.isFetching} />;
  return <HomeSummary parts={studentSummary(home.data)} testId="student-home-summary" />;
}
