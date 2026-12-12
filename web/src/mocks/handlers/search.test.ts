import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { ApiError } from '@/api/errors';
import type { SearchHitDto } from '@/api/search';
import { readingsOf } from './search';

const failure = (promise: Promise<unknown>) => promise.then(() => null, (e: unknown) => e as ApiError);

describe('мок /api/me/search', () => {
  it('код групи з латинськими двійниками знаходить журнали групи', async () => {
    const hits = await api.get<SearchHitDto[]>('/me/search', { q: '4ki1' });
    const journals = hits.filter((hit) => hit.type === 'GRADEBOOK');
    expect(journals.length).toBeGreaterThan(0);
    expect(journals.every((hit) => hit.sublabel === '4КІ1')).toBe(true);
    expect(journals.every((hit) => hit.url.startsWith('/'))).toBe(true);
  });

  it('студенти — лише з груп у межах доступу, не більше limit, з адресою картки чи журналу', async () => {
    const roster = await api.get<SearchHitDto[]>('/me/search', { q: '4ki1' });
    expect(roster.some((hit) => hit.type === 'STUDENT')).toBe(false);
    const hits = await api.get<SearchHitDto[]>('/me/search', { q: 'а', limit: 3 });
    expect(hits).toEqual([]);
    const all = await api.get<SearchHitDto[]>('/me/search', { q: 'ко', limit: 2 });
    expect(all.filter((hit) => hit.type === 'STUDENT').length).toBeLessThanOrEqual(2);
    expect(all.filter((hit) => hit.type === 'TEACHER').length).toBeLessThanOrEqual(2);
  });

  it('викладача знаходить за прізвищем і в англійській розкладці', async () => {
    const typed = await api.get<SearchHitDto[]>('/me/search', { q: 'Кренц' });
    expect(typed.find((hit) => hit.type === 'TEACHER')?.label).toMatch(/Кренцін/);
    const layout = await api.get<SearchHitDto[]>('/me/search', { q: 'rhtyw' });
    expect(layout.find((hit) => hit.type === 'TEACHER')?.label).toMatch(/Кренцін/);
  });

  it('некоректні параметри — 400 з полем', async () => {
    expect((await failure(api.get('/me/search', { q: 'ко', limit: 21 })))?.status).toBe(400);
    expect((await failure(api.get('/me/search', { q: 'к'.repeat(101) })))?.status).toBe(400);
  });

  it('студентський пошук без ролі студента — 403', async () => {
    expect((await failure(api.get('/student/search', { q: 'ко' })))?.status).toBe(403);
  });
});

describe('readingsOf', () => {
  it('коротке й порожнє не шукається; два слова; розкладка; код групи', () => {
    expect(readingsOf('к')).toBeNull();
    expect(readingsOf("  ' ")).toBeNull();
    expect(readingsOf('Коштестенко Олег Петрович')?.names[0]).toEqual(['коштестенко', 'олег']);
    expect(readingsOf('rj')?.names).toContainEqual(['ко']);
    expect(readingsOf('4ki1')?.codes).toContainEqual(['4кі1']);
  });
});
