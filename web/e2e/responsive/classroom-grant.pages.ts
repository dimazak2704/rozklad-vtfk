import type { ResponsivePage } from './model';

/**
 * Profile row «Google Classroom» (lane 3-8c, I-01): the teacher's own Google grant, here right after Google refused a
 * personal account, so the longest text of the row (the Workspace hint) must fit at 360. The mock answers from
 * `src/mocks/handlers/classroom-grant.ts`; the row appears once Integration 3 mounts `ClassroomGrant` on the profile.
 */
export const pages: ResponsivePage[] = [
  {
    path: '/me/profile?classroom=consumer',
    name: 'me-profile-classroom-grant',
    role: 'TEACHER',
    heading: 'Профіль',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'classroom-consumer-hint',
      run: async (page) => {
        const hint = page.getByRole('alert').filter({ hasText: 'Google Workspace' });
        await hint.waitFor();
        return hint;
      },
    },
    fixme: { reason: '3-8c: ClassroomGrant is mounted on the profile by Integration 3; remove this fixme then' },
  },
];
