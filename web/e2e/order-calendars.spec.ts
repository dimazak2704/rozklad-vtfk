import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Календарі у спливних вікнах: сім рівних стовпців на всю ширину вікна, нічого не виїжджає за край, а на дотику день —
 * 44 px. На 320 px сім таких стовпців (308 px) не вміщаються у 286 px вікна: там день — рівно сьома його частина.
 */
test.describe.configure({ timeout: 90_000 });

const NOW = new Date('2026-11-09T08:05:00Z');
const LOAD = { timeout: 30_000 };

interface Calendar {
  name: string;
  path: string;
  open: (page: Page) => Promise<void>;
}

const CALENDARS: Calendar[] = [
  { name: 'робоча дата', path: '/admin/changes?date=2026-11-20', open: (page) => page.getByRole('button', { name: /Обрати дату$/ }).click(LOAD) },
  { name: 'тиждень розкладу', path: `/g/${encodeURIComponent('4КІ1')}?date=2026-11-20&view=day`, open: (page) => page.getByRole('button', { name: /Обрати тиждень$/ }).click(LOAD) },
  { name: 'дата замін', path: '/changes?date=2026-11-09', open: (page) => page.getByRole('button', { name: 'Інша дата' }).click(LOAD) },
  {
    name: 'поле дати',
    path: '/admin/orders?view=archive',
    open: async (page) => {
      await page.getByRole('button', { name: 'За датами' }).click(LOAD);
      await page.getByRole('button', { name: 'Вибрати в календарі' }).first().click();
    },
  },
];

/** Кнопки другого тижня й внутрішні межі вікна (без рамки й відступів). */
async function measure(popover: Locator) {
  return popover.evaluate((node) => {
    const style = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    const days = [...node.querySelectorAll('[role="gridcell"] button')].slice(7, 14).map((day) => day.getBoundingClientRect());
    const centers = days.map((day) => day.left + day.width / 2);
    return {
      overflow: node.scrollWidth - node.clientWidth,
      left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
      right: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
      centers,
      steps: centers.slice(1).map((center, index) => center - (centers[index] ?? 0)),
      width: Math.min(...days.map((day) => day.width)),
      height: Math.min(...days.map((day) => day.height)),
    };
  });
}

for (const calendar of CALENDARS) {
  test(`${calendar.name}: рівні стовпці на всю ширину вікна й дні для пальця`, async ({ page, isMobile }) => {
    await loginWithMockRoles(page, 'ADMIN');
    await page.clock.setFixedTime(NOW);
    for (const width of isMobile ? [320, 360, 390] : [1440]) {
      await page.setViewportSize({ width, height: 780 });
      await page.goto(calendar.path);
      await calendar.open(page);
      const popover = page.locator('[data-radix-popper-content-wrapper] > [role="dialog"]');
      await expect(popover.getByRole('gridcell').first()).toBeVisible(LOAD);
      // вікно зʼявляється з анімацією масштабу — міряємо, коли вона скінчилась
      await popover.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
      const box = await measure(popover);

      expect(box.overflow, `${width}: вікно гортається вбік`).toBeLessThanOrEqual(0);
      const column = (box.right - box.left) / 7;
      for (const step of box.steps) expect(Math.abs(step - column), `${width}: стовпець ${step}, а сьома частина вікна ${column}`).toBeLessThanOrEqual(1);
      expect(Math.abs((box.centers[0] ?? 0) - box.left - column / 2), `${width}: перший стовпець — від краю`).toBeLessThanOrEqual(1);
      if (isMobile) {
        const target = Math.min(44, column) - 0.2;
        expect(box.width, `${width}: ширина дня`).toBeGreaterThanOrEqual(target);
        expect(box.height, `${width}: висота дня`).toBeGreaterThanOrEqual(target);
      }
    }
  });
}
