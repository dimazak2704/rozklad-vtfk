/**
 * Стан сторінки розкладу в адресі (UI.md §3: посиланням можна поділитися):
 * `?date=2026-11-09&view=week&sub=1` — день, подання і підгрупа.
 */
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useBells, usePublicMeta } from '@/api/meta';
import type { BellSlotDto, IsoDate } from '@/api/types';
import { pairStatus } from '@/lib/bells';
import { addDays, formatDateRange, isIsoDate, kyivClock, nearestStudyDay, shiftStudyDay, startOfWeek, todayInKyiv, type KyivClock } from '@/lib/date';
import { parseSubgroup, storedSubgroup, storeSubgroup } from '@/lib/subgroup';

export type ScheduleView = 'day' | 'week';

/** Остання явно обрана людиною подача — наступного разу відкриваємо саме її. */
export const VIEW_STORAGE_KEY = 'rozklad.scheduleView';

export function parseView(raw: string | null | undefined): ScheduleView | null {
  return raw === 'day' || raw === 'week' ? raw : null;
}

/** День на екрані: з адреси або `home` (сьогодні, а після останнього дзвінка — наступний навчальний); вихідні — найближчий понеділок. */
export function resolveScheduleDate(raw: string | null | undefined, today: IsoDate, home: IsoDate = nearestStudyDay(today)): IsoDate {
  return isIsoDate(raw) ? nearestStudyDay(raw) : home;
}

/**
 * Найближчий навчальний день від сьогодні: вихідні → понеділок, а після останнього дзвінка навчального дня — уже
 * наступний навчальний (`next`: з meta, бо сервер знає свята; без неї — наступний будній). Так само, як головна
 * (useHomeDay): увечері в пʼятницю «3КІ2 на понеділок» на головній відкриває саме понеділок, а не минулу пʼятницю.
 */
export function resolveHomeDate(today: IsoDate, slots: readonly BellSlotDto[] | null | undefined, clock: KyivClock, next?: IsoDate | null): IsoDate {
  const nearest = nearestStudyDay(today);
  if (nearest !== today || !slots || slots.length === 0 || clock.date !== today) return nearest;
  return pairStatus(slots, clock.minutes + clock.seconds / 60).kind === 'after-day' ? (next ?? shiftStudyDay(today, 1)) : nearest;
}

export interface HomeDateState {
  date: IsoDate;
  /** День уже визначено: meta й дзвінки на сьогодні прийшли (або без них не обійтися — збій чи вихідний). */
  settled: boolean;
}

/**
 * День, з якого починають сторінки розкладу й «Вільні аудиторії», коли дати в адресі немає (`resolveHomeDate`).
 * Без живого годинника: день вирішується, коли приходять meta й дзвінки, і посеред перегляду не перескакує на
 * наступний тиждень разом з останнім дзвінком (лише з новою датою чи новими дзвінками). `enabled: false` — як
 * раніше, лише вихідні → понеділок.
 */
export function useHomeDate(today: IsoDate, enabled = true): HomeDateState {
  const meta = usePublicMeta();
  // дзвінки питаємо лише на навчальний день, який meta вважає сьогоднішнім: інший «сьогодні» (годинник ще не
  // звірено з сервером) чи свято — без переходу
  const studyToday = enabled && meta.data?.studyDay === true && meta.data.today === today;
  const bells = useBells(studyToday ? today : null);
  const slots = bells.data?.slots;
  const next = meta.data?.nextStudyDay?.date ?? null;
  const date = useMemo(
    () => (studyToday ? resolveHomeDate(today, slots, kyivClock(), next) : nearestStudyDay(today)),
    [studyToday, today, slots, next],
  );
  const settled = !enabled || meta.isError || (meta.isSuccess && (!studyToday || !bells.isPending));
  return { date, settled };
}

/** Навчальний тиждень дати: понеділок–пʼятниця. */
export function studyWeek(date: IsoDate): { from: IsoDate; to: IsoDate } {
  const from = startOfWeek(date);
  return { from, to: addDays(from, 4) };
}

function storedView(): ScheduleView | null {
  try {
    return parseView(window.localStorage.getItem(VIEW_STORAGE_KEY));
  } catch {
    // сховище вимкнене налаштуваннями браузера
    return null;
  }
}

/** Подання без вибору людини: на широкому екрані тиждень сіткою, на телефоні — сьогоднішній день. */
function widthView(): ScheduleView {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches ? 'week' : 'day';
}

/** Подання сторінки без вибору в адресі: останнє обране людиною, а без нього — за шириною. */
export function defaultView(): ScheduleView {
  return storedView() ?? widthView();
}

