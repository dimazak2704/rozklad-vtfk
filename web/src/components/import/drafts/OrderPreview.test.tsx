import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OrderDraft } from '@/api/import';
import { renderWithProviders } from '@/test/render';
import { OrderPreview } from './OrderPreview';

const draft: OrderDraft = {
  number: 35,
  kind: 'ORDER',
  date: '2026-10-19',
  rows: [
    { section: 'ROOM_CHANGES', groupCode: '4ОП1', pairLabel: '2-3', rowType: 'ROOM_CHANGE', roomText: '204' },
    { section: 'ROOM_CHANGES', groupCode: '4КІ1', pairLabel: '1', rowType: 'ROOM_CHANGE', roomText: '14' },
  ],
  notes: [],
  source: 'AI',
  reviewed: false,
};

describe('розпізнане розпорядження', () => {
  it('обʼєднання підгруп — тим самим реченням, що й у документі, а не заміною викладача', () => {
    const merged: OrderDraft = { ...draft, rows: [{ section: 'CHANGES', groupCode: '1ВЕ', pairLabel: '4', rowType: 'MERGE_SUBGROUPS', toDiscipline: 'Ін.мова', toTeacher: 'Прокопчук' }] };
    renderWithProviders(<OrderPreview draft={merged} />);
    expect(screen.getByRole('cell', { name: 'Об’єднання підгруп: Ін.мова (Прокопчук) — обидві підгрупи' })).toHaveAttribute('colspan', '2');
  });

  it('аудиторія для кількох пар — «2–3 пари», для однієї — «1 пара»', () => {
    renderWithProviders(<OrderPreview draft={draft} />);
    expect(screen.getByText(/^4ОП1, 2–3\sпари — ауд\. 204$/)).toBeInTheDocument();
    expect(screen.getByText(/^4КІ1, 1\sпара — ауд\. 14$/)).toBeInTheDocument();
  });
});
