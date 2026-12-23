/** Файл виправленого розпорядження: просимо версію зі сторінки й кілька секунд чекаємо, поки сервер її підготує. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyOrderPng, fetchOrderFile } from './admin-daily';
import { api } from './client';
import { ApiError } from './errors';

const notReady = () => new ApiError({ status: 404, detail: 'Розпорядження не знайдено або ще не опубліковано.' });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('fetchOrderFile', () => {
  it('називає версію, яку видно на сторінці; з архіву, де версії не знаємо, — без неї', async () => {
    const blob = vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['pdf']));
    await fetchOrderFile({ id: 'o-1', revision: 2 }, 'pdf');
    await fetchOrderFile({ id: 'o-2' }, 'docx');
    expect(blob.mock.calls.map(([path, query]) => [path, query])).toEqual([
      ['/documents/orders/o-1.pdf', { revision: 2 }],
      ['/documents/orders/o-2.docx', { revision: undefined }],
    ]);
  });

  it('файл ще готується: пробує знову й віддає, щойно він є', async () => {
    const file = new Blob(['pdf']);
    const blob = vi.spyOn(api, 'blob').mockRejectedValueOnce(notReady()).mockRejectedValueOnce(notReady()).mockResolvedValue(file);
    const result = fetchOrderFile({ id: 'o-1', revision: 2 }, 'pdf');
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(result).resolves.toBe(file);
    expect(blob).toHaveBeenCalledTimes(3);
  });

  it('так і не зʼявився: каже спробувати згодом, а не «розпорядження не знайдено»', async () => {
    const blob = vi.spyOn(api, 'blob').mockRejectedValue(notReady());
    const result = expect(fetchOrderFile({ id: 'o-1', revision: 2 }, 'pdf')).rejects.toThrow('Файл ще готується. Спробуйте за хвилину.');
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(blob).toHaveBeenCalledTimes(4);
  });

  it('інша помилка — одразу, без повторів', async () => {
    const blob = vi.spyOn(api, 'blob').mockRejectedValue(new ApiError({ status: 503, detail: 'Сервіс недоступний' }));
    await expect(fetchOrderFile({ id: 'o-1', revision: 2 }, 'pdf')).rejects.toThrow('Сервіс недоступний');
    expect(blob).toHaveBeenCalledTimes(1);
  });
});

describe('copyOrderPng', () => {
  /** Буфер обміну Chrome: чекає файл, а будь-яку невдачу віддає власною помилкою англійською. */
  function clipboard(allowed: boolean) {
    const written: Blob[] = [];
    vi.stubGlobal('ClipboardItem', class {
      readonly png: Promise<Blob>;
      constructor(items: Record<string, Promise<Blob>>) {
        this.png = items['image/png'] ?? Promise.reject(new Error('no png'));
      }
    });
    vi.stubGlobal('navigator', {
      clipboard: {
        write: async ([item]: { png: Promise<Blob> }[]) => {
          if (!allowed) throw new DOMException("Failed to execute 'write' on 'Clipboard': Write permission denied.", 'NotAllowedError');
          written.push(await item!.png.catch(() => Promise.reject(new DOMException('Promises did not all resolve.', 'NotAllowedError'))));
        },
      },
    });
    return written;
  }

  it('кладе в буфер саме PNG', async () => {
    const written = clipboard(true);
    vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['png']));
    await copyOrderPng({ id: 'o-1', revision: 2 });
    expect(written.map((file) => file.type)).toEqual(['image/png']);
  });

  it('сервер не дав файла: каже причину сервера, а не помилку браузера англійською', async () => {
    clipboard(true);
    vi.spyOn(api, 'blob').mockRejectedValue(new ApiError({ status: 503, detail: 'Конвертер PDF недоступний' }));
    await expect(copyOrderPng({ id: 'o-1', revision: 2 })).rejects.toThrow('Конвертер PDF недоступний');
  });

  it('браузер не дозволив: пояснює українською й підказує, як усе-таки взяти зображення', async () => {
    clipboard(false);
    vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['png']));
    await expect(copyOrderPng({ id: 'o-1', revision: 2 })).rejects.toThrow('Браузер не дозволив записати зображення в буфер обміну. Завантажте PNG і вставте файл.');
  });
});
