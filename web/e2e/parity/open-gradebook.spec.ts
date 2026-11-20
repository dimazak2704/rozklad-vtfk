import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, DEMO_GROUP, STP_TITLE } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-01 open the group/discipline sheet in two clicks', () => {
  test('from «Мій розклад»: «Журнал», then the discipline of the group', async ({ page }, info) => {
    await asTeacher(page);
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Мій розклад' })).toBeVisible({ timeout: 30_000 });

    // клік 1: розділ «Журнал» (у бічному меню чи шапці на комп'ютері, у нижніх вкладках на телефоні)
    const nav = isPhoneProject(info) ? page.getByRole('navigation', { name: 'Основні розділи' }) : page;
    await nav.getByRole('link', { name: 'Журнал', exact: true }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Журнал' })).toBeVisible({ timeout: 15_000 });

    // клік 2: дисципліна в розділі групи
    const group = page.getByRole('region', { name: DEMO_GROUP });
    await group.getByRole('link', { name: new RegExp(STP_TITLE) }).click();

    await expect(page.getByRole('heading', { level: 1, name: STP_TITLE })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(DEMO_GROUP, { exact: true }).first()).toBeVisible();
    // на телефоні — список одного стовпця, ширше — сітка зі студентами
    const sheet = isPhoneProject(info) ? page.getByRole('list', { name: /^Студенти: / }) : page.getByRole('grid');
    await expect(sheet).toBeVisible({ timeout: 15_000 });
  });
});
