import { describe, expect, it } from 'vitest';
import {
  applyNotifyPatch,
  deliversThrough,
  notifyPreferenceKeys,
  notifyPreferencesRequest,
  visibleKinds,
  type NotifyKindDto,
  type NotifyPreferencesDto,
} from './notify-preferences';
import { qk } from './queryKeys';

const reminder: NotifyKindDto = {
  kind: 'JOURNAL_REMINDER',
  audience: 'TEACHER',
  label: 'Нагадування про журнал',
  description: '',
  personal: false,
  urgent: false,
  channels: [
    { channel: 'INAPP', enabled: true, defaultEnabled: true, switchable: true },
    { channel: 'TELEGRAM', enabled: true, defaultEnabled: true, switchable: true },
  ],
  digestModes: ['IMMEDIATE'],
  digestMode: 'IMMEDIATE',
  defaultDigestMode: 'IMMEDIATE',
};

const curatorDebts: NotifyKindDto = {
  ...reminder,
  kind: 'CURATOR_DEBTS',
  audience: 'CURATOR',
  personal: true,
  channels: [{ channel: 'TELEGRAM', enabled: false, defaultEnabled: false, switchable: true }],
  digestModes: ['DAILY', 'WEEKLY'],
  digestMode: 'DAILY',
  defaultDigestMode: 'DAILY',
};

const security: NotifyKindDto = {
  ...reminder,
  kind: 'SECURITY_TELEGRAM_RELINKED',
  channels: [{ channel: 'EMAIL', enabled: true, defaultEnabled: true, switchable: false }],
};

const prefs: NotifyPreferencesDto = {
  version: 3,
  channels: [
    { channel: 'INAPP', available: true, enabled: true, switchable: false },
    { channel: 'TELEGRAM', available: true, enabled: true, switchable: true },
    { channel: 'EMAIL', available: true, enabled: false, switchable: true },
  ],
  quietHours: { enabled: true, from: '22:00', to: '07:30' },
  kinds: [reminder, curatorDebts, security],
};

describe('notify-preferences', () => {
  it('ключі кешу лежать під спільним префіксом сповіщень', () => {
    expect(notifyPreferenceKeys.me().slice(0, qk.notify.all.length)).toEqual([...qk.notify.all]);
  });

  it('тіло PUT несе лише одну зміну й версію', () => {
    expect(notifyPreferencesRequest(3, { channel: 'TELEGRAM', enabled: false })).toEqual({ version: 3, telegramEnabled: false });
    expect(notifyPreferencesRequest(3, { channel: 'EMAIL', enabled: true })).toEqual({ version: 3, emailEnabled: true });
    expect(notifyPreferencesRequest(3, { kind: 'CURATOR_DEBTS', digestMode: 'WEEKLY' })).toEqual({
      version: 3,
      kinds: { CURATOR_DEBTS: { digestMode: 'WEEKLY' } },
    });
    expect(notifyPreferencesRequest(3, { kind: 'JOURNAL_REMINDER', channel: 'INAPP', enabled: false })).toEqual({
      version: 3,
      kinds: { JOURNAL_REMINDER: { channels: { INAPP: false } } },
    });
    const quiet = { enabled: false, from: '23:00', to: '07:00' };
    expect(notifyPreferencesRequest(3, { quietHours: quiet })).toEqual({ version: 3, quietHours: quiet });
  });

  it('оптимістичне оновлення не чіпає незмінюване й непідтримуване', () => {
    const telegramOff = applyNotifyPatch(prefs, { channel: 'TELEGRAM', enabled: false });
    expect(telegramOff.channels.find((c) => c.channel === 'TELEGRAM')?.enabled).toBe(false);
    expect(applyNotifyPatch(prefs, { kind: 'SECURITY_TELEGRAM_RELINKED', channel: 'EMAIL', enabled: false })).toEqual(prefs);
    expect(applyNotifyPatch(prefs, { kind: 'JOURNAL_REMINDER', digestMode: 'WEEKLY' })).toEqual(prefs);
    const weekly = applyNotifyPatch(prefs, { kind: 'CURATOR_DEBTS', digestMode: 'WEEKLY' });
    expect(weekly.kinds[1]?.digestMode).toBe('WEEKLY');
    expect(prefs.kinds[1]?.digestMode).toBe('DAILY');
  });

  it('кураторські види — лише куратору', () => {
    expect(visibleKinds(prefs, { curator: false }).map((k) => k.kind)).toEqual(['JOURNAL_REMINDER', 'SECURITY_TELEGRAM_RELINKED']);
    expect(visibleKinds(prefs, { curator: true })).toHaveLength(3);
  });

  it('чи піде вид каналом: головний перемикач, вибір і фіксоване правило', () => {
    expect(deliversThrough(prefs, reminder, 'TELEGRAM')).toBe(true);
    expect(deliversThrough(applyNotifyPatch(prefs, { channel: 'TELEGRAM', enabled: false }), reminder, 'TELEGRAM')).toBe(false);
    expect(deliversThrough(prefs, curatorDebts, 'TELEGRAM')).toBe(false);
    expect(deliversThrough(prefs, reminder, 'EMAIL')).toBe(false);
    // пошту вимкнено, але попередження безпеки не вимикається
    expect(deliversThrough(prefs, security, 'EMAIL')).toBe(true);
  });
});
