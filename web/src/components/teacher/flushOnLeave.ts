import { registerPendingActions } from '@/auth/pendingActions';

/** Нічого не робить: для Safari важлива сама наявність такого слухача (див. `flushOnLeave`). */
const wakeUnload = () => undefined;

/**
 * Надсилає відкладені дії, щойно людина йде: сторінку ховають, перезавантажують чи закривають, виходять з облікового
 * запису або закривають цей екран (саме прибирання теж надсилає). Повертає функцію для `useEffect`.
 *
 * Safari (WebKit) закриває вкладку без `pagehide`, якщо сторінка не слухає `beforeunload`, і дія губилася б. Порожній
 * слухач запитання «Залишити сторінку?» не показує.
 */
export function flushOnLeave(flush: () => void): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flush();
  };
  window.addEventListener('beforeunload', wakeUnload);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', onVisibility);
  const unregister = registerPendingActions(flush);
  return () => {
    window.removeEventListener('beforeunload', wakeUnload);
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', onVisibility);
    unregister();
    flush();
  };
}
