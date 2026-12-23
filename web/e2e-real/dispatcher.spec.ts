import { execFileSync } from 'node:child_process';
import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  addDays,
  apiAs,
  expectSourceOrder,
  GATEWAY,
  getJson,
  login,
  pageAs,
  pattern,
  publicCatalog,
  publicMeta,
  SEED_ORDER,
  weekOf,
  type Lesson,
  type Schedule,
} from './support/real';

/**
 * Робота диспетчера і викладача на справжньому стенді (лише 1440 px: панель розрахована на великий екран).
 * Сценарій заміни створює дані: відсутність Кренціна на одну пару, заміну Непийводою, розпорядження.
 * Дату бере першу вільну попереду (без відсутностей Кренціна й без розпорядження), тож прогін можна
 * повторювати; чисті демо-дані — `scripts/dev-stack.sh reset-data --yes`, `up --no-build`, `seed`.
 */
test.describe.configure({ mode: 'serial' });

const ORDER_DAY = SEED_ORDER.date;

interface OrderPage {
  items: Array<{ id: string; number: number | null; date: string; status: string }>;
  total: number;
}
interface Option {
  kind: string;
  title: string;
  teacher: { id: string; shortName: string } | null;
}

let admin: APIRequestContext;
test.beforeAll(async () => {
  admin = await apiAs('ADMIN');
});
test.afterAll(async () => {
  await admin.dispose();
});

/**
 * Навчальний день попереду, коли в Кренціна є пара, а Непийвода може її замінити, і цього дня ще немає
 * ні відсутностей Кренціна, ні розпорядження (сценарій не залежить від попередніх прогонів).
 */
async function freeLesson(): Promise<{ date: string; lesson: Lesson; option: Option }> {
  const catalog = await publicCatalog(admin);
  const krentsin = catalog.teacher('Кренцін');
  const meta = await getJson<{ today: string; semester: { endsOn: string } }>(admin, '/api/public/meta');
  for (let date = addDays(meta.today, 7); date <= meta.semester.endsOn; date = addDays(date, 1)) {
    const schedule = await getJson<Schedule>(admin, `/api/public/schedule/teacher/${krentsin.id}?from=${date}&to=${date}`);
    const lessons = schedule.days.flatMap((day) => day.lessons).filter((l) => l.kind === 'REGULAR');
    if (lessons.length === 0) continue;
    const absences = await getJson<unknown[]>(admin, `/api/admin/absences?from=${date}&to=${date}&teacherId=${krentsin.id}`);
    const orders = await getJson<OrderPage>(admin, `/api/admin/orders?from=${date}&to=${date}`);
    if (absences.length > 0 || orders.total > 0) continue;
    for (const lesson of lessons) {
      const { options } = await getJson<{ options: Option[] }>(admin, `/api/admin/lessons/${lesson.id}/options`);
      const option = options.find((o) => o.kind === 'REPLACE_DISCIPLINE' && o.teacher?.shortName === 'Непийвода');
      if (option) return { date, lesson, option };
    }
  }
  throw new Error('До кінця семестру немає вільного дня для сценарію заміни: перезаповніть стенд (reset-data, seed)');
}

