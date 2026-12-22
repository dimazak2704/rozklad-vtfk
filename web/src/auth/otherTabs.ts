import { dropAuthorizedCopies } from '@/api/public-api-cache';
import { sessionStorageOrNull } from '@/lib/storage';
import { sendPendingActions } from './pendingActions';
import { forgetUser, OIDC_USER_KEY } from './session';
import { dropTabRecords } from './tabRecords';

/**
 * «Вийти» діє на всі вкладки браузера. Користувач лежить у `sessionStorage` кожної вкладки окремо, тож без
 * повідомлення сусідня вкладка працювала б від його імені, доки не скінчиться токен (до 15 хв).
 *
 * Кажемо про вихід, коли вкладка повернулася з сервісу входу, а не перед переходом на нього: доти сесія ще жива, і
 * сусідня вкладка, що сама йде на вхід, тихо ввійшла б знову. Вихід, що не відбувся, позначки не лишає.
 */
const CHANNEL = 'rozklad.session';
/** `sub` людини, яка виходить у цій вкладці: переживає перехід через сервіс входу. */
const LEAVING_KEY = 'rozklad.auth.leaving';

interface SignedOut {
  signedOut: string;
}

export function noteLeaving(sub: string | undefined, storage: Storage | null = sessionStorageOrNull()): void {
  if (sub) storage?.setItem(LEAVING_KEY, sub);
}

export function forgetLeaving(storage: Storage | null = sessionStorageOrNull()): void {
  storage?.removeItem(LEAVING_KEY);
}

/** Сторінка відкрилася після виходу: кажемо іншим вкладкам, хто вийшов (один раз). */
export function announceSignOut(storage: Storage | null = sessionStorageOrNull()): void {
  const sub = storage?.getItem(LEAVING_KEY);
  if (!sub) return;
  forgetLeaving(storage);
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ signedOut: sub } satisfies SignedOut);
  channel.close();
}

/** Чия сесія лежить у вкладці. Читаємо зі сховища: модуль входу може ще вантажитися. */
function storedAccount(): string | null {
  try {
    const user = JSON.parse(sessionStorageOrNull()?.getItem(OIDC_USER_KEY) ?? 'null') as { profile?: { sub?: string } } | null;
    return user?.profile?.sub ?? null;
  } catch {
    return null;
  }
}

/**
 * Та сама людина вийшла в іншій вкладці: прибираємо те саме, що й звичайний вихід, і забуваємо її. Далі — як із
 * завершеною сесією: захищена сторінка веде на вхід, публічна лишається гостьовою. Самі нікому нічого не кажемо.
 */
async function leaveToo(sub: string): Promise<void> {
  if (storedAccount() !== sub) return;
  // «Підтверджено» вже сказано, а запит ще чекає вікна «Скасувати»: токен у вкладці ще є. Про збій скаже сама дія
  await sendPendingActions({ leaving: true }).catch(() => undefined);
  // доки чекали, вкладка могла перейти на інший обліковий запис
  if (storedAccount() !== sub) return;
  dropTabRecords();
  await forgetUser();
  await dropAuthorizedCopies();
}

/** Слухає вихід в інших вкладках. Повертає відписку; без BroadcastChannel нічого не робить. */
export function followSignOut(): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }: MessageEvent<SignedOut>) => void leaveToo(data.signedOut);
  return () => channel.close();
}
