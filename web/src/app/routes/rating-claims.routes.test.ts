import { describe, expect, it } from 'vitest';
import { isNavVisible, navFor, routeById } from './index';
import type { MeProfile } from './model';

const teacher: MeProfile = { userId: 'u-1', username: 'teacher', roles: ['TEACHER'], teacher: null };
const curator: MeProfile = { ...teacher, extensions: { curatedGroups: [{ id: 'g-1', code: '4КІ1' }] } };
const admin: MeProfile = { userId: 'u-2', username: 'admin', roles: ['ADMIN'], teacher: null };

describe('rating and claims routes (lane 3-2b)', () => {
  it('puts «Рейтинг» in the student «Ще» after the three tabs, under «Сьогодні»', () => {
    expect(routeById('s-rating')).toMatchObject({ path: '/s/rating', layout: 'student', parent: 's-today', roles: ['STUDENT'] });
    const more = navFor('student').filter((r) => r.nav.tab === 'more').map((r) => r.id);
    expect(more).toContain('s-rating');
    expect(navFor('student').filter((r) => r.nav.tab === 'primary').map((r) => r.id)).not.toContain('s-rating');
  });

  it('shows «Заявки на бали» to curators and the admin only', () => {
    const route = routeById('curator-claims')!;
    expect(route).toMatchObject({ path: '/me/curator/claims', layout: 'teacher', roles: ['TEACHER', 'ADMIN'] });
    expect(isNavVisible(route, { roles: ['TEACHER'], me: teacher })).toBe(false);
    expect(isNavVisible(route, { roles: ['TEACHER'], me: curator })).toBe(true);
    expect(isNavVisible(route, { roles: ['ADMIN'], me: admin })).toBe(true);
    expect(isNavVisible(route, { roles: ['STUDENT'], me: curator })).toBe(false);
    // until the profile is loaded the item waits (no flash of a wrong item)
    expect(isNavVisible(route, { roles: ['TEACHER'] })).toBe(false);
  });
});
