import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClaimDto } from '@/api/rating';
import { renderWithProviders } from '@/test/render';
import { ClaimCard } from './ClaimCard';

const CLAIM: ClaimDto = {
  id: 'c-1',
  status: 'SUBMITTED',
  type: { id: 't-1', name: 'Олімпіада: призове місце' },
  points: 5,
  title: 'Обласна олімпіада (демо)',
  achievedOn: '2026-11-05',
  semester: { id: 's-1', name: 'I семестр 2026/2027' },
  group: { id: 'g-1', code: '4КІ1' },
  student: { id: 'st-1', fullName: 'Бондаренко Анна Олегівна', shortName: 'Бондаренко А. О.' },
  evidence: null,
  decisionNote: null,
  decidedBy: null,
  decidedAt: null,
  createdAt: '2026-11-06T10:00:00Z',
  version: 0,
} as ClaimDto;

function renderCard(claim: ClaimDto = CLAIM, actionable = true) {
  const onApprove = vi.fn();
  const onReject = vi.fn();
  renderWithProviders(
    <ul>
      <ClaimCard claim={claim} actionable={actionable} onApprove={onApprove} onReject={onReject} />
    </ul>,
  );
  const card = screen.getByRole('article');
  Object.defineProperty(card, 'offsetWidth', { value: 300 });
  return { card, onApprove, onReject };
}

function swipe(card: HTMLElement, dx: number, dy = 0, pointerType = 'touch') {
  fireEvent.pointerDown(card, { pointerId: 1, pointerType, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(card, { pointerId: 1, pointerType, clientX: 100 + dx / 2, clientY: 100 + dy / 2 });
  fireEvent.pointerMove(card, { pointerId: 1, pointerType, clientX: 100 + dx, clientY: 100 + dy });
  fireEvent.pointerUp(card, { pointerId: 1, pointerType, clientX: 100 + dx, clientY: 100 + dy });
}

describe('ClaimCard', () => {
  it('approves on a long swipe right and asks for a reason on a long swipe left', () => {
    const right = renderCard();
    swipe(right.card, 160);
    expect(right.onApprove).toHaveBeenCalledWith(CLAIM);
    expect(right.onReject).not.toHaveBeenCalled();
  });

  it('opens the reason on a long swipe left', () => {
    const left = renderCard();
    swipe(left.card, -160);
    expect(left.onReject).toHaveBeenCalledWith(CLAIM);
    expect(left.onApprove).not.toHaveBeenCalled();
    expect(left.card.style.transform).toBe('');
  });

  it('springs back on a short swipe, leaves vertical scrolling and the mouse alone', () => {
    const { card, onApprove, onReject } = renderCard();
    swipe(card, 60);
    swipe(card, 30, 120);
    swipe(card, 200, 0, 'mouse');
    expect(onApprove).not.toHaveBeenCalled();
    expect(onReject).not.toHaveBeenCalled();
    expect(card.style.transform).toBe('');
  });

  it('shows a decided claim with its status and reason, without actions or swipe', () => {
    const decided = { ...CLAIM, status: 'REJECTED', decisionNote: 'Немає печатки.', decidedBy: 'Кренцін М. Д.' } as ClaimDto;
    const { card, onReject } = renderCard(decided);
    expect(screen.getByText(/Відхилено/)).toBeInTheDocument();
    expect(screen.getByText('«Немає печатки.»')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Погодити/ })).not.toBeInTheDocument();
    swipe(card, -200);
    expect(onReject).not.toHaveBeenCalled();
  });
});
