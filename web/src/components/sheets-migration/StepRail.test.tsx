import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StepRail } from './StepRail';
import { WIZARD_STEPS } from './wizard-model';

describe('StepRail', () => {
  it('names every passed step in its «back» button, even where phones hide the label', () => {
    render(<StepRail current="done" reachable={() => true} onStep={vi.fn()} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(WIZARD_STEPS.length);
    WIZARD_STEPS.forEach(({ label }, index) => {
      expect(buttons[index]).toHaveAccessibleName(`${label}, крок ${index + 1}, пройдено — повернутися`);
      // visually hidden below sm, never display:none (which would drop it from the accessible name)
      const text = screen.getByText(label);
      expect(text).toHaveClass('sr-only', 'sm:not-sr-only');
      expect(text).not.toHaveClass('hidden');
    });
  });
});
