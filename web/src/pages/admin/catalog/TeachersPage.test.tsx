import { screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import RoomsPage from './RoomsPage';
import { teacherCaption } from '@/components/catalog/names';
import TeachersPage from './TeachersPage';

/**
 * На телефоні довідник — список рядків (`mobileRow`), а не стос таблиці: у стосі «⋯» займав шість рядків сітки
 * і рядок лише з прізвищем виходив на 69 px з кнопкою нижче за імʼя. Список у jsdom є поруч із таблицею
 * (ховає його CSS), тож перевіряємо саме його.
 */
describe('довідники на телефоні', () => {
  it('викладач — рядок списку з іменем і власною кнопкою дій', async () => {
    renderWithProviders(<TeachersPage />, { route: '/admin/catalog/teachers?q=Алексєєнко' });

    const list = await screen.findByRole('list', { name: 'Викладачі коледжу' });
    const item = within(list).getByText('Алексєєнко').closest('li') as HTMLElement;
    expect(within(item).getByRole('button', { name: 'Дії: Алексєєнко' })).toBeInTheDocument();
    // без «Підпис: значення» зі стосу таблиці
    expect(item).not.toHaveTextContent(/Вхід у систему/);
  });

  it('викладач з відомим імʼям — «Прізвище Імʼя По батькові», під ним — як його написано в розкладі', async () => {
    renderWithProviders(<TeachersPage />, { route: '/admin/catalog/teachers?q=Кренцін' });

    const list = await screen.findByRole('list', { name: 'Викладачі коледжу' });
    const item = within(list).getByText(/^Кренцін\sМихайло\sДмитрович$/).closest('li') as HTMLElement;
    expect(within(item).getByText('у розкладі: Кренцін')).toBeInTheDocument();
  });

  it('аудиторія — рядок списку з номером і кнопкою дій', async () => {
    renderWithProviders(<RoomsPage />, { route: '/admin/catalog/rooms?q=301' });

    const list = await screen.findByRole('list', { name: 'Аудиторії коледжу' });
    const item = within(list).getByText('301').closest('li') as HTMLElement;
    expect(within(item).getByRole('button', { name: 'Дії: аудиторія 301' })).toBeInTheDocument();
  });
});

function LocationProbe() {
  return <output data-testid="location">{useLocation().search}</output>;
}

describe('викладачі: сторінка з адреси', () => {
  it('такої сторінки вже немає — показує останню наявну, а не «Викладачів ще немає»', async () => {
    renderWithProviders(
      <>
        <TeachersPage />
        <LocationProbe />
      </>,
      { route: '/admin/catalog/teachers?page=99' },
    );
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\?page=[1-9]$/));
    const table = await screen.findByRole('table', { name: 'Викладачі коледжу' });
    expect((await within(table).findAllByRole('rowheader')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Викладачів ще немає/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Наступна сторінка' })).toBeDisabled();
  });
});

describe('викладачі: назва рядка й підпис під нею', () => {
  it('окремої колонки «На сайті» немає — інше імʼя на сайті стоїть у підписі', async () => {
    renderWithProviders(<TeachersPage />, { route: '/admin/catalog/teachers?q=Кренцін' });
    const table = await screen.findByRole('table', { name: 'Викладачі коледжу' });
    await within(table).findByText(/^Кренцін\sМихайло\sДмитрович$/);
    expect(within(table).queryByRole('columnheader', { name: /На сайті/ })).not.toBeInTheDocument();
  });

  it('підпис каже, звідки написання: «у розкладі:», «на сайті:»; те саме написання не повторює', () => {
    const base = { lastName: 'Байдачна', firstName: null, middleName: null, displayName: 'Байдачна' };
    // «Байдачна Ю. В.» у назві рядка і «Байдачна Ю.В.» з таблиць — одне написання
    expect(teacherCaption({ ...base, shortName: 'Байдачна Ю.В.' })).toBeNull();
    expect(teacherCaption({ ...base, shortName: 'Андрух', lastName: 'Андрух', displayName: 'Андрух' })).toBeNull();
    expect(teacherCaption({ ...base, shortName: 'Байдачна Ю.В.', firstName: 'Юлія', middleName: 'Василівна' })).toBe('у розкладі: Байдачна Ю.В.');
    expect(teacherCaption({ ...base, shortName: 'Байдачна Ю.В.', displayName: 'Ю. Байдачна' })).toBe('на сайті: Ю. Байдачна');
    expect(teacherCaption({ ...base, shortName: 'Байдачна', firstName: 'Юлія', displayName: 'Ю. Байдачна' })).toBe(
      'у розкладі: Байдачна · на сайті: Ю. Байдачна',
    );
  });
});
