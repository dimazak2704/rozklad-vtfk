import { describe, expect, it } from 'vitest';
import type { AccessDto } from '@/api/access';
import { api } from '@/api/client';
import type { ApiError } from '@/api/errors';
import type { ChatBindingDto, MeDto, SettingsDto } from '@/api/types';
import { setMockTelegram } from '../features';
import { MOCK_ADMIN_ID, MOCK_DISPATCHER_ID } from './access';

const MOCK_ROLES = 'rozklad.mockRoles';
const failure = (promise: Promise<unknown>) => promise.then(() => null, (e: unknown) => e as ApiError);

describe('Доступи (мок): диспетчер', () => {
  it('роль DISPATCHER: є в демо, фільтрується, її можна надати й поєднати з викладачем', async () => {
    const dispatchers = await api.get<AccessDto[]>('/admin/access', { role: 'DISPATCHER' });
    expect(dispatchers.map((a) => a.id)).toEqual([MOCK_DISPATCHER_ID]);

    const granted = await api.post<AccessDto>('/admin/access', { email: 'office@vtc.vn.ua', roles: ['DISPATCHER'], displayName: 'Офіс' });
    expect(granted.roles).toEqual(['DISPATCHER']);
    const both = await api.patch<AccessDto>(`/admin/access/${MOCK_DISPATCHER_ID}`, { roles: ['DISPATCHER', 'ADMIN'] });
    expect(both.roles).toEqual(['ADMIN', 'DISPATCHER']);
  });

  it('останній адміністратор — лише ADMIN: диспетчер його не замінює', async () => {
    // єдиний активний адміністратор з паролем — демо `admin`; диспетчер поруч не рахується
    const error = await failure(api.patch(`/admin/access/${MOCK_ADMIN_ID}`, { roles: ['DISPATCHER'] }));
    expect(error?.code).toBe('LAST_ADMIN');
  });

  it('фіктивний користувач без ADMIN (sessionStorage) отримує 403 на кожну зміну, але список бачить', async () => {
    window.sessionStorage.setItem(MOCK_ROLES, 'DISPATCHER,TEACHER');
    expect((await api.get<AccessDto[]>('/admin/access')).length).toBeGreaterThan(0);
    const calls = [
      api.post('/admin/access', { email: 'x@vtc.vn.ua', roles: ['ADMIN'], displayName: 'X' }),
      api.patch(`/admin/access/${MOCK_ADMIN_ID}`, { roles: ['DISPATCHER'] }),
      api.post(`/admin/access/${MOCK_ADMIN_ID}/revoke`),
      api.post(`/admin/access/${MOCK_DISPATCHER_ID}/restore`),
      api.delete(`/admin/access/${MOCK_DISPATCHER_ID}/google`),
      api.post(`/admin/access/${MOCK_DISPATCHER_ID}/password-link`),
    ];
    for (const call of calls) expect((await failure(call))?.status).toBe(403);
  });

  it('/me для диспетчера без ролі викладача — без привʼязаного викладача; з нею — з викладачем', async () => {
    window.sessionStorage.setItem(MOCK_ROLES, 'DISPATCHER');
    expect(await api.get<MeDto>('/me')).toMatchObject({ roles: ['DISPATCHER'], teacher: null });
    window.sessionStorage.setItem(MOCK_ROLES, 'DISPATCHER,TEACHER');
    const me = await api.get<MeDto>('/me');
    expect(me.roles).toEqual(['DISPATCHER', 'TEACHER']);
    expect(me.teacher).not.toBeNull();
  });
});

describe('Система (мок): диспетчер отримує 403, як від core і notification', () => {
  it('налаштування: читати можна, зберегти — ні; адміністратор зберігає', async () => {
    window.sessionStorage.setItem(MOCK_ROLES, 'DISPATCHER');
    const settings = await api.get<SettingsDto>('/admin/settings');
    expect((await failure(api.put('/admin/settings', { ...settings, approvalMode: 'AUTO' })))?.status).toBe(403);
    expect((await api.get<SettingsDto>('/admin/settings')).approvalMode).toBe(settings.approvalMode);

    window.sessionStorage.setItem(MOCK_ROLES, 'ADMIN');
    expect((await api.put<SettingsDto>('/admin/settings', { ...settings, approvalMode: 'AUTO' })).approvalMode).toBe('AUTO');
  });

  it('Telegram: список чатів є, а відвʼязати, перемкнути розклад, тестове повідомлення й чужий код — 403', async () => {
    setMockTelegram(true);
    window.sessionStorage.setItem(MOCK_ROLES, 'DISPATCHER');
    const bindings = await api.get<ChatBindingDto[]>('/notify/bindings');
    const group = bindings.find((b) => b.type === 'GROUP_CHAT');
    expect(group).toBeDefined();
    const calls = [
      api.patch(`/notify/bindings/${group?.id}`, { digestEnabled: !group?.digestEnabled }),
      api.delete(`/notify/bindings/${group?.id}`),
      api.post('/notify/test'),
      api.post('/notify/bindings/codes', { type: 'ADMIN_CHAT' }),
    ];
    for (const call of calls) expect((await failure(call))?.status).toBe(403);
    expect(await api.get<ChatBindingDto[]>('/notify/bindings')).toHaveLength(bindings.length);
  });
});
