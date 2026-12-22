/**
 * Сповіщення (sonner) стоять унизу праворуч — там само, де липкі панелі «Є незбережені зміни» з кнопками
 * «Зберегти» і «Скасувати». Сповіщення про помилку накривало ці кнопки, а наведення на нього ще й
 * зупиняло його таймер, тож після помилки зберегти вдруге було нічим.
 *
 * Панель реєструється як «перешкода» через callback-ref `toastClearanceRef`; поки вона на сторінці,
 * змінна `--toast-clearance` на `<html>` дорівнює її висоті з проміжком, і `Toaster` піднімає
 * сповіщення над нею. Прихована панель (`display: none`, висота 0) місця не займає.
 */

export const TOAST_CLEARANCE_VAR = '--toast-clearance';

/** Проміжок між панеллю і сповіщенням, px. */
const GAP = 8;

const bars = new Set<HTMLElement>();
let observer: ResizeObserver | null = null;

function update(): void {
  let clearance = 0;
  for (const bar of bars) {
    const height = bar.offsetHeight;
    if (height > 0) clearance = Math.max(clearance, height + GAP);
  }
  const root = document.documentElement.style;
  if (clearance > 0) root.setProperty(TOAST_CLEARANCE_VAR, `${clearance}px`);
  else root.removeProperty(TOAST_CLEARANCE_VAR);
}

/** Callback-ref для липкої панелі дій унизу сторінки: сповіщення стануть над нею, доки вона на сторінці. */
export function toastClearanceRef(element: HTMLElement | null): (() => void) | undefined {
  if (!element || typeof document === 'undefined') return undefined;
  bars.add(element);
  if (typeof ResizeObserver !== 'undefined') {
    observer ??= new ResizeObserver(update);
    observer.observe(element);
  }
  update();
  return () => {
    bars.delete(element);
    observer?.unobserve(element);
    update();
  };
}

/*
 * Діалоги й шторки: їхні кнопки теж унизу, а сповіщення стоїть над затемненням. Тут потрібна не висота панелі, а
 * відстань від низу вікна, бо діалог стоїть по центру. `--toast-modal-clearance` тримає її, поки діалог відкрито.
 */

export const TOAST_MODAL_VAR = '--toast-modal-clearance';

/** Місце під сповіщення з кількома рядками опису разом із відступами: стільки вільного поруч із вікном — і воно не заважає. */
const TOAST_ROOM = 160;
/** Ширина сповіщення з відступом від правого краю на широкому екрані (`--width` у Toaster, 26rem + 16px). */
const TOAST_SPAN = 432;

interface Box {
  top: number;
  bottom: number;
  right: number;
}

/** Місце елемента у вікні без перетворень: поки діалог виїжджає, getBoundingClientRect ще показує його за краєм. */
function layoutBox(element: HTMLElement): Box {
  let top = 0;
  let left = 0;
  for (let node: HTMLElement | null = element; node; node = node.offsetParent as HTMLElement | null) {
    top += node.offsetTop;
    left += node.offsetLeft;
  }
  return { top, bottom: top + element.offsetHeight, right: left + element.offsetWidth };
}

/**
 * На скільки підняти сповіщення від низу вікна, щоб воно не накрило кнопок діалогу (`footer`), px; 0 — не заважає.
 * Невисоку шторку сповіщення обходить зверху цілком, над високою стає над самим рядом кнопок.
 */
export function modalClearance(dialog: Box, footer: Box, viewport: { width: number; height: number }): number {
  if (dialog.right <= viewport.width - TOAST_SPAN || viewport.height - dialog.bottom >= TOAST_ROOM) return 0;
  return Math.max(0, viewport.height - (dialog.top >= TOAST_ROOM ? dialog.top : footer.top));
}

/** Ряди кнопок відкритих вікон; зважаємо на верхнє — підтвердження буває відкрите поверх форми. */
const footers: HTMLElement[] = [];
let modalObserver: ResizeObserver | null = null;

