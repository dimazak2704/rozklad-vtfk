import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MyTelegramDto } from '@/api/my-telegram';
import { setMockTelegram } from '../features';
import { apiPath } from '../kit';
import { redeemMockStudentCode, setMockTelegramAudience } from './my-telegram';

const post = (body: unknown) =>
  fetch(apiPath('/notify/bindings/me/codes'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const status = async () => (await (await fetch(apiPath('/notify/bindings/me'))).json()) as MyTelegramDto;

describe('мок власного Telegram студента', () => {
  beforeEach(() => {
    setMockTelegram(true);
    setMockTelegramAudience('STUDENT');
  });
  afterEach(() => setMockTelegramAudience(null));

  it('стан студента: audience, група, без полів викладача; спершу не привʼязано', async () => {
    const me = await status();
    expect(me).toMatchObject({ audience: 'STUDENT', bound: false, binding: null, teacherId: null, groupCode: '4КІ1' });
    expect(me.studentName).toBeTruthy();
  });

  it('код → «Start» → привʼязка STUDENT; код одноразовий', async () => {
    const response = await post({});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ type: 'STUDENT', groupLink: null, command: null });
    expect(redeemMockStudentCode()).toBe(true);
    expect(redeemMockStudentCode()).toBe(false);
    const me = await status();
    expect(me.bound).toBe(true);
    expect(me.binding).toMatchObject({ type: 'STUDENT', groupCode: '4КІ1', chatId: expect.stringMatching(/^•••\d{4}$/) });
  });

  it('чужий studentId чи teacherId — 403, бот вимкнено — 409', async () => {
    expect((await post({ studentId: '00000000-0000-4000-8000-000000000000' })).status).toBe(403);
    expect((await post({ teacherId: '00000000-0000-4000-8000-000000000000' })).status).toBe(403);
    setMockTelegram(false);
    const off = await post({});
    expect(off.status).toBe(409);
    expect(await off.json()).toMatchObject({ code: 'TELEGRAM_DISABLED' });
  });

  it('відвʼязка: 204 і тоді, коли нічого не привʼязано', async () => {
    expect((await fetch(apiPath('/notify/bindings/me'), { method: 'DELETE' })).status).toBe(204);
    await post({});
    redeemMockStudentCode();
    expect((await fetch(apiPath('/notify/bindings/me'), { method: 'DELETE' })).status).toBe(204);
    expect((await status()).bound).toBe(false);
  });
});

describe('мок власного Telegram персоналу', () => {
  it('викладача обслуговує handlers/telegram.ts (Кренцін)', async () => {
    setMockTelegramAudience('TEACHER');
    const me = await status();
    expect(me.teacherName).toBeTruthy();
    expect(me.audience).toBeUndefined();
  });
});
