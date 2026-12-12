import { expect, test } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * P-06 (lane 3-6a) on Vite + MSW: Ctrl/⌘+K «ко» finds the teacher's own gradebook and a student of their group; a
 * student's palette finds own disciplines and no students. Names are generated mock data.
 */
test.describe('private search in the palette', () => {
  test('a teacher finds a journal and a student in scope, and opens the student', async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Мій розклад' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = page.getByRole('dialog', { name: 'Пошук і команди' });
    await expect(dialog.getByRole('group', { name: 'Швидкі дії' })).toBeVisible();
    await dialog.getByRole('combobox').fill('ко');
    const journals = dialog.getByRole('group', { name: 'Журнали' });
    await expect(journals.getByRole('option').first()).toBeVisible();
    const students = dialog.getByRole('group', { name: 'Студенти' });
    const student = students.getByRole('option').first();
    await expect(student).toBeVisible();
    await student.click();
    await expect(page).toHaveURL(/\/me\/(curator\/[^/]+\/students\/|journal\/[^?]+\?student=)/);
  });

  test('the English layout finds the same student', async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1, name: 'Мій розклад' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = page.getByRole('dialog', { name: 'Пошук і команди' });
    // «rjdfkm» is «коваль» typed in the English layout
    await dialog.getByRole('combobox').fill('rjdfkm');
    await expect(dialog.getByRole('group', { name: 'Студенти' }).getByRole('option', { name: /Ковальчук/ }).first()).toBeVisible();
  });

  test('a student finds own disciplines and never other students', async ({ page }) => {
    await loginWithMockRoles(page, 'STUDENT');
    await page.goto('/s');
    await expect(page.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = page.getByRole('dialog', { name: 'Пошук і команди' });
    await dialog.getByRole('combobox').fill('ко');
    await expect(dialog.getByRole('group', { name: 'Мої дисципліни' })).toBeVisible();
    await expect(dialog.getByRole('group', { name: 'Студенти' })).toHaveCount(0);
    await expect(dialog.getByRole('group', { name: 'Журнали' })).toHaveCount(0);
  });
});