/**
 * Рядок запиту посилання, яким діляться: день і подання з екрана, коли вони не типові. Типове подання — за шириною:
 * власний запамʼятований вибір людини в отримувача не діє. Обране в адресі подання лишаємо, бо екран у нього може
 * бути іншої ширини. Підгрупу не пишемо: в отримувача може бути інша.
 */
export function shareSearch({ date, homeDate, view }: Pick<ScheduleParams, 'date' | 'homeDate' | 'view'>, search: string): string {
  const out = new URLSearchParams();
  if (view !== widthView() || new URLSearchParams(search).has('view')) out.set('view', view);
  if (date !== homeDate) out.set('date', date);
  const text = out.toString();
  return text ? `?${text}` : '';
}

export interface ScheduleParamsOptions {
  /**
   * Запамʼятовувати підгрупу для цієї групи (id): наступного разу розклад відкриється вже з нею.
   * Підгрупа з адреси (посилання від одногрупника) важливіша за запамʼятовану.
   */
  rememberSubgroupFor?: string;
  /**
   * Після останнього дзвінка без дати в адресі відкривати вже наступний навчальний день (`useHomeDate`), як головна.
   * Публічні сторінки розкладу — так; без опції — сьогодні до півночі.
   */
  nextDayAfterLastBell?: boolean;
}

export interface ScheduleParams {
  /** День на екрані (завжди навчальний: пн–пт). */
  date: IsoDate;
  /** Сьогодні за Києвом. */
  today: IsoDate;
  /**
   * Найближчий навчальний день від сьогодні (для «Сьогодні» у вихідні; з `nextDayAfterLastBell` після останнього
   * дзвінка — наступний навчальний). Це й день сторінки без дати в адресі.
   */
  homeDate: IsoDate;
  view: ScheduleView;
  /** Підгрупа (лише для групи) або null — уся група. */
  subgroup: number | null;
  week: { from: IsoDate; to: IsoDate };
  setDate: (date: IsoDate) => void;
  setView: (view: ScheduleView) => void;
  setSubgroup: (subgroup: number | null) => void;
}

/** «Цей тиждень» за календарем. Увечері в пʼятницю й у вихідні сторінка відкриває вже наступний (`homeDate`). */
export function isThisWeek(today: IsoDate, week: ScheduleParams['week']): boolean {
  return startOfWeek(today) === week.from;
}

/** Початок речення про тиждень на екрані: «Цього тижня» лише за календарем, інакше — з датами: «На тижні 16–20 листопада». */
export function weekPhrase(today: IsoDate, week: ScheduleParams['week']): string {
  return isThisWeek(today, week) ? 'Цього тижня' : `На тижні ${formatDateRange(week.from, week.to)}`;
}

/** Підпис переходу до тижня `homeDate`: звичайний, а коли це вже наступний тиждень — з його датами. */
export function homeWeekLabel(today: IsoDate, homeDate: IsoDate, usual = 'До цього тижня'): string {
  const week = studyWeek(homeDate);
  return isThisWeek(today, week) ? usual : `До тижня ${formatDateRange(week.from, week.to)}`;
}

export function useScheduleParams({ rememberSubgroupFor, nextDayAfterLastBell = false }: ScheduleParamsOptions = {}): ScheduleParams {
  const [params, setParams] = useSearchParams();
  const today = todayInKyiv();
  const homeDate = useHomeDate(today, nextDayAfterLastBell).date;
  const date = resolveScheduleDate(params.get('date'), today, homeDate);
  const view = parseView(params.get('view')) ?? defaultView();
  // підгрупа з адреси, без неї — запамʼятована для цієї групи
  const subgroup = parseSubgroup(params.get('sub')) ?? storedSubgroup(rememberSubgroupFor);

  const patch = (changes: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(changes)) {
          if (value === null) next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );

  // сьогоднішній день — без параметра: адреса коротша, а завтра посилання відкриє вже «завтрашній» день
  const setDate = (next: IsoDate) => {
    const day = nearestStudyDay(next);
    patch({ date: day === homeDate ? null : day });
  };
  const setView = (next: ScheduleView) => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // без сховища вибір живе лише в адресі
    }
    patch({ view: next });
  };
  const setSubgroup = (next: number | null) => {
    storeSubgroup(rememberSubgroupFor, next);
    patch({ sub: next === null ? null : String(next) });
  };

  return { date, today, homeDate, view, subgroup, week: studyWeek(date), setDate, setView, setSubgroup };
}
