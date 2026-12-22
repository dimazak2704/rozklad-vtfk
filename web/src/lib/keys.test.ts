import { describe, expect, it } from 'vitest';
import { keyLabel, modCombo } from './keys';

describe('назви клавіш', () => {
  it('скорочення в реченні названо так, як його підписано на клавіатурі людини', () => {
    expect(modCombo('Z', false)).toBe('Ctrl+Z');
    expect(modCombo('Z', true)).toBe('⌘Z');
  });

  it('літери — великі, стрілки й службові клавіші — знайомими знаками', () => {
    expect(keyLabel('n')).toBe('N');
    expect(keyLabel('ArrowLeft')).toBe('←');
    expect(keyLabel('escape')).toBe('Esc');
  });
});
