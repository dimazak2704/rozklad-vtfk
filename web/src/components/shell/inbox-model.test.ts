import { describe, expect, it } from 'vitest';
import type { InboxItemDto } from '@/api/inbox';
import {
  bellLabel,
  EMPTY_FRESH,
  groupInboxByDay,
  inboxPathFor,
  inboxTimeLabel,
  nextFreshState,
  notificationSettingsPathFor,
  unreadBadgeText,
  unreadSentence,
} from './inbox-model';

const item = (id: string, createdAt: string, read = false): InboxItemDto => ({
  id,
  kind: 'STUDENT_GRADES_DIGEST',
  title: `Сповіщення ${id}`,
  body: null,
  link: null,
  createdAt,
  read,
});

describe('куди веде дзвіночок', () => {
  it('студенту — «Вхідні» кабінету студента, персоналу — кабінету викладача, без ролі — нікуди', () => {
    expect(inboxPathFor(['STUDENT'])).toBe('/s/inbox');
    expect(inboxPathFor(['TEACHER'])).toBe('/me/inbox');
    expect(inboxPathFor(['ADMIN'])).toBe('/me/inbox');
    expect(inboxPathFor([])).toBeNull();
    expect(notificationSettingsPathFor(['STUDENT'])).toBe('/s/notifications');
    expect(notificationSettingsPathFor(['ADMIN'])).toBe('/me/notifications');
    expect(notificationSettingsPathFor([])).toBeNull();
  });
});

describe('лічильник словами й числом', () => {
  it('кружок до 9 — число, далі «9+»', () => {
    expect(unreadBadgeText(1)).toBe('1');
    expect(unreadBadgeText(9)).toBe('9');
    expect(unreadBadgeText(10)).toBe('9+');
  });

  it('речення з правильною формою, нуль і сміття не показуємо', () => {
    expect(unreadSentence(1)).toBe('1 непрочитане');
    expect(unreadSentence(3)).toBe('3 непрочитані');
    expect(unreadSentence(5)).toBe('5 непрочитаних');
    expect(unreadSentence(21)).toBe('21 непрочитане');
    expect(unreadSentence(0)).toBeNull();
    expect(unreadSentence(-1)).toBeNull();
    expect(unreadSentence(Number.NaN)).toBeNull();
  });

  it('підпис кнопки для читача екрана', () => {
    expect(bellLabel(0)).toBe('Сповіщення');
    expect(bellLabel(2)).toBe('Сповіщення, 2 непрочитані');
  });
});

describe('час сповіщення за київським часом', () => {
  const today = '2026-11-20';

  it('сьогодні — лише час, вчора — «вчора, час», раніше — дата', () => {
    expect(inboxTimeLabel('2026-11-20T07:40:00Z', today)).toBe('09:40');
    expect(inboxTimeLabel('2026-11-19T14:05:00Z', today)).toBe('вчора, 16:05');
    expect(inboxTimeLabel('2026-11-17T10:00:00Z', today)).toBe('17 листопада');
  });

  it('пізній вечір за UTC — уже наступний день у Києві', () => {
    // 22:30 UTC 19.11 = 00:30 20.11 у Києві (UTC+2)
    expect(inboxTimeLabel('2026-11-19T22:30:00Z', today)).toBe('00:30');
  });
});

describe('групи за днями', () => {
  it('«Сьогодні», «Вчора», далі день тижня з датою; порядок як із сервера', () => {
    const groups = groupInboxByDay(
      [item('a', '2026-11-20T09:00:00Z'), item('b', '2026-11-20T07:00:00Z'), item('c', '2026-11-19T12:00:00Z'), item('d', '2026-11-18T12:00:00Z')],
      '2026-11-20',
    );
    expect(groups.map((group) => group.title)).toEqual(['Сьогодні', 'Вчора', 'Середа, 18 листопада']);
    expect(groups[0]!.items.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('порожній список — без груп', () => {
    expect(groupInboxByDay([], '2026-11-20')).toEqual([]);
  });
});

describe('свіжі сповіщення', () => {
  it('перший знімок — відомий, нові id згодом — свіжі, повтор нічого не змінює', () => {
    const first = nextFreshState(EMPTY_FRESH, ['a', 'b']);
    expect([...first.fresh]).toEqual([]);
    expect(nextFreshState(first, ['a', 'b'])).toBe(first);

    const second = nextFreshState(first, ['c', 'a', 'b']);
    expect([...second.fresh]).toEqual(['c']);
    // «c» лишається свіжим, поки компонент живий, навіть коли прийшло ще одне
    const third = nextFreshState(second, ['d', 'c', 'a', 'b']);
    expect([...third.fresh].sort()).toEqual(['c', 'd']);
  });

  it('«Показати старіші» не підсвічує старішу сторінку, а нове згори — так', () => {
    const first = nextFreshState(EMPTY_FRESH, ['c', 'b']);
    const older = nextFreshState(first, ['c', 'b', 'a', 'z']);
    expect([...older.fresh]).toEqual([]);
    expect(older.known?.has('z')).toBe(true);
    // ще одне прийшло згори, коли старіша сторінка вже показана
    const arrived = nextFreshState(older, ['d', 'c', 'b', 'a', 'z']);
    expect([...arrived.fresh]).toEqual(['d']);
  });

  it('порожній перший знімок: перше нове — свіже', () => {
    const empty = nextFreshState(EMPTY_FRESH, []);
    expect([...nextFreshState(empty, ['a']).fresh]).toEqual(['a']);
  });

  it('список ще не завантажено — стан не міняється', () => {
    expect(nextFreshState(EMPTY_FRESH, undefined)).toBe(EMPTY_FRESH);
  });
});
