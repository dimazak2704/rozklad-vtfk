import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { DisciplineLabel } from './DisciplineLabel';
import { hasFullName } from './discipline-name';

const culture = { id: 'd-cult', shortName: 'Культ.', name: 'Культурологія', color: null };
const imd = { id: 'd-imd', shortName: 'ІМД', name: 'ІМД', color: null };

describe('назва дисципліни', () => {
  it('повна назва є лише тоді, коли це не те саме скорочення (без огляду на регістр, крапки й пробіли)', () => {
    expect(hasFullName(culture)).toBe(true);
    expect(hasFullName(imd)).toBe(false);
    expect(hasFullName({ shortName: 'ЕіФБ', name: 'Е і ФБ' })).toBe(false);
    expect(hasFullName({ shortName: 'КБ', name: 'кб.' })).toBe(false);
    expect(hasFullName({ shortName: 'КБ', name: ' ' })).toBe(false);
  });

  it('з повною назвою — другий рядок без нативної підказки', () => {
    render(<DisciplineLabel discipline={culture} />, { wrapper: TooltipProvider });
    const full = screen.getByText('Культурологія');
    expect(full).not.toHaveAttribute('title');
    expect(screen.getByText('Культ.')).toBeInTheDocument();
  });

  it('без повної назви — лише скорочення, без порожнього чи повторного рядка', () => {
    const { container } = render(<DisciplineLabel discipline={imd} />, { wrapper: TooltipProvider });
    expect(screen.getAllByText('ІМД')).toHaveLength(1);
    expect(container.textContent).toBe('ІМД');
  });

  it('особливості запису йдуть після повної назви, а без неї — самі', () => {
    const { rerender } = render(<DisciplineLabel discipline={culture} extras={['залік', 'за підгрупами']} />, { wrapper: TooltipProvider });
    expect(screen.getByText('Культурологія · залік · за підгрупами')).toBeInTheDocument();
    rerender(<DisciplineLabel discipline={imd} extras={['залік']} />);
    expect(screen.getByText('залік')).toBeInTheDocument();
  });

  it('у навантаженні обрізана назва лишається в один рядок (дотик відкриває запис); fullOnTouch — переносить на дотику', () => {
    const { rerender } = render(<DisciplineLabel discipline={culture} />, { wrapper: TooltipProvider });
    expect(screen.getByText('Культурологія')).toHaveClass('truncate');
    expect(screen.getByText('Культурологія')).not.toHaveClass('pointer-coarse:whitespace-normal');
    rerender(<DisciplineLabel discipline={culture} fullOnTouch />);
    expect(screen.getByText('Культурологія')).toHaveClass('truncate', 'pointer-coarse:whitespace-normal');
  });
});
