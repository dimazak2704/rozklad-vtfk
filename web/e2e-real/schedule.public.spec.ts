import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  addDays,
  apiAs,
  dateRange,
  dayMonth,
  expectedParity,
  expectedWeekNumber,
  expectNoHorizontalScroll,
  expectSourceOrder,
  GATEWAY,
  getJson,
  isWeekday,
  login,
  PARITY_LABEL,
  pattern,
  publicCatalog,
  publicMeta,
  publishedDays,
  SEED_ORDER,
  weekOf,
  type Day,
  type Lesson,
  type PublicGroup,
  type Schedule,
} from './support/real';

/**
 * Публічний розклад на справжніх даних (Excel-розклад коледжу, розпорядження сіду). Гість бачить заміни лише за
 * останні дні, а годинник стенду буває переведений, тож тиждень і розпорядження тест бере з публічного API того
 * самого стенду — так перевіряється і сторінка, і те, що вона показує саме відповідь сервера, а не мок. Тиждень
 * розпорядження №35 (19.10.2026) перевіряємо очима персоналу: йому архів відкрито будь-якого дня.
 * Ширини: 1440, 768, 375 (проєкти конфігурації).
 */

let api: APIRequestContext;
test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: GATEWAY });
});
test.afterAll(async () => {
  await api.dispose();
});

/**
 * Кнопка пари: доступна назва — видимий текст клітинки, а за ним «N пара, 08:30–09:30. Назва дисципліни, …»
 * і, для заміненої пари, «Заміна, замість: СТП, Кренцін».
 */
function lessonButtons(scope: Page | Locator, lesson: Lesson, tail = ''): Locator {
  const time = lesson.startsAt ? `, ${pattern(lesson.startsAt)}` : '';
  const name = pattern((lesson.discipline.name || lesson.discipline.shortName).replace(/\.$/, ''));
  return scope.getByRole('button', { name: new RegExp(`(^|\\. )${lesson.pair} пара${time}[^.]*\\. ${name}${tail}`) });
}

/** Скільки разів кожна пара (номер + дисципліна) зустрічається в днях — стільки ж кнопок має бути на екрані. */
function expectedCounts(days: Day[]): Map<string, { lesson: Lesson; count: number }> {
  const counts = new Map<string, { lesson: Lesson; count: number }>();
  for (const lesson of days.flatMap((day) => day.lessons)) {
    const key = `${lesson.pair}|${lesson.startsAt}|${lesson.discipline.name || lesson.discipline.shortName}`;
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { lesson, count: 1 });
  }
  return counts;
}

async function expectLessons(scope: Page | Locator, days: Day[]): Promise<void> {
  const counts = expectedCounts(days);
  expect(counts.size, 'у розкладі на стенді мають бути пари').toBeGreaterThan(0);
  for (const { lesson, count } of counts.values()) {
    await expect(lessonButtons(scope, lesson), `${lesson.pair} пара ${lesson.discipline.shortName}`).toHaveCount(count);
  }
}

const parityMark = (page: Page, parity: 'NUMERATOR' | 'DENOMINATOR') =>
  page.getByRole('main').getByRole('button', { name: new RegExp(`^${PARITY_LABEL[parity]}\\. `) });

/** Скільки змін рахує рядок «N замін на тижні»: блок пар — одна, пара, звільнена перенесенням, — теж зміна. */
function changesIn(days: Day[]): number {
  const blocks = new Set<string>();
  let count = 0;
  for (const day of days) {
    const occupied = new Set(day.lessons.map((lesson) => lesson.pair));
    for (const lesson of day.lessons) {
      if (lesson.kind === 'BLOCK') blocks.add(`${day.date}|${lesson.changeId}|${lesson.subgroup}`);
      else if (lesson.kind !== 'REGULAR') count += 1;
      const from = lesson.kind === 'MOVED' ? lesson.original?.pair : null;
      if (from && !occupied.has(from)) count += 1;
    }
  }
  return count + blocks.size;
}

const isSubstituted = (lesson: Lesson) => lesson.kind === 'SUBSTITUTED';

/**
 * Група і день відкритого гостю розпорядження, де пару проводить інший викладач або з іншої дисципліни:
 * 4КІ1, якщо в неї такі є, інакше будь-яка група з розпорядження.
 */
