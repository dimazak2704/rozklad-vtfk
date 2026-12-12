/**
 * Власний Telegram студента (лейн 1-4a, CONTRACTS §6): `GET/DELETE /api/notify/bindings/me` і
 * `POST /api/notify/bindings/me/codes` для демо-студента `student1` з 4КІ1. Персонал сюди не потрапляє: обробник нічого
 * не повертає, і запит обслуговує handlers/telegram.ts (файли збираються за назвою, `my-telegram` — раніше).
 *
 * Хто «увійшов»: у браузері — ролі фіктивного користувача (`rozklad.mockRoles`, як /api/me у me.ts), у тестах —
 * `setMockTelegramAudience('STUDENT')`. Бот вимкнений типово (../features.ts): тоді коди — 409 `TELEGRAM_DISABLED`.
 *
 * ДЕМО: у браузері студент «натискає Start» у Telegram сам — через кілька секунд після створення коду привʼязка
 * зʼявляється, і профіль бачить це наступним опитуванням. У тестах — `redeemMockStudentCode()`.
 */
import { http, HttpResponse } from 'msw';
import type { MyTelegramBindingDto, MyTelegramCodeDto, MyTelegramDto, TelegramAudience } from '@/api/my-telegram';
import type { IsoInstant } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { mockTelegramEnabled } from '../features';
import { mockId } from '../ids';
import { apiPath, problem } from '../kit';
import { createMockStore } from '../store';
import { findStudent } from './contingent';
import { STUDENT_ME } from './me';
import { BOT_USERNAME } from './telegram';

const BOT_LINK = `https://t.me/${BOT_USERNAME}`;
/** Код власного чату діє 15 хв (notification: особисті коди короткі). */
export const MY_CODE_TTL_MS = 15 * 60_000;
/** Через скільки «натискає Start» демо-студент у браузері. */
const DEMO_REDEEM_MS = 6_000;
const IN_TESTS = import.meta.env.MODE === 'test';

interface StudentTelegramState {
  binding: MyTelegramBindingDto | null;
  /** Останній виданий код (ще не погашений). */
  pending: { code: string; expiresAt: IsoInstant } | null;
  issued: number;
}

const state = createMockStore<StudentTelegramState>(() => ({ binding: null, pending: null, issued: 0 }));
const audienceOverride = createMockStore<TelegramAudience | null>(() => null);

/** Тести: хто питає власний Telegram (типово — за ролями фіктивного користувача). */
export function setMockTelegramAudience(audience: TelegramAudience | null): void {
  audienceOverride.set(audience);
}

function audience(): TelegramAudience {
  const set = audienceOverride.get();
  if (set) return set;
  const staff = DEV_ROLES.includes('TEACHER') || DEV_ROLES.includes('ADMIN');
  return DEV_ROLES.includes('STUDENT') && !staff ? 'STUDENT' : 'TEACHER';
}

const student = () => {
  const ext = STUDENT_ME.extensions?.student;
  if (!ext) throw new Error('STUDENT_ME має містити extensions.student');
  return ext;
};

/** Імʼя демо-студента з мок-контингенту (синтетичне). */
function firstName(): string {
  return findStudent(student().id)?.firstName ?? 'Студент';
}

function status(): MyTelegramDto {
  const current = state.get();
  return {
    teacherId: null,
    teacherName: null,
    bound: current.binding !== null,
    binding: current.binding,
    botUsername: BOT_USERNAME,
    botLink: BOT_LINK,
    audience: 'STUDENT',
    studentId: student().id,
    studentName: firstName(),
    groupCode: student().groupCode,
  };
}

/** Студент погасив код у Telegram: чат привʼязано (особистий, `STUDENT`), код згорів. */
export function redeemMockStudentCode(): boolean {
  const current = state.get();
  if (!current.pending || Date.parse(current.pending.expiresAt) <= Date.now()) return false;
  const name = firstName();
  state.set({
    ...current,
    pending: null,
    binding: {
      id: mockId('binding', `student:${student().id}`),
      type: 'STUDENT',
      chatId: '•••4821',
      title: name,
      groupId: student().groupId,
      groupCode: student().groupCode,
      teacherId: null,
      studentId: student().id,
      digestEnabled: true,
      createdAt: new Date().toISOString(),
      telegramAccount: `${name} (@student_demo)`,
    },
  });
  return true;
}

/** 8 символів без схожих (0/O, 1/I), як у notification. */
function newCode(counter: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seed = mockId('my-binding-code', `${counter}@${Date.now()}`).replace(/-/g, '');
  let code = '';
  for (let i = 0; i < 8; i += 1) code += alphabet[Number.parseInt(seed.slice(i * 2, i * 2 + 2), 16) % alphabet.length];
  return code;
}

export const handlers = [
  http.get(apiPath('/notify/bindings/me'), () => {
    if (audience() !== 'STUDENT') return undefined;
    return HttpResponse.json(status());
  }),

  // як MyTelegramBinding.unlink: лише власний чат; 204 і тоді, коли нічого не привʼязано
  http.delete(apiPath('/notify/bindings/me'), () => {
    if (audience() !== 'STUDENT') return undefined;
    state.update((current) => ({ ...current, binding: null }));
    return new HttpResponse(null, { status: 204 });
  }),

  // як BindingController.createMyCode: лише для себе (чужий studentId — 403), без бота — 409
  http.post(apiPath('/notify/bindings/me/codes'), async ({ request }) => {
    if (audience() !== 'STUDENT') return undefined;
    if (!mockTelegramEnabled()) {
      return problem({ status: 409, code: 'TELEGRAM_DISABLED', detail: 'Telegram-бот вимкнено: сповіщення надходять у кабінет.' });
    }
    const body = (await request.json().catch(() => ({}))) as { studentId?: unknown; teacherId?: unknown } | null;
    if (body?.teacherId != null || (body?.studentId != null && body.studentId !== student().id)) {
      return problem({ status: 403, code: 'forbidden', detail: 'Можна створити код лише для власного Telegram.' });
    }
    const next = state.update((current) => ({ ...current, issued: current.issued + 1 }));
    const code = newCode(next.issued);
    const expiresAt = new Date(Date.now() + MY_CODE_TTL_MS).toISOString();
    state.update((current) => ({ ...current, pending: { code, expiresAt } }));
    if (!IN_TESTS) setTimeout(() => redeemMockStudentCode(), DEMO_REDEEM_MS);
    const result: MyTelegramCodeDto = {
      code: `${code.slice(0, 4)}-${code.slice(4)}`,
      deepLink: `${BOT_LINK}?start=${code}`,
      expiresAt,
      type: 'STUDENT',
      label: firstName(),
      groupLink: null,
      command: null,
    };
    return HttpResponse.json(result);
  }),
];
