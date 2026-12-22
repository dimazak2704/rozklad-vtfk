import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FIXTURE_LESSON } from '@/mocks/fixtures/lesson-options';
import { renderWithProviders } from '@/test/render';
import { LessonDetails } from './LessonDetails';

const links = () => screen.getAllByRole('link');

describe('«Коли» зміни на кілька пар', () => {
  const lesson = { ...FIXTURE_LESSON, pair: 3, startsAt: '11:00', endsAt: '13:10' };

  it('називає всі пари й час від першої до останньої; без дзвінків — самі пари', () => {
    const { rerender } = renderWithProviders(<LessonDetails lesson={{ ...lesson, pairTo: 4 }} date="2026-11-09" />);
    expect(screen.getByText('Понеділок, 9\u00a0листопада, 3–4\u00a0пари · 11:00–13:10', { normalizer: (text) => text })).toBeInTheDocument();
    rerender(<LessonDetails lesson={{ ...lesson, pairTo: 4, startsAt: null, endsAt: null }} context="grid" />);
    expect(screen.getByText(/^3–4\s+пари$/)).toBeInTheDocument();
  });

  it('одна пара — як і була, порядковим числівником', () => {
    renderWithProviders(<LessonDetails lesson={{ ...lesson, pairTo: 3, endsAt: '12:00' }} context="grid" />);
    expect(screen.getByText('3\u2011тя пара · 11:00–12:00')).toBeInTheDocument();
  });
});

it('картка каже, що це блок пар', () => {
  renderWithProviders(<LessonDetails lesson={{ ...FIXTURE_LESSON, kind: 'BLOCK', original: null }} context="grid" />);
  expect(screen.getByText('Блок пар')).toBeInTheDocument();
});

it('обʼєднання підгруп: біля групи сказано, що пара для обох; без ознаки — як було', () => {
  const lesson = { ...FIXTURE_LESSON, subgroup: 0, kind: 'SUBSTITUTED' as const };
  const { rerender } = renderWithProviders(<LessonDetails lesson={{ ...lesson, mergedSubgroups: true }} context="grid" />);
  expect(screen.getByText('Група').nextElementSibling).toHaveTextContent(/· обидві підгрупи разом$/);
  rerender(<LessonDetails lesson={lesson} context="grid" />);
  expect(screen.queryByText(/підгрупи/)).not.toBeInTheDocument();
});

describe('посилання картки пари', () => {
  it('за замовчуванням відкривають розклад у цій самій вкладці', () => {
    renderWithProviders(<LessonDetails lesson={FIXTURE_LESSON} date="2026-11-09" />);
    expect(links()).toHaveLength(3);
    for (const link of links()) {
      expect(link).not.toHaveAttribute('target');
      expect(link).not.toHaveAttribute('rel');
    }
  });

  it('newTab (екран «Заміни»): викладач, аудиторія й група — у новій вкладці, без доступу до opener', () => {
    renderWithProviders(<LessonDetails lesson={FIXTURE_LESSON} date="2026-11-09" newTab />);
    expect(links()).toHaveLength(3);
    for (const link of links()) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener');
      expect(link).toHaveAccessibleName(/\(нова вкладка\)$/);
    }
    expect(screen.getByRole('link', { name: /^1М, розклад групи/ })).toHaveAttribute('href', expect.stringContaining('/g/'));
  });
});