async function substitutedDay(): Promise<{ group: PublicGroup; date: string }> {
  const catalog = await publicCatalog(api);
  const candidates = (await publishedDays(api)).flatMap(({ date, changes }) => changes.groups.map(({ group }) => ({ code: group.code, date })));
  candidates.sort((a, b) => Number(b.code === '4КІ1') - Number(a.code === '4КІ1'));
  for (const { code, date } of candidates) {
    const group = catalog.group(code);
    const schedule = await getJson<Schedule>(api, `/api/public/schedule/group/${group.id}?from=${date}&to=${date}`);
    if (schedule.days.some((day) => day.lessons.some(isSubstituted))) return { group, date };
  }
  throw new Error('У відкритих гостю розпорядженнях немає жодної заміни: перезаповніть стенд (reset-data, seed)');
}

/** Відкритий на сторінці тиждень групи: парність, усі пари сервера, заміни позначено й полічено. */
async function expectWeek(page: Page, group: PublicGroup, date: string, schedule: Schedule): Promise<void> {
  const week = weekOf(date);
  const parity = expectedParity(date);
  expect(schedule.days.map((d) => d.parity)).toEqual(Array(5).fill(parity));
  await expect(parityMark(page, parity)).toBeVisible();

  let scope: Locator = page.getByRole('main');
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    // широкий екран — сітка
    scope = page.getByRole('table', {
      name: new RegExp(`^Розклад: ${pattern(group.code)} на ${pattern(dateRange(week))}, тиждень — ${PARITY_LABEL[parity].toLowerCase()}$`),
    });
    await expect(scope).toBeVisible();
    await expectLessons(scope, schedule.days);
  } else {
    // вужчий — дні списком: пари кожного дня під його заголовком
    await expect(page.getByRole('radio', { name: 'Тиждень' })).toBeChecked();
    for (const day of schedule.days.filter((d) => d.lessons.length > 0)) {
      await expectLessons(page.getByRole('region', { name: new RegExp(`, ${pattern(dayMonth(day.date))}$`) }), [day]);
    }
  }

  // кожна заміна в клітинці позначена і каже, кого й що замінено
  const substituted = schedule.days.flatMap((d) => d.lessons).filter(isSubstituted);
  expect(substituted.length, `у ${group.code} цього тижня є заміни з розпорядження`).toBeGreaterThan(0);
  for (const lesson of substituted) {
    const before = [lesson.original?.discipline?.shortName, lesson.original?.teacher?.shortName].filter((text) => text !== undefined);
    const cell = lessonButtons(scope, lesson, `.*Заміна, замість: ${before.map((text) => pattern(text)).join('[^,]*, ')}`).first();
    await expect(cell).toBeVisible();
    await expect(cell).toContainText(/^Заміна/);
    await expect(cell).toContainText(lesson.teacher?.shortName ?? '');
  }
  // і рядком під заголовком: скільки їх на тижні
  await expect(page.getByRole('button', { name: new RegExp(`^${changesIn(schedule.days)} (заміна|заміни|замін) (цього тижня|на тижні)$`) })).toBeVisible();
  await expectNoHorizontalScroll(page);
}

/** День, з якого сторінка групи починає: найближчий навчальний, а після останнього дзвінка — вже наступний. */
async function homeDate(): Promise<string> {
  const meta = await publicMeta(api);
  if (!isWeekday(meta.today)) return addDays(weekOf(meta.today).from, 7);
  const { slots } = await getJson<{ slots: Array<{ endsAt: string }> }>(api, `/api/public/bells?date=${meta.today}`);
  const clock = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(meta.now));
  const last = slots.at(-1)?.endsAt;
  return meta.studyDay && last && clock >= last && meta.nextStudyDay ? meta.nextStudyDay.date : meta.today;
}

/** Найближчий від понеділка цього тижня день, коли у викладача чи в аудиторії є пари. */
async function busyDay(kind: 'teacher' | 'room', id: string): Promise<Day> {
  const meta = await publicMeta(api);
  for (let { from, to } = weekOf(meta.today); from <= meta.semester.endsOn; from = addDays(from, 7), to = addDays(to, 7)) {
    const { days } = await getJson<Schedule>(api, `/api/public/schedule/${kind}/${id}?from=${from}&to=${to}`);
    const day = days.find((d) => d.lessons.length > 0);
    if (day) return day;
  }
  throw new Error('До кінця семестру немає жодної пари: перезаповніть стенд (reset-data, seed)');
}

async function openSchedule(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
}