function updateModal(): void {
  const footer = footers.at(-1);
  const dialog = footer?.parentElement;
  const clearance =
    footer && dialog ? modalClearance(layoutBox(dialog), layoutBox(footer), { width: window.innerWidth, height: window.innerHeight }) : 0;
  const root = document.documentElement.style;
  if (clearance > 0) root.setProperty(TOAST_MODAL_VAR, `${Math.ceil(clearance)}px`);
  else root.removeProperty(TOAST_MODAL_VAR);
}

/** Callback-ref для ряду кнопок діалогу чи шторки (прямий нащадок вікна): доки вони на екрані, сповіщення їх не накриває. */
export function toastModalRef(footer: HTMLElement | null): (() => void) | undefined {
  const dialog = footer?.parentElement;
  if (!footer || !dialog) return undefined;
  // вікно росте разом із вмістом, і ряд кнопок зсувається, хоч його власна висота та сама: стежимо за обома
  const observed = [footer, dialog];
  if (typeof ResizeObserver !== 'undefined') {
    modalObserver ??= new ResizeObserver(updateModal);
    for (const element of observed) modalObserver.observe(element);
  }
  if (footers.length === 0) window.addEventListener('resize', updateModal);
  footers.push(footer);
  updateModal();
  return () => {
    footers.splice(footers.indexOf(footer), 1);
    for (const element of observed) modalObserver?.unobserve(element);
    if (footers.length === 0) window.removeEventListener('resize', updateModal);
    updateModal();
  };
}

/*
 * Зворотний бік тієї самої задачі: сповіщення не мають накривати і кінець сторінки. На генераторі після
 * «Зупинити» картка внизу праворуч лягала на блок «Що лишилось», і прокрутити його вище було нікуди.
 *
 * `toastReserveRef` вішається на контейнер сповіщень (`Toaster`): поки є хоч одне сповіщення,
 * змінна `--toast-reserve` на `<html>` дорівнює смузі від низу вікна до верху передньої картки з проміжком.
 * Сторінка з результатами додає собі `pb-(--toast-reserve)` — і останній блок можна підняти над карткою.
 * Без сповіщень змінної немає, тож відступ зникає.
 */

export const TOAST_RESERVE_VAR = '--toast-reserve';

/** Проміжок над карткою; вміщує й «хвіст» другої картки в згорнутому стосі (sonner зсуває її на 14 px). */
const RESERVE_GAP = 24;

/** Висота смуги, яку займають сповіщення знизу вікна, px; 0 — сповіщень немає. */
export function toastReserve(list: HTMLElement | null, viewportHeight: number): number {
  if (!list) return 0;
  const front = Number.parseFloat(list.style.getPropertyValue('--front-toast-height'));
  if (!(front > 0)) return 0;
  // список стоїть fixed над низом вікна (відступ, нижня навігація, липка панель) — це теж зайнято
  const below = Math.max(0, viewportHeight - list.getBoundingClientRect().bottom);
  return Math.ceil(below + front + RESERVE_GAP);
}

function updateReserve(container: HTMLElement): void {
  // window.innerHeight змушує браузер одразу перерахувати розкладку всієї сторінки: без сповіщень (так майже
  // завжди, зокрема під час першого малювання) його не читаємо
  const list = container.querySelector<HTMLElement>('[data-sonner-toaster]');
  const reserve = list ? toastReserve(list, window.innerHeight) : 0;
  const root = document.documentElement.style;
  if (reserve > 0) root.setProperty(TOAST_RESERVE_VAR, `${reserve}px`);
  else root.removeProperty(TOAST_RESERVE_VAR);
}

/** Callback-ref для контейнера сповіщень: стежить за їхньою висотою і тримає `--toast-reserve` актуальною. */
export function toastReserveRef(container: HTMLElement | null): (() => void) | undefined {
  if (!container || typeof document === 'undefined') return undefined;
  const update = () => updateReserve(container);
  // sonner пише висоту передньої картки в style списку, а сам список зникає разом з останнім сповіщенням
  const observer = new MutationObserver(update);
  observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  window.addEventListener('resize', update);
  update();
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', update);
    document.documentElement.style.removeProperty(TOAST_RESERVE_VAR);
  };
}
