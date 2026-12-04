/**
 * Плагін Workbox для публічного API (маршрут NetworkFirst у vite.config.ts). NetworkFirst бере копію з кешу
 * лише тоді, коли мережа впала або мовчить; відповідь 429 (ліміт запитів шлюзу, наприклад уся мережа коледжу
 * за одним NAT) чи 5xx (сервіс перезапускається) для нього — звичайна відповідь, і людина бачила б помилку
 * замість розкладу, який уже лежить у кеші. Тут така відповідь стає збоєм мережі, тож NetworkFirst віддає
 * збережену копію (savedCopyPlugin позначає її датою). Якщо копії немає, сторінка отримує саму відповідь
 * сервера, як і без плагіна.
 *
 * workbox-build переносить кожну функцію у sw.js як текст (toString), тож вони самодостатні: жодних
 * посилань на змінні модуля, лише глобальні Error і Response.
 */

interface FetchDidSucceedParam {
  response: Response;
}

interface HandlerDidErrorParam {
  error?: unknown;
}

export const serverBusyFallbackPlugin = {
  fetchDidSucceed: ({ response }: FetchDidSucceedParam): Promise<Response> => {
    if (response.status === 429 || response.status >= 500) {
      const busy = new Error(`rozklad: server answered ${response.status}`);
      Object.defineProperty(busy, 'response', { value: response });
      return Promise.reject(busy);
    }
    return Promise.resolve(response);
  },
  // кешу немає: NetworkFirst кидає WorkboxError('no-response') з початковою помилкою в details.error
  handlerDidError: ({ error }: HandlerDidErrorParam): Promise<Response | undefined> => {
    const failure = error as { response?: unknown; details?: { error?: { response?: unknown } } } | undefined;
    const response = failure?.response ?? failure?.details?.error?.response;
    return Promise.resolve(response instanceof Response ? response : undefined);
  },
};