test('пошук «4КІ1» на головній веде до розкладу групи з парами з Excel', async ({ page }) => {
  const catalog = await publicCatalog(api);
  const group = catalog.group('4КІ1');
  await page.goto('/');
  const search = page.getByRole('combobox', { name: /Знайти розклад/ });
  await search.fill('4КІ1');
  await page.getByRole('option', { name: /^4КІ1/ }).first().click();
  await expect(page).toHaveURL(/\/g\/4%D0%9A%D0%861/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^4КІ1\s*—\s*розклад групи/);

  // тиждень за замовчуванням — найближчий навчальний (після останнього дзвінка — вже наступного дня)
  const meta = await publicMeta(api);
  const home = await homeDate();
  const shown = weekOf(new URL(page.url()).searchParams.get('date') ?? home);
  expect(shown).toEqual(weekOf(home));
  if (page.viewportSize()?.width !== 375) {
    await expect(page.getByRole('button', { name: new RegExp(`^${pattern(dateRange(shown))}(, цей тиждень)?\\. Обрати тиждень$`) })).toBeVisible();
  }
  // парність — як у сервера; пари тижня — теж (коли 4КІ1 на практиці чи зборах, сторінка каже, що пар немає)
  const schedule = await getJson<Schedule>(api, `/api/public/schedule/group/${group.id}?from=${shown.from}&to=${shown.to}`);
  const parity = schedule.days[0]?.parity;
  if (shown.to <= meta.semester.endsOn) expect(parity).toBe(expectedParity(shown.from));
  if (parity === 'NUMERATOR' || parity === 'DENOMINATOR') await expect(parityMark(page, parity)).toBeVisible();
  await page.getByRole('radiogroup', { name: 'Подання розкладу' }).getByRole('radio', { name: 'Тиждень' }).click();
  if (schedule.days.some((day) => day.lessons.length > 0)) await expectLessons(page.getByRole('main'), schedule.days);
  else await expect(page.getByRole('main')).toContainText(/пар немає|занять немає/);
  await expectNoHorizontalScroll(page);
});

test('тиждень з опублікованими замінами: парність, усі пари сервера, заміни позначено', async ({ page }) => {
  const { group, date } = await substitutedDay();
  const week = weekOf(date);
  const schedule = await getJson<Schedule>(api, `/api/public/schedule/group/${group.id}?from=${week.from}&to=${week.to}`);
  await openSchedule(page, `/g/${encodeURIComponent(group.code)}?view=week&date=${date}`);
  await expectWeek(page, group, date, schedule);
});