// стенд працює в типовому режимі NOTIFY: диспетчер призначає, викладачка відповідає «Підтверджую» в кабінеті
// (диспетчер бачить «Викладач підтвердив»)
test('відсутність → Непийводу призначено → вона відповідає «Підтверджую» в кабінеті → розпорядження → заміна на сайті', async ({ page, browser, baseURL }) => {
  const { date, lesson, option } = await freeLesson();
  const group = lesson.group.code;

  // 1. Диспетчер: нова відсутність Кренціна лише на цю пару
  await login(page, 'ADMIN', `/admin/changes?date=${date}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
  // «Додати відсутність» — під списком відсутніх (на широкому екрані «Нова відсутність» у «⋯» немає)
  await page.getByRole('button', { name: 'Додати відсутність' }).first().click();
  const form = page.getByRole('dialog', { name: 'Нова відсутність' });
  await form.getByRole('combobox', { name: 'Викладач' }).click();
  await page.getByPlaceholder('Прізвище, напр. «кренц»').fill('кренц');
  await page.getByRole('option', { name: 'Кренцін' }).click();
  await form.getByRole('radio', { name: 'Окремі пари' }).click();
  await form.getByRole('button', { name: new RegExp(`^${lesson.pair} пара`) }).click();
  await expect(form).toContainText(group);
  await form.getByRole('button', { name: 'Додати відсутність' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('heading', { level: 3, name: 'Кренцін' })).toBeVisible();

  // 2. Пара відкрита, серед варіантів «інша дисципліна групи» — пара Непийводи: вибір, потім дія
  const decision = page.getByRole('region', { name: 'Рішення щодо пари' });
  const options = page.getByRole('list', { name: 'Варіанти' });
  const more = page.getByRole('button', { name: /^Ще \d+ варіант/ });
  // поки варіанти їдуть, кнопки «Ще…» немає так само, як коли варіантів мало: спершу чекаємо список
  await expect(options).toBeVisible();
  if (await more.isVisible()) await more.click();
  await options.locator('button[aria-pressed]').filter({ hasText: option.title }).click();
  await options.getByRole('button', { name: 'Призначити', exact: true }).click();
  await expect(decision.getByText('Підтверджено', { exact: true }).first()).toBeVisible();

  // 3. Непийвода у своєму кабінеті бачить нову заміну і відповідає «Підтверджую»
  const teacher = await pageAs(browser, 'TEACHER2', baseURL ?? '', '/me');
  try {
    await expect(teacher.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
    const notice = teacher.getByRole('article', { name: new RegExp(`^Нова заміна: ${group}, .*${lesson.pair} пара$`) });
    await expect(notice).toBeVisible();
    // відповідь іде на сервер лише після вікна «Скасувати» (REPLY_UNDO_MS): вкладку не закриваємо, доки вона не пішла
    const replied = teacher.waitForResponse(
      (response) => response.request().method() === 'POST' && /\/api\/me\/changes\/[^/]+\/confirm$/.test(new URL(response.url()).pathname),
      { timeout: 20_000 },
    );
    await notice.getByRole('button', { name: 'Підтверджую' }).click();
    await expect(teacher.getByText(/^Підтверджено: /)).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect((await replied).ok()).toBe(true);
  } finally {
    await teacher.context().close();
  }

  // 4. У диспетчера відповідь видно сама (SSE), рядок у чернетці розпорядження
  await expect(decision.getByText('Викладач підтвердив')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('main').getByRole('link', { name: 'Розпорядження', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/admin/orders' && url.searchParams.get('date') === date);
  await expect(page.getByRole('heading', { level: 1, name: 'Розпорядження' })).toBeVisible();
  const draft = page.getByRole('article', { name: /\(чернетка\)$/ });
  await expect(draft.getByRole('row').filter({ hasText: group })).toContainText('Непийвода');

  // 5. Публікація з номером, який присвоїть сервер
  const publish = page.getByRole('button', { name: /^Опублікувати №\d+$/ });
  const label = (await publish.textContent()) ?? '';
  const number = /№(\d+)/.exec(label)?.[1];
  expect(number).toBeTruthy();
  await publish.click();
  const confirm = page.getByRole('dialog', { name: 'Опублікувати розпорядження?' });
  await confirm.getByRole('button', { name: `Опублікувати №${number}` }).click();
  await expect(page.getByText(`Розпорядження №${number} опубліковано`)).toBeVisible();

  // 6. Публічно: заміна в розпорядженні дня і в розкладі групи
  const visitor = await browser.newContext({ baseURL, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  try {
    const pub = await visitor.newPage();
    await pub.goto(`/changes?date=${date}`);
    await expectSourceOrder(pub, number ?? '');
    await expect(pub.getByRole('main')).toContainText('Непийвода');
    await expect(pub.getByRole('link', { name: new RegExp(`^${group}`) }).first()).toBeVisible();

    await pub.goto(`/g/${encodeURIComponent(group)}?view=day&date=${date}`);
    const cell = pub.getByRole('main').getByRole('button', { name: new RegExp(`(^|\\. )${lesson.pair} пара, `) }).filter({ hasText: 'Непийвода' });
    await expect(cell.first()).toHaveAccessibleName(
      new RegExp(`Заміна, замість: ${pattern(lesson.discipline.shortName)}, Кренцін`),
    );
  } finally {
    await visitor.close();
  }
});

test('відсутність на два дні: пари обох днів окремо, з датою від сервера', async ({ page }) => {
  const catalog = await publicCatalog(admin);
  const meta = await getJson<{ today: string; semester: { endsOn: string } }>(admin, '/api/public/meta');
  // понеділок через два тижні й далі, коли Стець має пари і в понеділок, і у вівторок, а відсутностей ще немає
  const teacher = catalog.teacher('Стець');
  let monday = addDays(meta.today, 14);
  while (new Date(`${monday}T12:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1);
  let found: { monday: string; tuesday: string } | null = null;
  for (; monday < meta.semester.endsOn && !found; monday = addDays(monday, 7)) {
    const tuesday = addDays(monday, 1);
    const week = await getJson<Schedule>(admin, `/api/public/schedule/teacher/${teacher.id}?from=${monday}&to=${tuesday}`);
    const busy = await getJson<unknown[]>(admin, `/api/admin/absences?from=${monday}&to=${tuesday}&teacherId=${teacher.id}`);
    if (week.days.every((day) => day.lessons.length > 0) && busy.length === 0) found = { monday, tuesday };
  }
  expect(found, 'вільні понеділок і вівторок Стеця до кінця семестру').toBeTruthy();
  const { monday: from, tuesday: to } = found ?? { monday: '', tuesday: '' };

  await login(page, 'ADMIN', `/admin/changes?date=${from}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
  // «Додати відсутність» — під списком відсутніх (на широкому екрані «Нова відсутність» у «⋯» немає)
  await page.getByRole('button', { name: 'Додати відсутність' }).first().click();
  const form = page.getByRole('dialog', { name: 'Нова відсутність' });
  await form.getByRole('combobox', { name: 'Викладач' }).click();
  await page.getByPlaceholder('Прізвище, напр. «кренц»').fill('стець');
  await page.getByRole('option', { name: 'Стець' }).click();
  // поле дати приймає «дд.мм.рррр», як його вводить диспетчер
  await form.getByRole('textbox', { name: /^По/ }).fill(to.split('-').reverse().join('.'));
  const created = page.waitForResponse((r) => r.url().endsWith('/api/admin/absences') && r.request().method() === 'POST');
  await form.getByRole('button', { name: 'Додати відсутність' }).click();
  const absence = (await (await created).json()) as { id: string };
  try {
    const affected = await getJson<Array<{ date: string }>>(admin, `/api/admin/absences/${absence.id}/affected`);
    expect(new Set(affected.map((item) => item.date))).toEqual(new Set([from, to]));

    await page.getByRole('radio', { name: 'Тиждень' }).click();
    // на 1440 px — три колонки: у списку відсутніх видно, що жодну пару ще не вирішено;
    // пари обох днів — під заголовками своїх дат
    await expect(page.getByRole('list', { name: 'Відсутні викладачі' }).getByRole('button', { name: /^Стець/ }))
      .toContainText(`вирішено 0 з ${affected.length}`);
    const section = page.getByRole('region', { name: /Стець/ });
    await expect(section.getByRole('heading', { level: 4 })).toHaveCount(2);
  } finally {
    // відсутність тестова: скасовуємо, щоб не лишати зачеплених пар на стенді
    const cancel = await admin.delete(`/api/admin/absences/${absence.id}`);
    expect(cancel.ok(), `скасування відсутності: ${cancel.status()}`).toBe(true);
  }
});

test('кабінет Кренціна: свої пари з сервера і Telegram лише тоді, коли бот працює', async ({ page }) => {
  const meta = await publicMeta(admin);
  const { id } = (await publicCatalog(admin)).teacher('Кренцін');
  const week = weekOf(meta.today);
  const own = await getJson<Schedule>(admin, `/api/public/schedule/teacher/${id}?from=${week.from}&to=${addDays(week.to, 14)}`);
  const busy = own.days.find((d) => d.lessons.length > 0);
  expect(busy, 'у Кренціна є пари цього чи двох наступних тижнів').toBeTruthy();
  const { date: day, lessons } = busy ?? { date: '', lessons: [] };

  await login(page, 'TEACHER', `/me?view=day&date=${day}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
  for (const lesson of lessons) {
    await expect(page.getByRole('main').getByRole('button', { name: new RegExp(`(^|\\. )${lesson.pair} пара, `) }).first()).toBeVisible();
  }
  const telegram = page.getByRole('region', { name: 'Telegram' });
  if (meta.features?.telegram) {
    // стенд з ботом (`dev-stack.sh up --telegram`), Кренцін його не підключав: кабінет пропонує підключення
    await expect(telegram.getByRole('button', { name: 'Підключити Telegram' })).toBeVisible();
  } else {
    // курсова: бота немає — і блоку Telegram у кабінеті теж
    await expect(telegram).toHaveCount(0);
  }
});

test('панель диспетчера на дату з розпорядженням №35', async ({ page }) => {
  const dashboard = await getJson<{ confirmed: number; absences: number }>(admin, `/api/admin/dashboard?date=${ORDER_DAY}`);
  await login(page, 'ADMIN', `/admin?date=${ORDER_DAY}`);
  // заголовок панелі — сам день («Понеділок, 19 жовтня»), а не назва сторінки
  await expect(page.getByRole('heading', { level: 1, name: /19 жовтня/ })).toBeVisible({ timeout: 30_000 });
  // 19.10.2026 — 8-й тиждень, знаменник
  await expect(page.getByRole('button', { name: /^Знаменник, 8.й тиждень\./ })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('№35');
  expect(dashboard.absences).toBeGreaterThan(0);
});

test('розпорядження №35 від 19.10.2026: аркуш з даними сервера і PDF для друку', async ({ page }) => {
  const orders = await getJson<OrderPage>(admin, `/api/admin/orders?from=${ORDER_DAY}&to=${ORDER_DAY}&status=PUBLISHED`);
  const published = orders.items.find((o) => o.number === 35);
  expect(published, 'на стенді є опубліковане розпорядження №35 (seed)').toBeTruthy();
  const order = await getJson<{ items: Array<{ groupCode: string; toTeacher: string | null }>; notes: string[]; signatoryName: string }>(
    admin,
    `/api/admin/orders/${published?.id}`,
  );

  await login(page, 'ADMIN', `/admin/orders?date=${ORDER_DAY}`);
  const sheet = page.getByRole('article', { name: /^Розпорядження №35 на 19\sжовтня 2026/ });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  await expect(sheet).toContainText('По коледжу про деякі зміни в розкладі занять');
  for (const item of order.items) await expect(sheet).toContainText(item.groupCode);
  for (const note of order.notes) await expect(sheet).toContainText(note.slice(0, 40));
  await expect(sheet).toContainText(order.signatoryName);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Завантажити PDF' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Розпорядження №35 від 19.10.2026.pdf');
  const stream = await file.createReadStream();
  const head = await new Promise<string>((resolve, reject) => {
    stream.once('data', (chunk) => resolve(chunk.toString('latin1', 0, 5)));
    stream.once('error', reject);
  });
  expect(head).toBe('%PDF-');
});

test('імпорт: завдання з сервера посторінково, відкривається звіт', async ({ page }) => {
  const jobs = await getJson<{ items: Array<{ fileName: string }>; total: number; size: number }>(admin, '/api/import/jobs?page=0&size=20');
  expect(jobs.total, 'на стенді є імпорт Excel-розкладу (seed)').toBeGreaterThan(0);

  await login(page, 'ADMIN', '/admin/import');
  const table = page.getByRole('table', { name: 'Завдання імпорту' });
  await expect(table.getByRole('row').filter({ hasText: jobs.items[0]?.fileName ?? '' }).first()).toBeVisible({ timeout: 30_000 });
  await expect(table.getByRole('row')).toHaveCount(Math.min(jobs.total, jobs.size) + 1);
  if (jobs.total > jobs.size) await expect(page.getByRole('navigation', { name: /Сторінки/ })).toBeVisible();

  await table.getByRole('row').filter({ hasText: 'schedule-2025-26.xlsx' }).first().click();
  await expect(page.getByRole('main')).toContainText('Застосовано');
});

test('планування: опублікована версія розкладу, генератор і навантаження відкриваються з даними', async ({ page }) => {
  const meta = await publicMeta(admin);
  const versions = await getJson<Array<{ id: string; name: string; status: string; effectiveFrom: string | null }>>(
    admin,
    `/api/admin/timetable/versions?semesterId=${meta.semester.id}`,
  );
  const published = versions.find((v) => v.status === 'PUBLISHED');
  expect(published, 'на стенді є опублікована версія (seed)').toBeTruthy();

  await login(page, 'ADMIN', '/admin/timetable');
  await expect(page.getByRole('heading', { level: 1, name: 'Базовий розклад' })).toBeVisible({ timeout: 30_000 });
  // сторінка починає з чернетки, над якою працюють, а без неї — з опублікованої
  const first = versions.find((v) => v.status === 'DRAFT') ?? published;
  await expect(page.getByRole('main')).toContainText(first?.name ?? '');
  // для опублікованої версії підпис каже, відколи вона діє чи почне діяти (кількість пар — лише в чернеток)
  await page.goto(`/admin/timetable?version=${published?.id}`);
  const from = published?.effectiveFrom;
  const acts = from ? `${from > meta.today ? 'почне діяти' : 'діє'} з ${from.split('-').reverse().join('.')}` : 'діє зараз';
  await expect(page.getByRole('main')).toContainText(published?.name ?? '');
  await expect(page.getByRole('main')).toContainText(`Опублікована, ${acts}`);

  await page.goto('/admin/generation');
  await expect(page.getByRole('heading', { level: 1, name: 'Генератор розкладу' })).toBeVisible();

  await page.goto('/admin/load');
  await expect(page.getByRole('heading', { level: 1, name: 'Навантаження' })).toBeVisible();
  await expect(page.getByRole('table').first().getByRole('row').nth(1)).toBeVisible();
});

test('налаштування: помилки перевірки від сервера показані біля полів українською', async ({ page }) => {
  const before = await getJson<Record<string, unknown>>(admin, '/api/admin/settings');
  await login(page, 'ADMIN', '/admin/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Налаштування' })).toBeVisible({ timeout: 30_000 });

  // форма не пропустить неправильні значення сама, тож підміняємо тіло запиту — відповідає справжній core
  await page.route('**/api/admin/settings', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    const body = { ...(route.request().postDataJSON() as Record<string, unknown>), confirmTimeoutMinutes: 2, signatoryPosition: ' ' };
    await route.continue({ postData: JSON.stringify(body) });
  });
  const position = page.getByRole('textbox', { name: 'Посада підписанта' });
  await position.fill(`${await position.inputValue()} `);
  await page.getByRole('button', { name: 'Зберегти' }).click();

  await expect(page.getByText('Від 5 до 1440 хвилин')).toBeVisible();
  await expect(page.getByText('Вкажіть посаду підписанта')).toBeVisible();
  await expect(page.getByText('Не вдалося зберегти налаштування')).toBeVisible();
  // нічого не збереглося
  expect(await getJson<Record<string, unknown>>(admin, '/api/admin/settings')).toEqual(before);
});

