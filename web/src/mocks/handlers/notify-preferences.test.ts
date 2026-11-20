import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import { notifyPreferencesRequest, type NotifyPreferencesDto } from '@/api/notify-preferences';

const getPrefs = (role = '') => api.get<NotifyPreferencesDto>(`/notify/preferences/me${role}`);
const putPrefs = (body: unknown, role = '') => api.put<NotifyPreferencesDto>(`/notify/preferences/me${role}`, body);
const AS_STUDENT = '?mockRole=STUDENT';

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('запит мав завершитися помилкою');
}

const kind = (prefs: NotifyPreferencesDto, name: string) => prefs.kinds.find((k) => k.kind === name);
const cell = (prefs: NotifyPreferencesDto, name: string, channel: string) =>
  kind(prefs, name)?.channels.find((c) => c.channel === channel);

describe('GET/PUT /api/notify/preferences/me', () => {
  it('типово: версія 0, тихі години 22:00–07:30, види викладача, куратора й диспетчера', async () => {
    const prefs = await getPrefs();
    expect(prefs).toMatchObject({ version: 0, quietHours: { enabled: true, from: '22:00', to: '07:30' } });
    expect(prefs.channels.map((c) => c.channel)).toEqual(['INAPP', 'TELEGRAM', 'EMAIL']);
    expect(kind(prefs, 'CURATOR_DAILY')).toMatchObject({ audience: 'CURATOR', personal: true, digestModes: ['DAILY'] });
    expect(kind(prefs, 'STUDENT_DEBT')).toBeUndefined();
    expect(cell(prefs, 'CURATOR_DEBTS', 'TELEGRAM')).toMatchObject({ enabled: false, defaultEnabled: false, switchable: true });
    expect(cell(prefs, 'SECURITY_TELEGRAM_RELINKED', 'EMAIL')).toMatchObject({ enabled: true, switchable: false });
    expect(cell(prefs, 'SUBSTITUTION_NOTICE', 'INAPP')).toBeUndefined();
  });

  it('студент бачить лише свої види й без пошти', async () => {
    const prefs = await getPrefs(AS_STUDENT);
    expect(prefs.channels.map((c) => c.channel)).toEqual(['INAPP', 'TELEGRAM']);
    expect(prefs.kinds.map((k) => k.kind)).toEqual([
      'STUDENT_GRADES_DIGEST',
      'STUDENT_SUBSTITUTION',
      'STUDENT_CONTROL_PERIOD',
      'STUDENT_DEBT',
      'STUDENT_RATING_PUBLISHED',
      'STUDENT_WEEKLY',
      'CLAIM_DECIDED',
      'DOCUMENT_READY',
    ]);
    const foreign = await failure(putPrefs({ version: 0, kinds: { JOURNAL_REMINDER: { channels: { INAPP: false } } } }, AS_STUDENT));
    expect(foreign).toMatchObject({ status: 422, code: 'KIND_NOT_ALLOWED' });
  });

  it('PUT зберігає зміну, +1 до версії; незгадане лишається як було', async () => {
    const saved = await putPrefs(notifyPreferencesRequest(0, { kind: 'CURATOR_DEBTS', channel: 'TELEGRAM', enabled: true }));
    expect(saved.version).toBe(1);
    expect(cell(saved, 'CURATOR_DEBTS', 'TELEGRAM')?.enabled).toBe(true);

    const second = await putPrefs({ version: 1, telegramEnabled: false, kinds: { CURATOR_DEBTS: { digestMode: 'WEEKLY' } } });
    expect(second.version).toBe(2);
    expect(second.channels.find((c) => c.channel === 'TELEGRAM')?.enabled).toBe(false);
    expect(kind(second, 'CURATOR_DEBTS')?.digestMode).toBe('WEEKLY');
    expect(cell(second, 'CURATOR_DEBTS', 'TELEGRAM')?.enabled).toBe(true);
    expect(await getPrefs()).toEqual(second);
  });

  it('застаріла версія — 409 PREFERENCES_CHANGED, і нічого не збережено', async () => {
    await putPrefs({ version: 0, emailEnabled: false });
    const stale = await failure(putPrefs({ version: 0, emailEnabled: true }));
    expect(stale).toMatchObject({ status: 409, code: 'PREFERENCES_CHANGED' });
    expect((await getPrefs()).channels.find((c) => c.channel === 'EMAIL')?.enabled).toBe(false);
  });

  it('невідоме — 400 з полем; незмінюваний канал і чужий режим — 422', async () => {
    expect((await failure(putPrefs({ kinds: {} }))).fieldErrors()).toHaveProperty(['version']);
    expect((await failure(putPrefs({ version: 0, kinds: { NOPE: { channels: { INAPP: true } } } }))).fieldErrors()).toHaveProperty([
      'kinds.NOPE',
    ]);
    expect(await failure(putPrefs({ version: 0, kinds: { DOCUMENT_READY: { channels: { INAPP: false } } } }))).toMatchObject({
      status: 422,
      code: 'CHANNEL_NOT_SWITCHABLE',
    });
    expect(await failure(putPrefs({ version: 0, kinds: { JOURNAL_REMINDER: { digestMode: 'WEEKLY' } } }))).toMatchObject({
      status: 422,
      code: 'DIGEST_MODE_NOT_SUPPORTED',
    });
    const badTime = await failure(putPrefs({ version: 0, quietHours: { enabled: true, from: '25:00', to: '07:00' } }));
    expect(badTime.fieldErrors()).toHaveProperty(['quietHours.from']);
    expect((await getPrefs()).version).toBe(0);
  });
});