test('тиждень 19.10.2026 для персоналу: знаменник, усі пари й заміни розпорядження №35', async ({ page }) => {
  const staff = await apiAs('TEACHER');
  const group = (await publicCatalog(api)).group('4КІ1');
  const week = weekOf(SEED_ORDER.date);
  const schedule = await getJson<Schedule>(staff, `/api/public/schedule/group/${group.id}?from=${week.from}&to=${week.to}`);
  await staff.dispose();
  expect(expectedParity(SEED_ORDER.date)).toBe(SEED_ORDER.parity);
  await login(page, 'TEACHER', `/g/${encodeURIComponent(group.code)}?view=week&date=${SEED_ORDER.date}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^4КІ1\s*—\s*розклад групи/, { timeout: 30_000 });
  await expectWeek(page, group, SEED_ORDER.date, schedule);
  // взаємна заміна СТП ↔ НДЕКС: у сітці видно Кренціна
  await expect(page.getByRole('main').getByRole('button', { name: /Заміна.*Кренцін/ }).first()).toBeVisible();
});

test('день із замінами списком: ті самі пари, що віддає сервер', async ({ page }) => {
  const { group, date } = await substitutedDay();
  const schedule = await getJson<Schedule>(api, `/api/public/schedule/group/${group.id}?from=${date}&to=${date}`);

  await openSchedule(page, `/g/${encodeURIComponent(group.code)}?view=day&date=${date}`);
  await expect(page.getByRole('radiogroup', { name: 'День тижня' })).toBeVisible();
  await expect(parityMark(page, expectedParity(date))).toBeVisible();
  await expectLessons(page.getByRole('main'), schedule.days);
  await expectNoHorizontalScroll(page);
});

test('розклад викладача Кренціна і аудиторії 301', async ({ page }) => {
  const catalog = await publicCatalog(api);
  const teacher = catalog.teacher('Кренцін');
  const room = catalog.room('301');

  const mine = await busyDay('teacher', teacher.id);
  await openSchedule(page, `/t/${teacher.id}?view=day&date=${mine.date}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Кренцін');
  await expectLessons(page.getByRole('main'), [mine]);
  await expectNoHorizontalScroll(page);

  const busy = await busyDay('room', room.id);
  await openSchedule(page, `/r/${room.id}?view=day&date=${busy.date}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('301');
  await expectLessons(page.getByRole('main'), [busy]);
  await expectNoHorizontalScroll(page);
});

test('про сайт: парність і номер цього тижня', async ({ page }) => {
  const { today } = await publicMeta(api);
  await openSchedule(page, '/about');
  // сторінка групи каже лише парність, номер тижня гість бачить тут
  const label = new RegExp(`^${PARITY_LABEL[expectedParity(today)]}, ${expectedWeekNumber(today)}-й тиждень\\. `);
  await expect(page.getByRole('main').getByRole('button', { name: label })).toBeVisible();
});

test('спортзал: скільки груп приймає одночасно', async ({ page }) => {
  const catalog = await publicCatalog(api);
  const gym = catalog.room('с.з.');
  expect(gym.maxParallel).toBeGreaterThan(1);
  await openSchedule(page, `/r/${gym.id}`);
  await expect(page.getByRole('main')).toContainText(`до ${gym.maxParallel} груп одночасно`);
});

test('дзвінки: профіль і час пар з сервера', async ({ page }) => {
  const week = weekOf((await publicMeta(api)).today);
  const bells = (date: string) =>
    getJson<{ profile: { name: string }; slots: Array<{ pair: number; startsAt: string; endsAt: string }> }>(api, `/api/public/bells?date=${date}`);
  const monday = await bells(week.from);
  const friday = await bells(week.to);
  expect(monday.slots.length).toBeGreaterThan(0);
  await openSchedule(page, '/bells');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Дзвінки');
  const table = page.getByRole('table', { name: `Дзвінки: ${monday.profile.name}` });
  // перша колонка — понеділок, остання — пʼятниця (з іншим часом, якщо він у профілі інший)
  for (const [slots, column] of [[monday.slots, 'first'], [friday.slots, 'last']] as const) {
    for (const slot of slots) {
      const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: String(slot.pair), exact: true }) });
      const time = row.getByRole('cell')[column]().getByText(`${slot.startsAt}–${slot.endsAt}`);
      await expect(time).toBeVisible();
    }
  }
  await expectNoHorizontalScroll(page);
});

test('заміни на день з розпорядженням: номер, групи й файли документа', async ({ page }) => {
  const [published] = await publishedDays(api);
  if (!published?.changes.order) throw new Error('немає відкритого розпорядження');
  const { date, changes } = published;
  const { id, number } = published.changes.order;
  const total = changes.groups.flatMap((g) => g.items).filter((item) => item.rowType !== 'AS_SCHEDULED').length;

  await openSchedule(page, `/changes?date=${date}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(new RegExp(`Заміни на .*, ${pattern(dayMonth(date))}$`));
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText(
    new RegExp(`(^|\\s)${total}\\s(зміна|зміни|змін) у ${changes.groups.length}\\s(групі|групах)$`),
  );
  // код групи — посилання на її день, під ним — усі її рядки
  for (const { group, items } of changes.groups) {
    await expect(page.getByRole('link', { name: new RegExp(`^${pattern(group.code)}: розклад на цей день$`) })).toBeVisible();
    await expect(page.getByRole('main').getByRole('button', { name: new RegExp(`, ${pattern(group.code)}$`) })).toHaveCount(items.length);
  }
  // номер розпорядження — у картці «Джерело»
  await expectSourceOrder(page, number);

  // PDF і PNG розпорядження відкриваються без входу
  await page.getByRole('main').getByRole('button', { name: 'Ще дії' }).click();
  for (const [format, label] of [['pdf', 'PDF'], ['png', 'зображення']] as const) {
    const href = await page.getByRole('menuitem', { name: `Розпорядження №${number} — ${label}`, exact: true }).getAttribute('href');
    expect(href).toContain(`/api/documents/orders/${id}.${format}`);
    const file = await page.request.get(href ?? '');
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toContain(format === 'pdf' ? 'application/pdf' : 'image/png');
  }
  await page.keyboard.press('Escape');
  await expectNoHorizontalScroll(page);
});
