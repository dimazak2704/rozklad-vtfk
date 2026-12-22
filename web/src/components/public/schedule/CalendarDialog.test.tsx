import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { CalendarDialog } from './CalendarDialog';

const GROUP = { owner: 'GROUP', id: 'g1', fileName: 'rozklad-4КІ1.ics' } as const;

function open(props: { subgroup: number | null; hasSubgroups: boolean }) {
  renderWithProviders(<CalendarDialog ics={GROUP} label="4КІ1" open onOpenChange={vi.fn()} {...props} />);
  return {
    dialog: screen.getByRole('dialog', { name: 'Пари 4КІ1 у календарі' }),
    phone: screen.getByRole('link', { name: /Календар телефону/ }).getAttribute('href')!,
    google: screen.getByRole('link', { name: /Google Календар/ }).getAttribute('href')!,
  };
}

describe('CalendarDialog: підгрупа', () => {
  it('на сторінці вибрано підгрупу — у календарі ті самі пари, і вікно про це каже', () => {
    const { dialog, phone, google } = open({ subgroup: 1, hasSubgroups: true });
    expect(phone).toMatch(/^webcal:.*\/public\/ics\/group\/g1\.ics\?subgroup=1$/);
    expect(new URL(google).searchParams.get('cid')).toBe(phone);
    expect(dialog).toHaveTextContent('Спільні пари групи й пари 1 підгрупи, як на сторінці.');
  });

  it('підгрупу не вибрано, а в групі вони є — попереджає, що в календарі будуть усі', () => {
    const { dialog, phone } = open({ subgroup: null, hasSubgroups: true });
    expect(phone).toMatch(/g1\.ics$/);
    expect(dialog).toHaveTextContent('Пари всіх підгруп. Щоб була лише ваша, спершу виберіть її в меню «⋯».');
  });

  it('група без підгруп — про них ні слова', () => {
    expect(open({ subgroup: null, hasSubgroups: false }).dialog).not.toHaveTextContent('підгруп');
  });
});