/**
 * Контейнер importer саме того стенду, з яким працює тест: проєкт Compose, чий gateway слухає порт GATEWAY.
 * На машині буває кілька стендів, і фіксована назва зупинила б (а потім запустила) чужий.
 */
function importerContainer(): string {
  const running = (...filters: string[]) =>
    execFileSync('docker', ['ps', ...filters.flatMap((filter) => ['--filter', filter]), '--format', '{{.Label "com.docker.compose.project"}} {{.Names}}'])
      .toString()
      .trim()
      .split('\n')
      .filter(Boolean);
  const gateways = running(`publish=${new URL(GATEWAY).port}`, 'label=com.docker.compose.service=gateway');
  expect(gateways, `один gateway на ${GATEWAY}`).toHaveLength(1);
  const project = gateways[0]?.split(' ')[0] ?? '';
  const importers = running(`label=com.docker.compose.project=${project}`, 'label=com.docker.compose.service=importer');
  expect(importers, `один importer у стенді ${project}`).toHaveLength(1);
  return importers[0]?.split(' ')[1] ?? '';
}

/**
 * Сервіс упав: importer зупинено на час тесту (docker stop), gateway відповідає 503, сторінка імпорту показує
 * помилку з повтором, а решта панелі працює. Лише з REAL_STOP_SERVICES=1: тест зупиняє контейнер стенду.
 */
