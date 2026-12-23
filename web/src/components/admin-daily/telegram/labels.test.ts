import { describe, expect, it } from 'vitest';
import type { DeliveryPurpose } from '@/api/types';
import { deliveryKind, deliveryLesson } from './labels';

const lesson = (pairTo: number | null, groupCode: string | null = '4КІ2') => ({ date: '2026-11-20', pair: 2, pairTo, groupCode });

describe('рядок журналу розсилки', () => {
  it('номер стоїть біля «Розпорядження», а не після адресата', () => {
    expect(deliveryKind({ purpose: 'ORDER_TEACHER', orderId: 'o' }, 61)).toBe('Розпорядження №61 — викладачу');
    expect(deliveryKind({ purpose: 'ORDER_GROUP', orderId: 'o' }, 61)).toBe('Розпорядження №61 — у чат групи');
    expect(deliveryKind({ purpose: 'ORDER_ADMIN', orderId: 'o' }, null)).toBe('Розпорядження — диспетчерам');
  });

  it('вид, якого ця версія сайту не знає, не лишає порожнього рядка', () => {
    expect(deliveryKind({ purpose: 'NEW_KIND' as DeliveryPurpose, orderId: null }, null)).toBe('Повідомлення');
  });

  it('пара словами: одна, кілька, без групи', () => {
    expect(deliveryLesson({ lesson: lesson(null) })).toBe('пт, 20.11 · 2 пара · 4КІ2');
    expect(deliveryLesson({ lesson: lesson(3) })).toBe('пт, 20.11 · 2–3 пари · 4КІ2');
    expect(deliveryLesson({ lesson: lesson(null, null) })).toBe('пт, 20.11 · 2 пара');
  });

  it('старий сервер поля не надсилає — нічого не показуємо', () => {
    expect(deliveryLesson({ lesson: null })).toBeNull();
    expect(deliveryLesson({})).toBeNull();
  });
});
