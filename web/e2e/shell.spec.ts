import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює модулі на льоту: перший запуск сторінки буває повільним
test.describe.configure({ timeout: 60_000 });

/** Чекаємо, доки застосунок змонтується (шапка зі знаком на місці). */
async function openApp(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('link', { name: 'Розклад ВТФК — на головну' }).first()).toBeVisible({ timeout: 30_000 });
}

test.describe('оболонка публічного сайту', () => {
  test('головна має шапку зі знаком і вибір теми', async ({ page }, testInfo) => {
    await openApp(page, '/');
    await expect(page).toHaveTitle(/Розклад ВТФК/);
    // увесь вибір теми — тихе меню «Тема: як у системі» у підвалі на будь-якій ширині; швидкий тумблер — у шапці,
    // крім вузьких телефонів, де він не вміщається поруч із назвою й «Увійти»
    const toggle = page.locator('header').getByRole('switch', { name: 'Темна тема' });
    if (testInfo.project.name === 'mobile') await expect(toggle).toHaveCount(0);
    else await expect(toggle).toBeVisible();
    await expect(page.getByRole('button', { name: 'Тема: як у системі' })).toBeVisible();
  });

  test('на сторінці групи активний розділ «Розклад» — рівно один у шапці й у вкладках', async ({ page }, testInfo) => {
    await openApp(page, '/g/4КІ1');
    const nav = testInfo.project.name === 'mobile'
      ? page.getByRole('navigation', { name: 'Основні розділи' })
      : page.getByRole('navigation', { name: 'Розділи сайту' });
    const current = nav.locator('[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(/Розклад/);
  });

  test('пошук за кодом групи латиницею веде на сторінку групи', async ({ page }) => {
    await openApp(page, '/');
    await page.keyboard.press('ControlOrMeta+k');
    const input = page.getByPlaceholder('Група, викладач, аудиторія або сторінка');
    await expect(input).toBeVisible();
    await input.fill('4ki1');
    await page.getByRole('option', { name: /4КІ1/ }).first().click();
    await expect(page).toHaveURL(/\/g\/4%D0%9A%D0%861$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/4КІ1\s*—\s*розклад групи/);
  });

  test('невідома адреса показує 404 з пропозицією групи', async ({ page }) => {
    await openApp(page, '/old/4ki2');
    await expect(page.getByRole('heading', { name: 'Такої сторінки немає' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Розклад групи 4КІ2' })).toBeVisible();
  });

  test('вибір теми зберігається після перезавантаження', async ({ page }) => {
    await openApp(page, '/');
    // групи й заміни подовжують сторінку: доки їх немає, кнопка в підвалі ще зсувається
    await expect(page.getByRole('button', { name: /^4 курс/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Усі заміни' })).toBeVisible();
    await page.getByRole('button', { name: /^Тема:/ }).click();
    await page.getByRole('menuitemradio', { name: 'Темна' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('button', { name: 'Тема: темна' })).toBeVisible();
  });

  test('тумблер у шапці вмикає темну тему, а друге натискання повертає «як у системі»', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 430, height: 800 });
    await openApp(page, '/');
    const toggle = page.locator('header').getByRole('switch', { name: 'Темна тема' });
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(toggle).toBeChecked();
    await page.reload();
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByRole('button', { name: 'Тема: як у системі' })).toBeVisible();
  });

  test('захищений розділ без входу веде на сторінку входу з поверненням', async ({ page }) => {
    await page.goto('/admin/orders');
    // без стенда лишаємося на /login з поясненням; зі стендом — запит authorize і сторінка входу сервісу auth
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fadmin%2Forders$|\/auth\/oauth2\/authorize\?.+$|\/auth\/login$/, {
      timeout: 30_000,
    });
  });
});

test.describe('позначка часу стенда в шапці', () => {
  /** Мок віддає standTime, як стенд із переведеним годинником (src/mocks/handlers/meta.ts). */
  async function standTime(page: Page): Promise<void> {
    await page.addInitScript(() => window.localStorage.setItem('rozklad.mock.stand-time', '2026-11-20T10:12+02:00'));
  }

  async function expectNoHorizontalScroll(page: Page): Promise<void> {
    await expect(page.locator('[data-stand-time]').first()).toBeVisible({ timeout: 30_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }

  test('гість: позначка й «Увійти» вміщаються в шапку без горизонтальної прокрутки', async ({ page }) => {
    await standTime(page);
    await openApp(page, '/');
    await expectNoHorizontalScroll(page);
    await expect(page.getByRole('link', { name: 'Увійти' })).toBeInViewport({ ratio: 1 });
  });

  test('викладач: позначка й аватар вміщаються в шапку кабінету', async ({ page }) => {
    await standTime(page);
    await loginWithMockRoles(page, 'TEACHER');
    await openApp(page, '/me');
    await expectNoHorizontalScroll(page);
    await expect(page.locator('header').getByRole('button').last()).toBeInViewport({ ratio: 1 });
  });

  /** Сусідні елементи рядка шапки (знак, розділи, позначка, пошук, меню) не налягають один на одного. */
  async function headerOverlaps(page: Page): Promise<string[]> {
    return page.evaluate(() => {
      const row = document.querySelector('header')!.firstElementChild!;
      const items = [
        row.querySelector('a[aria-label^="Розклад ВТФК"]'),
        row.querySelector(':scope > nav'),
        ...row.querySelectorAll('[data-header-tools] > *'),
      ].filter((item): item is Element => !!item && item.getBoundingClientRect().width > 0);
      const overlaps: string[] = [];
      for (let i = 0; i + 1 < items.length; i += 1) {
        const left = items[i].getBoundingClientRect();
        const right = items[i + 1].getBoundingClientRect();
        if (left.right > right.left + 0.5) overlaps.push(`${i}→${i + 1}: ${Math.round(left.right - right.left)} px`);
      }
      return overlaps;
    });
  }

  test('позначка не лягає на назву «Розклад ВТФК» на вузькому телефоні і на розділи кабінету на 1024 px', async ({ page }) => {
    await standTime(page);
    await loginWithMockRoles(page, 'TEACHER');
    await openApp(page, '/me');
    await expect(page.locator('[data-stand-time]').first()).toBeVisible({ timeout: 30_000 });
    for (const width of [320, 360, 390, 1024, 1100, 1280]) {
      await page.setViewportSize({ width, height: 780 });
      await expect.poll(() => headerOverlaps(page), { message: `ширина ${width}` }).toEqual([]);
    }
    // на 390 назва вміщається поруч із позначкою і лишається. Настільний браузер на macOS із мишею віддає частину
    // ширини смузі прокрутки, якої на телефоні немає: там та сама перевірка на 412
    const scrollbar = await page.evaluate(() => window.innerWidth - document.documentElement.offsetWidth);
    await page.setViewportSize({ width: scrollbar > 0 ? 412 : 390, height: 780 });
    await expect(page.locator('header [data-wordmark-text]')).toBeVisible();
  });

  test('гість: тумблер теми не лягає на сусідів ні на телефоні, ні на 1024 px', async ({ page }) => {
    await standTime(page);
    for (const path of ['/', '/g/4КІ1']) {
      await openApp(page, path);
      await expect(page.locator('[data-stand-time]').first()).toBeVisible({ timeout: 30_000 });
      for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1440]) {
        await page.setViewportSize({ width, height: 780 });
        await expect.poll(() => headerOverlaps(page), { message: `${path}, ширина ${width}` }).toEqual([]);
        await expectNoHorizontalScroll(page);
      }
    }
  });

  test('гість на 320 px: знак лишається, назва ховається, позначка й «Увійти» не налягають', async ({ page }) => {
    await standTime(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await openApp(page, '/');
    await expectNoHorizontalScroll(page);
    await expect.poll(() => headerOverlaps(page)).toEqual([]);
    await expect(page.locator('header [data-wordmark-text]')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Розклад ВТФК — на головну' })).toBeInViewport({ ratio: 1 });
  });

  test('панель диспетчера: «Перепідключення…» поруч із позначкою не лягає на робочу дату', async ({ page, isMobile }) => {
    test.skip(isMobile, 'На телефоні стан звʼязку — крапка-кнопка');
    await standTime(page);
    // потік подій імітує сам мок-воркер, тому обрив робимо там, де сторінка його просить
    await page.addInitScript(() => {
      const original = window.fetch;
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        return url.includes('/events/stream') ? Promise.reject(new TypeError('offline')) : original(input, init);
      };
    });
    await loginWithMockRoles(page, 'ADMIN');
    // інший день: поруч із датою стоїть ще кнопка «Сьогодні», і рядок найширший
    await page.goto('/admin/changes?date=2026-11-23');
    const status = page.getByRole('banner').getByText('Перепідключення…');
    await expect(status).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-stand-time]').first()).toBeVisible();
    for (const width of [1024, 1100, 1180, 1280]) {
      await page.setViewportSize({ width, height: 780 });
      await expect
        .poll(
          () =>
            status.evaluate((element) => {
              const start = element.closest('[data-live-status]')!.getBoundingClientRect().left;
              const ends = [...element.closest('header')!.querySelectorAll('a, button')]
                .filter((other) => other.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING && other.getClientRects().length > 0)
                .map((other) => other.getBoundingClientRect().right);
              return ends.length > 0 && Math.max(...ends) <= start;
            }),
          { message: `ширина ${width}` },
        )
        .toBe(true);
    }
  });
});

test.describe('нижні вкладки не ховають фокус', () => {
  /** Чи перекриває нижня панель елемент у фокусі (центр або нижні кути). */
  async function focusUnderTabBar(page: Page): Promise<string | null> {
    return page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      const bar = document.querySelector('[data-bottom-tabbar]');
      if (!active || active === document.body || !bar || bar.contains(active)) return null;
      const box = active.getBoundingClientRect();
      if (box.bottom <= 0 || box.top >= innerHeight) return null;
      const points = [
        [box.left + box.width / 2, box.top + box.height / 2],
        [box.left + 2, box.bottom - 2],
        [box.right - 2, box.bottom - 2],
      ];
      for (const [x, y] of points) {
        if (x < 0 || x >= innerWidth || y < 0 || y >= innerHeight) continue;
        if (bar.contains(document.elementFromPoint(x, y))) return (active.getAttribute('aria-label') ?? active.textContent ?? '').trim().slice(0, 60);
      }
      return null;
    });
  }

  for (const { who, path, width, height } of [
    { who: 'гість', path: '/g/4%D0%9A%D0%861?view=week', width: 720, height: 450 },
    { who: 'гість', path: '/free-rooms', width: 720, height: 450 },
    { who: 'викладач', path: '/me', width: 390, height: 780 },
  ]) {
    test(`${who}: Tab на ${path} при ${width}×${height} не заводить фокус під панель`, async ({ page }) => {
      if (who === 'викладач') await loginWithMockRoles(page, 'TEACHER');
      await page.setViewportSize({ width, height });
      await openApp(page, path);
      await expect(page.locator('[data-bottom-tabbar]')).toBeVisible();
      // спершу весь зміст: доки сторінка вантажиться, під шапкою стоїть підвал, і зміст зсунув би вже сфокусоване
      await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeAttached({ timeout: 30_000 });
      await expect(page.locator('main .bg-skeleton')).toHaveCount(0);
      const hidden: string[] = [];
      for (let step = 0; step < 40; step += 1) {
        await page.keyboard.press('Tab');
        const covered = await focusUnderTabBar(page);
        if (covered !== null) hidden.push(`Tab ${step + 1}: ${covered}`);
      }
      expect(hidden).toEqual([]);
    });
  }
});

test.describe('сторінка компонентів (dev)', () => {
  test('рендериться без горизонтальної прокрутки', async ({ page }) => {
    await openApp(page, '/dev/kitchen-sink');
    await expect(page.getByRole('heading', { name: 'Компоненти', level: 1 })).toBeVisible({ timeout: 30_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test('compact admin menus support keyboard dismissal and preserve the selected destination', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Tablet navigation');
  await loginWithMockRoles(page, 'ADMIN');
  await page.setViewportSize({ width: 1024, height: 820 });
  await openApp(page, '/admin');
  const nav = page.getByRole('navigation', { name: 'Розділи панелі диспетчера' });
  const planning = nav.getByRole('button', { name: 'Планування' });
  await planning.click();
  await expect(page.getByRole('dialog', { name: 'Планування' }).getByRole('link', { name: 'Довідники' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(planning).toBeFocused();
  await nav.getByRole('button', { name: 'Система' }).click();
  const menu = page.getByRole('dialog', { name: 'Система' });
  await menu.getByRole('link', { name: 'Налаштування' }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/\/admin\/settings$/);
  await expect(nav.getByRole('link', { name: 'Налаштування' })).toHaveAttribute('aria-current', 'page');
});

test('налаштування й пошук команд на межі розгортання бічної панелі', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Перевірка настільної навігації');
  await loginWithMockRoles(page, 'ADMIN');
  await openApp(page, '/admin/settings');
  await expect(page.getByRole('spinbutton', { name: 'Скільки чекати відповіді' })).toBeVisible();
  for (const width of [1024, 1179, 1180, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const active = page.getByRole('navigation', { name: 'Розділи панелі диспетчера' }).getByRole('link', { name: 'Налаштування' });
    await expect(active).toHaveAttribute('aria-current', 'page');
    await expect(active).toHaveText(width < 1180 ? '' : 'Налаштування');
    // offsetWidth, а не clientWidth: macOS із мишею тримає місце під смугу прокрутки, і clientWidth його рахує
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);
  }
  await page.getByRole('button', { name: 'Пошук і команди' }).click();
  await expect(page.getByRole('dialog', { name: 'Пошук і команди' })).toBeVisible();
});

/**
 * Справжній вхід (react-oidc-context і oidc-client-ts) у браузері: сервіс входу замінено відповідями тут. У вкладці
 * лежить сесія викладачки `teacher-a`; `account` — чия сесія входу зараз у браузері.
 */
test.describe('вихід і зміна облікового запису', () => {
  const AUTH = 'http://localhost:8088/auth';
  const CORS = { 'Access-Control-Allow-Origin': '*' };

  function jwt(claims: object): string {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${encode({ alg: 'RS256' })}.${encode(claims)}.signature`;
  }

  function claims(sub: string, name: string, roles: string[], extra: object = {}) {
    const now = Math.floor(Date.now() / 1000);
    return { sub, name, preferred_username: sub, roles, iss: AUTH, aud: 'rozklad-web', iat: now, exp: now + 600, ...extra };
  }

  async function authService(page: Page) {
    const service = { up: true, account: null as ReturnType<typeof claims> | null, logouts: 0, nonce: '', delay: 0, held: Promise.resolve() };
    await page.context().route(`${AUTH}/**`, async (route) => {
      const url = new URL(route.request().url());
      if (service.delay) await new Promise((done) => setTimeout(done, service.delay));
      await service.held;
      if (!service.up) return route.abort('connectionrefused');
      if (url.pathname.endsWith('/openid-configuration')) {
        return route.fulfill({
          headers: CORS,
          json: {
            issuer: AUTH,
            authorization_endpoint: `${AUTH}/oauth2/authorize`,
            token_endpoint: `${AUTH}/oauth2/token`,
            end_session_endpoint: `${AUTH}/connect/logout`,
          },
        });
      }
      if (url.pathname.endsWith('/oauth2/authorize')) {
        service.nonce = url.searchParams.get('nonce') ?? '';
        const back = new URL(url.searchParams.get('redirect_uri')!);
        back.searchParams.set('state', url.searchParams.get('state')!);
        if (service.account) back.searchParams.set('code', 'code-1');
        else back.searchParams.set('error', 'login_required');
        return route.fulfill({ status: 302, headers: { Location: back.href } });
      }
      if (url.pathname.endsWith('/oauth2/token')) {
        const token = jwt({ ...service.account, ...(service.nonce ? { nonce: service.nonce } : {}) });
        return route.fulfill({ headers: CORS, json: { access_token: token, id_token: token, token_type: 'Bearer', expires_in: 600, scope: 'openid profile email' } });
      }
      if (url.pathname.endsWith('/connect/logout')) {
        service.logouts += 1;
        service.account = null;
        return route.fulfill({ status: 302, headers: { Location: url.searchParams.get('post_logout_redirect_uri')! } });
      }
      return route.fulfill({ status: 404, headers: CORS, json: {} });
    });
    return service;
  }

  async function openSignedIn(page: Page, path: string, expiresIn = 600): Promise<void> {
    // з публічної сторінки: захищена одразу повела б гостя на вхід
    await openApp(page, '/');
    const profile = claims('teacher-a', 'Ганна Перша', ['TEACHER']);
    const user = { access_token: jwt(profile), id_token: jwt(profile), token_type: 'Bearer', scope: 'openid', profile, expires_at: Math.floor(Date.now() / 1000) + expiresIn };
    await page.evaluate(([key, value]) => window.sessionStorage.setItem(key, value), [`oidc.user:${AUTH}:rozklad-web`, JSON.stringify(user)] as const);
    await page.goto(path);
  }

  const account = (page: Page, name: string) => page.getByRole('button', { name: `Обліковий запис: ${name}` });

  test('сервіс входу не відповідає: людина лишається у вході; повтор виходить, і «Назад» показує гостя', async ({ page }) => {
    const service = await authService(page);
    service.account = claims('teacher-a', 'Ганна Перша', ['TEACHER']);
    service.up = false;
    await openSignedIn(page, '/changes');
    await account(page, 'Ганна Перша').click();
    await page.getByRole('menuitem', { name: 'Вийти' }).click();
    await expect(page.getByText('Не вдалося вийти, спробуйте ще раз')).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(account(page, 'Ганна Перша')).toBeVisible();

    // ще один збій: сповіщення з'являється знову
    await page.getByRole('button', { name: 'Повторити' }).click();
    // попереднє зникає з анімацією: лишається рівно одне
    await expect(page.getByRole('button', { name: 'Повторити' })).toHaveCount(1);
    await page.waitForTimeout(500);
    await expect(page.getByRole('button', { name: 'Повторити' })).toBeVisible();

    service.up = true;
    await page.getByRole('button', { name: 'Повторити' }).click();
    await expect.poll(() => service.logouts).toBe(1);
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(page.getByRole('link', { name: 'Увійти' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/changes/);
    await expect(page.getByRole('link', { name: 'Увійти' })).toBeVisible();
    await expect(account(page, 'Ганна Перша')).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(window.sessionStorage).filter((key) => key.startsWith('oidc.')))).toEqual([]);
  });

  test('сесія входу вже іншого облікового запису: публічна сторінка переходить на нього, а не лишає гостя', async ({ page }) => {
    const service = await authService(page);
    service.account = claims('office-b', 'Борис Другий', ['DISPATCHER']);
    // токен от-от закінчиться: оновлення починається одразу
    await openSignedIn(page, '/changes?date=2026-11-10', 20);
    await expect(account(page, 'Борис Другий')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Тепер ви увійшли як Борис Другий')).toBeVisible();
    await expect(page).toHaveURL(/\/changes\?date=2026-11-10$/);
    await expect(account(page, 'Ганна Перша')).toHaveCount(0);
    // і з неї справді можна вийти
    await account(page, 'Борис Другий').click();
    await page.getByRole('menuitem', { name: 'Вийти' }).click();
    await expect.poll(() => service.logouts).toBe(1);
  });

  // затримка вирішує, що встигне першим: друге тихе питання чи вхід, який сама починає захищена сторінка
  for (const [path, delay] of [['/me', 0], ['/me', 150], ['/admin', 150]] as const) {
    test(`у розділі ${path} сесія вже іншого облікового запису (відповідь за ${delay} мс): сторінка нової людини без записів попередньої`, async ({ page }) => {
      const service = await authService(page);
      service.delay = delay;
      service.account = claims('office-b', 'Борис Другий', ['DISPATCHER']);
      await openApp(page, '/');
      await page.evaluate(() => {
        window.sessionStorage.setItem('rozklad.working-date', JSON.stringify({ state: { date: '2026-11-12' }, version: 1 }));
        window.sessionStorage.setItem('rozklad.auth.unsavedChange', '1');
      });
      await openSignedIn(page, path, 20);
      await expect(page.getByText('Тепер ви увійшли як Борис Другий')).toBeVisible({ timeout: 30_000 });
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByText('Ганна Перша')).toHaveCount(0);
      const left = await page.evaluate(() => ({
        date: window.sessionStorage.getItem('rozklad.working-date') ?? '',
        unsaved: window.sessionStorage.getItem('rozklad.auth.unsavedChange'),
        owner: window.sessionStorage.getItem('rozklad.auth.account'),
      }));
      expect(left.date).not.toContain('2026-11-12');
      expect(left).toMatchObject({ unsaved: null, owner: 'office-b' });
    });
  }

  test('«Повторити» після невдалого виходу показує роботу, доки сервіс входу не відповів', async ({ page }) => {
    const service = await authService(page);
    service.account = claims('teacher-a', 'Ганна Перша', ['TEACHER']);
    service.up = false;
    await openSignedIn(page, '/changes');
    await account(page, 'Ганна Перша').click();
    await page.getByRole('menuitem', { name: 'Вийти' }).click();
    service.up = true;
    // сервіс мовчить, доки перевірки не закінчено: стала затримка на повільній машині минала раніше
    let answer = () => {};
    service.held = new Promise((done) => {
      answer = done;
    });
    await page.getByRole('button', { name: 'Повторити' }).click();
    await expect(page.getByText('Виходимо…')).toBeVisible();
    await account(page, 'Ганна Перша').click();
    await expect(page.getByRole('menuitem', { name: 'Виходимо…' })).toHaveAttribute('aria-disabled', 'true');
    expect(service.logouts).toBe(0);
    answer();
    await expect.poll(() => service.logouts, { timeout: 15_000 }).toBe(1);
  });

  test('запис входу зник із вкладки: один перехід на вхід, без кола запитів, і даних попередньої людини не видно', async ({ page }) => {
    const service = await authService(page);
    service.account = null;
    // сервер відмовляє (401) кожному запиту, щойно ввімкнемо
    await page.addInitScript(() => {
      const state = Object.assign(window, { refusing: false, refused: 0 });
      const original = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!state.refusing || !url.includes('/api/')) return original(input, init);
        state.refused += 1;
        return Promise.resolve(new Response('{"status":401}', { status: 401, headers: { 'Content-Type': 'application/problem+json' } }));
      };
    });
    await openSignedIn(page, '/me');
    await expect(account(page, 'Ганна Перша')).toBeVisible({ timeout: 30_000 });
    let logins = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && frame.url().includes('/login?')) logins += 1;
    });
    // сервіс входу не відповідає: видно, що сторінка лишається на вході з поясненням
    service.up = false;
    await page.evaluate((key) => {
      window.sessionStorage.removeItem(key);
      Object.assign(window, { refusing: true });
      // інший розділ одразу, доки фоновий запит не встиг отримати відмову раніше
      window.history.pushState({}, '', '/me/preferences');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, `oidc.user:${AUTH}:rozklad-web`);
    await expect(page.getByRole('heading', { name: 'Сторінка входу не відкрилася' })).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    await expect(page).toHaveURL(/\/login\?/);
    await expect(page.getByText('Ганна Перша')).toHaveCount(0);
    expect(logins).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { refused: number }).refused)).toBeLessThan(10);
  });

  test('сесія входу скінчилася: вкладка показує гостя', async ({ page }) => {
    await authService(page);
    await openSignedIn(page, '/changes', 20);
    await expect(page.getByRole('link', { name: 'Увійти' })).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('відкриті меню й панелі закриває зміна адреси', () => {
  /** Перехід усередині панелі, щоб «Назад» лишався в застосунку. */
  async function openAccessThenSettings(page: Page): Promise<void> {
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto('/admin/access');
    await expect(page.getByRole('heading', { level: 1, name: 'Доступи' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Пошук і команди' }).filter({ visible: true }).first().click();
    await page.getByPlaceholder('Група, викладач, аудиторія або сторінка').fill('Налаштування');
    await page.getByRole('option', { name: 'Налаштування' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Налаштування' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  const back = async (page: Page) => {
    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/access$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Доступи' })).toBeVisible();
  };

  test('пошук і команди', async ({ page }) => {
    await openAccessThenSettings(page);
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByPlaceholder('Група, викладач, аудиторія або сторінка')).toBeVisible();
    await back(page);
    await expect(page.getByPlaceholder('Група, викладач, аудиторія або сторінка')).toHaveCount(0);
  });

  test('журнал дій', async ({ page }) => {
    await openAccessThenSettings(page);
    await page.keyboard.press('ControlOrMeta+Shift+h');
    await expect(page.getByRole('dialog', { name: 'Журнал дій' })).toBeVisible();
    await back(page);
    await expect(page.getByRole('dialog', { name: 'Журнал дій' })).toHaveCount(0);
  });

  test('меню розділів і меню облікового запису', async ({ page, isMobile }) => {
    await openAccessThenSettings(page);
    if (isMobile) {
      await page.getByRole('button', { name: 'Меню розділів' }).click();
      await expect(page.getByRole('dialog', { name: 'Розділи панелі диспетчера' })).toBeVisible();
    }
    await page.getByRole('button', { name: /Обліковий запис/ }).filter({ visible: true }).first().click();
    await expect(page.getByRole('menu')).toBeVisible();
    await back(page);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // сторінка знову приймає дотики
    await page.getByRole('button', { name: 'Надати доступ' }).click();
    await expect(page.getByRole('dialog', { name: 'Надати доступ' })).toBeVisible();
  });
});