test('importer зупинено: імпорт показує помилку сервера з повтором, панель працює', async ({ page }) => {
  test.skip(process.env.REAL_STOP_SERVICES !== '1', 'зупиняє контейнер importer: лише з REAL_STOP_SERVICES=1');
  test.setTimeout(240_000);
  const container = process.env.REAL_IMPORTER_CONTAINER || importerContainer();
  await login(page, 'ADMIN', '/admin');
  await expect(page.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeVisible({ timeout: 30_000 });

  execFileSync('docker', ['stop', container], { stdio: 'ignore' });
  try {
    const failed = page.waitForResponse((r) => r.url().includes('/api/import/jobs') && r.status() === 503);
    await page.goto('/admin/import');
    expect((await failed).status()).toBe(503);
    // після повторів запиту (5xx повторюються двічі) — помилка в таблиці завдань з кнопкою повтору
    const table = page.getByRole('table', { name: 'Завдання імпорту' });
    await expect(table.getByRole('alert')).toContainText('Сервіс тимчасово недоступний', { timeout: 30_000 });
    await expect(table.getByRole('alert')).toContainText('Спробуйте ще раз за хвилину.');
    await expect(table.getByRole('button', { name: /Спробувати ще раз/ })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Імпорт' })).toBeVisible();
  } finally {
    execFileSync('docker', ['start', container], { stdio: 'ignore' });
  }
  // сервіс повернувся — «Спробувати ще раз» завантажує список
  await expect
    .poll(() => execFileSync('docker', ['inspect', '-f', '{{.State.Health.Status}}', container]).toString().trim(), { timeout: 180_000 })
    .toBe('healthy');
  await page.getByRole('table', { name: 'Завдання імпорту' }).getByRole('button', { name: /Спробувати ще раз/ }).click();
  await expect(page.getByRole('table', { name: 'Завдання імпорту' }).getByRole('row').filter({ hasText: 'schedule-2025-26.xlsx' }).first()).toBeVisible();
});

test('без мережі: «Заміни» диспетчера на новий день — стан «немає звʼязку»', async ({ page, context }) => {
  await login(page, 'ADMIN', '/admin/changes');
  await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Додати відсутність' }).first()).toBeVisible({ timeout: 30_000 });

  await context.setOffline(true);
  try {
    await page.getByRole('button', { name: 'Наступний день' }).first().click();
    await expect(page.getByText('Немає звʼязку з сервером')).toBeVisible({ timeout: 30_000 });
  } finally {
    await context.setOffline(false);
  }
});
