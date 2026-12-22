import { describe, expect, it } from 'vitest';
import type { DashboardAlert, DashboardDto } from '@/api/types';
import { nextDayForward as forward } from './next-day';

const TOMORROW = { isTomorrow: true, weekday: 'пʼятницю' };
const MONDAY = { isTomorrow: false, weekday: 'понеділок' };

/** Без `undecidedLessons` усі пари «без викладача» — ті, про які ще нічого не вирішено. */
type Day = Pick<DashboardDto, 'uncoveredLessons' | 'absences' | 'confirmed' | 'alerts'> & Partial<Pick<DashboardDto, 'undecidedLessons' | 'pending' | 'declined'>>;
const nextDayForward = (day: Day, name: Parameters<typeof forward>[1]) =>
  forward({ undecidedLessons: day.uncoveredLessons, pending: 0, declined: 0, ...day }, name);

describe('nextDayForward', () => {
  it('пари без заміни потребують уваги, а неопубліковане розпорядження дописується до того ж речення', () => {
    expect(nextDayForward({ uncoveredLessons: 3, absences: 2, confirmed: 0, alerts: [] }, TOMORROW)).toEqual({
      text: 'Завтра 3 пари без заміни.',
      needsAttention: true,
    });
    expect(nextDayForward({ uncoveredLessons: 1, absences: 1, confirmed: 4, alerts: [] }, MONDAY)).toEqual({
      text: 'На понеділок 1 пара без заміни, розпорядження ще не опубліковане.',
      needsAttention: true,
    });
  });

  it('усе вирішено: уваги потребує лише неопубліковане розпорядження', () => {
    expect(nextDayForward({ uncoveredLessons: 0, absences: 2, confirmed: 12, alerts: [] }, TOMORROW)).toEqual({
      text: 'На завтра усі пари вже вирішено, розпорядження ще не опубліковане.',
      needsAttention: true,
    });
    expect(nextDayForward({ uncoveredLessons: 0, absences: 2, confirmed: 0, alerts: [] }, TOMORROW).needsAttention).toBe(false);
  });

  it('замінник завтра теж відсутній: core не рахує таку пару «без заміни», та «усі вирішено» — неправда', () => {
    const alerts: DashboardAlert[] = [{ kind: 'SUBSTITUTE_ABSENT', severity: 'ERROR', message: 'Алексєєнко О. відсутній…', link: null }];
    expect(nextDayForward({ uncoveredLessons: 0, absences: 2, confirmed: 5, alerts }, TOMORROW)).toEqual({
      text: 'На завтра не всі пари вирішено: замінник відсутній.',
      needsAttention: true,
    });
    // пари без заміни — перші: число в реченні те саме, що й було
    expect(nextDayForward({ uncoveredLessons: 1, absences: 2, confirmed: 0, alerts }, TOMORROW).text).toBe('Завтра 1 пара без заміни.');
  });

  it('відмова від додаткової пари: відсутніх немає, але «відсутностей поки немає» — не вся правда', () => {
    const alerts: DashboardAlert[] = [{ kind: 'DECLINED', severity: 'ERROR', message: 'Крисак Л.В. відмовився від заміни…', link: null }];
    expect(nextDayForward({ uncoveredLessons: 0, absences: 0, confirmed: 0, alerts }, TOMORROW)).toEqual({
      text: 'На завтра не всі пари вирішено: є відмова викладача.',
      needsAttention: true,
    });
  });

  it('без відсутностей, але з неопублікованим розпорядженням (додаткова пара, аудиторія) — потребує уваги', () => {
    expect(nextDayForward({ uncoveredLessons: 0, absences: 0, confirmed: 2, alerts: [] }, TOMORROW)).toEqual({
      text: 'На завтра розпорядження ще не опубліковане.',
      needsAttention: true,
    });
  });

  it('без відсутностей — спокійне речення, що не потребує уваги', () => {
    expect(nextDayForward({ uncoveredLessons: 0, absences: 0, confirmed: 0, alerts: [] }, MONDAY)).toEqual({
      text: 'На понеділок відсутностей поки немає.',
      needsAttention: false,
    });
  });

  it('додаткова пара чекає відповіді: «відсутностей немає» чи «усі пари вирішено» — не вся правда', () => {
    expect(nextDayForward({ uncoveredLessons: 0, absences: 0, confirmed: 0, pending: 1, alerts: [] }, TOMORROW)).toEqual({
      text: 'На завтра 1\u00a0заміна ще чекає відповіді викладача.',
      needsAttention: true,
    });
    expect(nextDayForward({ uncoveredLessons: 0, absences: 2, confirmed: 3, pending: 2, alerts: [] }, MONDAY)).toEqual({
      text: 'На понеділок 2\u00a0заміни ще чекають відповіді викладача, розпорядження ще не опубліковане.',
      needsAttention: true,
    });
  });

  it('пару із запропонованою заміною рахуємо раз: як відповідь, а не ще й «без заміни»', () => {
    // core: uncoveredLessons — і пари, що чекають відповіді; undecidedLessons — без них
    const day = { uncoveredLessons: 3, absences: 2, confirmed: 0, alerts: [] };
    expect(nextDayForward({ ...day, undecidedLessons: 1, declined: 1, pending: 1 }, TOMORROW).text).toBe(
      'Завтра 2 пари без заміни, 1\u00a0заміна ще чекає відповіді викладача.',
    );
    expect(nextDayForward({ ...day, undecidedLessons: 0, pending: 3 }, TOMORROW).text).toBe('На завтра 3\u00a0заміни ще чекають відповіді викладача.');
  });
});
