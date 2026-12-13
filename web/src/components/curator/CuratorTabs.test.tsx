import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { CuratorTabs } from './CuratorTabs';
import { curatorPages } from './labels';

const GROUP = 'g-1';

afterEach(() => vi.restoreAllMocks());

describe('CuratorTabs', () => {
  it('scrolls the row so the active section is visible on a narrow screen', () => {
    // a 360 px row with «Доступи» at 350…432 px, past the right edge (jsdom has no layout)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'NAV' ? 360 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-current') === 'page' ? 82 : 0;
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const left = this.getAttribute('aria-current') === 'page' ? 350 : 0;
      return { left, right: left, top: 0, bottom: 0, width: 0, height: 0, x: left, y: 0, toJSON: () => ({}) };
    });

    renderWithProviders(<CuratorTabs groupId={GROUP} />, { route: curatorPages.access(GROUP) });

    expect(screen.getByRole('link', { name: 'Доступи' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('navigation', { name: 'Розділи групи' }).scrollLeft).toBe(72);
  });

  it('leaves the row alone when the active section is already in view', () => {
    renderWithProviders(<CuratorTabs groupId={GROUP} />, { route: curatorPages.overview(GROUP) });
    expect(screen.getByRole('link', { name: 'Огляд' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('navigation', { name: 'Розділи групи' }).scrollLeft).toBe(0);
  });
});
