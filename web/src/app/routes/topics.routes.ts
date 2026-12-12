/**
 * План тем журналу (J-02, ROADMAP 2-1c): `/me/journal/:gradebookId/plan` — теми з розділами й годинами, вставка з
 * тематичного плану, копія тем програми, підказки тем для пар без теми.
 */
import { type AppRoute, TEACHER_ROLES } from './model';

/** Одразу після журналу (journal.routes.ts, rank 30): сторінка вкладена в журнал групи. */
export const rank = 31;

export const routes: readonly AppRoute[] = [
  {
    id: 'me-journal-topic-plan',
    parent: 'me-journal-gradebook',
    path: '/me/journal/:gradebookId/plan',
    title: 'План тем',
    description: 'Теми дисципліни по порядку: розділи, вид занять, години, що вже пройдено і де відставання.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/TopicPlanPage'),
  },
];
