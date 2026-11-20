import type { Page } from '@playwright/test';

/** Той самий ключ, що MOCK_ROLES_STORAGE_KEY у src/auth/roles.ts. */
const MOCK_ROLES_STORAGE_KEY = 'rozklad.mockRoles';

/** Ролі фіктивного користувача. STUDENT — окремо від персоналу (DEC-15): мок `/api/me` віддає тоді демо-студента 4КІ1. */
export type MockRole = 'ADMIN' | 'TEACHER' | 'STUDENT';

/**
 * «Входить» фіктивним користувачем у мок-режимі (e2e-сервер стартує з VITE_USE_MOCKS=1): ролі пишуться
 * в sessionStorage до запуску застосунку на кожній навігації. Викликайте до першого `page.goto`.
 */
export async function loginWithMockRoles(page: Page, ...roles: MockRole[]): Promise<void> {
  if (roles.includes('STUDENT') && roles.some((role) => role !== 'STUDENT')) {
    throw new Error('Студент не може бути персоналом (DEC-15): loginWithMockRoles(page, "STUDENT") окремо');
  }
  await page.addInitScript(
    ([key, value]) => window.sessionStorage.setItem(key, value),
    [MOCK_ROLES_STORAGE_KEY, roles.join(',')] as const,
  );
}
