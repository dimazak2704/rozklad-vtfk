import { describe, expect, it } from 'vitest';
import { claimUrl, displayClaimCode, normaliseClaimCode } from './claims';

describe('код доступу студента', () => {
  it('приводить набраний код до вигляду сервера, як auth ClaimCodes', () => {
    expect(normaliseClaimCode('7kd2m-qx4pa')).toBe('7KD2MQX4PA');
    expect(normaliseClaimCode(' 7KD2M QX4PA ')).toBe('7KD2MQX4PA');
    // плутані символи: O → 0, I/L → 1
    expect(normaliseClaimCode('OKD2MQXIPL')).toBe('0KD2MQX1P1');
    expect(normaliseClaimCode('7KD2MQX4P')).toBeNull();
    expect(normaliseClaimCode('7KD2MQX4PA1')).toBeNull();
    expect(normaliseClaimCode('7KD2MQX4P!')).toBeNull();
    expect(normaliseClaimCode('')).toBeNull();
    expect(normaliseClaimCode(null)).toBeNull();
  });

  it('у полі показує великі літери з дефісом після пʼятого символу', () => {
    expect(displayClaimCode('7kd2')).toBe('7KD2');
    expect(displayClaimCode('7kd2mq')).toBe('7KD2M-Q');
    expect(displayClaimCode('7KD2M-QX4PA')).toBe('7KD2M-QX4PA');
    expect(displayClaimCode('7KD2M QX4PA zzz')).toBe('7KD2M-QX4PA');
  });

  it('кладе код у фрагмент адреси, а не в шлях чи параметри', () => {
    expect(claimUrl('7KD2MQX4PA', 'https://rozklad.example')).toBe('https://rozklad.example/claim#7KD2MQX4PA');
  });
});
