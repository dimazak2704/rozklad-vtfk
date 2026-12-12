import { describe, expect, it, vi } from 'vitest';
import { takeFragmentCode } from './claim-fragment';

describe('код із фрагмента адреси', () => {
  it('читає код і одразу прибирає його з адреси, зберігши стан історії', async () => {
    const replaceState = vi.fn();
    const code = takeFragmentCode({ hash: '#7KD2MQX4PA', pathname: '/claim', search: '?from=qr' }, { replaceState, state: { idx: 3 } });

    expect(code).toBe('7KD2MQX4PA');
    expect(replaceState).toHaveBeenCalledWith({ idx: 3 }, '', '/claim');
    // StrictMode: другий виклик у тому ж кадрі бачить той самий код, хоча адреса вже чиста
    expect(takeFragmentCode({ hash: '', pathname: '/claim', search: '' }, { replaceState, state: null })).toBe('7KD2MQX4PA');
    await Promise.resolve();
    expect(takeFragmentCode({ hash: '', pathname: '/claim', search: '' }, { replaceState, state: null })).toBeNull();
    expect(replaceState).toHaveBeenCalledTimes(1);
  });

  it('без фрагмента нічого не змінює; зіпсований фрагмент повертає як є', async () => {
    const replaceState = vi.fn();
    expect(takeFragmentCode({ hash: '', pathname: '/claim', search: '' }, { replaceState, state: null })).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
    expect(takeFragmentCode({ hash: '#%E0%A4%A', pathname: '/claim', search: '' }, { replaceState, state: null })).toBe('%E0%A4%A');
    await Promise.resolve();
  });
});
