import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FIXTURE_LESSON } from '@/mocks/fixtures/lesson-options';
import { renderWithProviders } from '@/test/render';
import { LessonDetails } from './LessonDetails';

const links = () => screen.getAllByRole('link');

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
