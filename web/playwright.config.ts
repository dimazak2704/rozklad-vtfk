import { defineConfig, devices, type Project } from '@playwright/test';

// Можна запустити на вже встановленому Chromium, не завантажуючи новий: PW_CHROMIUM_PATH=…/chrome.exe
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
// Порт dev-сервера можна змінити (PW_PORT), щоб кілька копій проєкту тестувались одночасно
const port = Number(process.env.PW_PORT || 5180);
const baseURL = `http://localhost:${port}`;

/** Телефон: мобільний Chrome (дотик, мобільний viewport), ширина — з матриці. */
const phone = (width: number, height: number): Project['use'] => ({ ...devices['Pixel 7'], viewport: { width, height } });

/**
 * Не-десктопні проєкти: без важких сценаріїв (тег `@desktop`) і без перевірок звичок Sheets (вони йдуть на
 * desktop і phone-390, e2e/parity/README.md).
 */
const narrow: Pick<Project, 'grepInvert' | 'testIgnore'> = { grepInvert: /@desktop/, testIgnore: ['parity/**'] };

/**
 * E2E-тести SPA. Бекенд не потрібен: сервер стартує з мок-API (VITE_USE_MOCKS=1, src/mocks), користувач — гість.
 * Ролі в тесті: e2e/support/mock-auth.ts. Браузер встановлюється окремо: `npx playwright install chromium`.
 *
 * Матриця екранів (ROADMAP 0b-6b): phone-360, phone-390, phone-412, tablet-768, desktop (1440).
 * - `npm run e2e` — звичайні сценарії на phone-360 і desktop;
 * - `npm run e2e:responsive` — матриця сторінок (тег `@responsive`, e2e/responsive/*.pages.ts) на всіх п'яти;
 * - `npx playwright test e2e/parity` — звички Sheets на desktop і phone-390.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL,
    locale: 'uk-UA',
    timezoneId: 'Europe/Kyiv',
    trace: 'retain-on-failure',
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  projects: [
    { name: 'phone-360', use: phone(360, 780), ...narrow },
    { name: 'phone-390', use: phone(390, 844), grepInvert: /@desktop/ },
    { name: 'phone-412', use: phone(412, 915), ...narrow },
    // планшет: дотик, але звичайний (не мобільний) viewport, як iPad у Chrome
    {
      name: 'tablet-768',
      use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 }, hasTouch: true },
      ...narrow,
    },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `npx vite --port ${port} --strictPort`,
    url: baseURL,
    // лише свій сервер з моками: чужий dev-сервер на тому ж порту (без моків чи з ролями) дав би хибні результати
    reuseExistingServer: false,
    timeout: 60_000,
    // змінні процесу важливіші за .env*-файли: локальний VITE_DEV_AUTH_ROLES не зробить тести «залогіненими»;
    // сервіс входу — адреса, де нікого немає: інакше з піднятим стендом (.env.development → :8088) /login відкрив би
    // справжню сторінку входу, а тести на моках залежали б від того, чи працює стенд
    env: { VITE_USE_MOCKS: '1', VITE_DEV_AUTH_ROLES: '', VITE_MOCK_DELAY: 'real', VITE_OIDC_AUTHORITY: 'http://127.0.0.1:9/auth' },
  },
});
