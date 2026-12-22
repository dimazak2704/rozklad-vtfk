/**
 * Потік живих оновлень тримає лише вкладка, на яку дивляться. Без HTTP/2 (локальний стенд, проксі) браузер дає
 * сайту шість зʼєднань на всі вкладки разом: шість потоків займали їх усі, і сьома вкладка зависала на завантаженні.
 *
 * Вкладки домовляються через BroadcastChannel: видима каже «дивляться на мене», прихована питає, чи є така. Поки
 * іншої видимої немає (людина пішла на інший сайт чи в іншу програму), прихована тримає потік далі.
 */
const CHANNEL = 'rozklad.live-tabs';

type Message = 'viewed' | 'anyone-viewed';

const isViewed = () => document.visibilityState === 'visible';

/** Викликає `release`, коли ця вкладка прихована, а дивляться на іншу вкладку сайту. Повертає відписку. */
export function whenAnotherTabIsViewed(release: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  const tell = (message: Message) => channel.postMessage(message);
  // порядок подій у двох вкладках не гарантований: нова може сказати про себе раніше, ніж стара дізнається, що її
  // приховано, — тому стара ще й питає
  const announce = () => tell(isViewed() ? 'viewed' : 'anyone-viewed');
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data === 'viewed' && !isViewed()) release();
    if (data === 'anyone-viewed' && isViewed()) tell('viewed');
  };
  document.addEventListener('visibilitychange', announce);
  announce();
  return () => {
    document.removeEventListener('visibilitychange', announce);
    channel.close();
  };
}
