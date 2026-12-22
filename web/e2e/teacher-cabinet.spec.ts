import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Кабінет викладача: те, чого не бачить jsdom, — рамки колонок, справжній подвійний клік і дві вкладки браузера.
// Мок-API, демо-викладач «Кренцін»; понеділок, 9 листопада 2026, 10:05 за Києвом.
test.describe.configure({ timeout: 90_000 });

const NOW = new Date('2026-11-09T08:05:00Z');

/** Три запити на 23–25 листопада (найширші дати) і заміна, яку вже опубліковано й перенесено в ауд. 304. */
async function openWithChanges(page: Page): Promise<void> {
  await loginWithMockRoles(page, 'TEACHER');
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await real(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (!/\/me\/changes(\?|$)/.test(url)) return response;
      const list = (await response.json()) as Array<Record<string, unknown>>;
      const base = list.find((change) => change.status === 'PENDING_CONFIRMATION');
      const requests = ['2026-11-23', '2026-11-24', '2026-11-25'].map((date, index) => ({ ...base, id: `request-${index}`, date, confirmDeadline: null }));
      const moved = {
        ...base,
        id: 'moved',
        date: '2026-11-12',
        status: 'APPLIED',
        teacherAnswer: 'CONFIRM',
        confirmDeadline: null,
        currentRoom: { id: 'room-304', name: '304', type: 'CLASSROOM' },
      };
      return Response.json([...requests, moved]);
    };
  });
  await page.goto('/me');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
}

test('картка запиту: між датою й текстом є проміжок; у деталях «Стан» стоїть на одній вертикалі з «Де»', async ({ page, isMobile }) => {
  test.skip(isMobile, 'на телефоні дата — окремим рядком');
  await openWithChanges(page);
  for (const width of [768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const gap = await page.locator('#change-request-0 article').evaluate((article) => {
      const range = document.createRange();
      range.selectNodeContents(article.children[0]!.children[0]!);
      return article.children[1]!.getBoundingClientRect().left - range.getBoundingClientRect().right;
    });
    expect(gap).toBeGreaterThanOrEqual(12);
  }
  await page.locator('#change-moved button').click();
  const card = page.getByRole('dialog');
  await expect(card.getByRole('link', { name: /^ауд\.\s*304/ })).toBeVisible();
  // обидва місця — за один замір: картка ще доїжджає на місце, і два заміри поспіль бачили б різні кадри
  const [state, place] = await card.evaluate((node) =>
    ['Стан', 'Де'].map((term) => {
      const label = [...node.querySelectorAll('dt')].find((dt) => dt.textContent?.trim() === term);
      return label!.nextElementSibling!.getBoundingClientRect().left;
    }),
  );
  expect(state).toBeCloseTo(place!, 1);
});

test('подвійний клік на «Підтверджую» відповідає лише на один запит', async ({ page, isMobile }) => {
  test.skip(isMobile, 'подвійний клік мишею');
  await openWithChanges(page);
  const confirm = page.locator('#change-request-0').getByRole('button', { name: 'Підтверджую' });
  await confirm.scrollIntoViewIfNeeded();
  const box = (await confirm.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: 2, delay: 40 });
  await expect(page.locator('#change-request-0')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /^2\s+заміни чекають/ })).toBeVisible();
  await expect(page.locator('#change-request-1')).toBeVisible();
});

test('«Вийти» в одній вкладці: інша теж забуває людину й просить увійти', async ({ context, isMobile }) => {
  test.skip(isMobile, 'те саме на обох розмірах');
  // справжній модуль входу; сервіс входу підставлено, тож жоден запит до нього з вкладок не йде
  await context.route(/\/auth\/connect\/logout/, (route) => {
    const back = new URL(route.request().url()).searchParams.get('post_logout_redirect_uri') ?? '/';
    return route.fulfill({ status: 302, headers: { location: back } });
  });
  await context.route(/\/auth\/oauth2\/authorize/, (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Вхід</h1>' }));
  await context.addInitScript(() => {
    if (window.location.pathname.startsWith('/auth')) return;
    window.sessionStorage.setItem('rozklad.mockRoles', '');
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const issuer = url.split('/.well-known/')[0];
      if (!url.includes('/.well-known/openid-configuration')) return real(input, init);
      return Response.json({ issuer, authorization_endpoint: `${issuer}/oauth2/authorize`, end_session_endpoint: `${issuer}/connect/logout` });
    };
  });
  const signedIn = async (path: string) => {
    const page = await context.newPage();
    await page.goto('/about');
    await page.evaluate(async () => {
      const { OIDC_USER_KEY } = (await import(/* @vite-ignore */ `${window.location.origin}/src/auth/session.ts`)) as { OIDC_USER_KEY: string };
      const now = Math.floor(Date.now() / 1000);
      const claims = btoa(JSON.stringify({ sub: 'u-1', roles: ['TEACHER'] }));
      window.sessionStorage.setItem(
        OIDC_USER_KEY,
        JSON.stringify({ access_token: `x.${claims}.y`, token_type: 'Bearer', profile: { sub: 'u-1', name: 'Тест', iat: now, exp: now + 3600 }, expires_at: now + 3600 }),
      );
    });
    await page.goto(path);
    return page;
  };
  const cabinet = await signedIn('/me/absences');
  await expect(cabinet.getByRole('heading', { level: 1 })).toHaveText('Мої відсутності', { timeout: 30_000 });
  const leaving = await signedIn('/me');
  await expect(leaving.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
  await leaving.getByRole('button', { name: /Тест/ }).click();
  await leaving.getByRole('menuitem', { name: 'Вийти' }).click();
  // захищена сторінка другої вкладки пішла на вхід, а не лишилася кабінетом
  await expect(cabinet).toHaveURL(/\/auth\/oauth2\/authorize/, { timeout: 15_000 });
  await expect(leaving).not.toHaveURL(/\/me/);
});
