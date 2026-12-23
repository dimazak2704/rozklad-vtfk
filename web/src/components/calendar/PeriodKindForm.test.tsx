import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { ConfirmDialogHost } from '@/components/ui';
import { setMockTelegram } from '@/mocks/features';
import type { PeriodKindDto } from '@/api/types';
import { PERIOD_KINDS } from '@/mocks/fixtures/calendar';
import { renderWithProviders } from '@/test/render';
import { PeriodKindFormDialog } from './PeriodKindForm';

const kindOf = (code: string) => ({ ...PERIOD_KINDS.find((k) => k.code === code), usage: 0 }) as PeriodKindDto;

describe('PeriodKindFormDialog: приклад примітки', () => {
  it('НС — примітка з назвою курсу «Основи національного спротиву», як у розпорядженні, а не з назвою виду', async () => {
    renderWithProviders(<PeriodKindFormDialog kind={kindOf('НС')} open onOpenChange={() => {}} />);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('4КІ1 – Основи національного спротиву з 16.11.26р. по 27.11.26 р., ауд. 401')).toBeInTheDocument();
    expect(within(dialog).queryByText(/4КІ1 – Національний спротив/)).not.toBeInTheDocument();
  });

  it('вид без відомої назви періоду — приклад з назвою виду', async () => {
    renderWithProviders(<PeriodKindFormDialog kind={kindOf('ЗУ')} open onOpenChange={() => {}} />);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('4КІ1 – Збори з 16.11.26р. по 27.11.26 р., ауд. 401')).toBeInTheDocument();
  });
});

describe('PeriodKindFormDialog: підказка до назви', () => {
  it('бот вимкнено — про бота не згадує', async () => {
    renderWithProviders(<PeriodKindFormDialog kind={kindOf('ЗУ')} open onOpenChange={() => {}} />);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Її бачать на сайті: «Збори: назва періоду»')).toBeInTheDocument();
    expect(within(dialog).queryByText(/бот/)).not.toBeInTheDocument();
  });

  it('бот увімкнено — каже, що назву бачить і бот', async () => {
    setMockTelegram(true);
    renderWithProviders(<PeriodKindFormDialog kind={kindOf('ЗУ')} open onOpenChange={() => {}} />);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Її бачать сайт і бот: «Збори: назва періоду»')).toBeInTheDocument();
  });
});

describe('PeriodKindFormDialog: введене не губиться', () => {
  async function newKind() {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderWithProviders(
      <>
        <PeriodKindFormDialog kind={null} open onOpenChange={onOpenChange} />
        <ConfirmDialogHost />
      </>,
    );
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /^Код/ }), 'ЯЦ');
    await user.type(within(dialog).getByRole('textbox', { name: /^Назва/ }), 'Тестовий вид');
    const save = () => user.click(within(dialog).getByRole('button', { name: 'Додати вид' }));
    return { user, dialog, save, onOpenChange, alias: within(dialog).getByRole('textbox', { name: 'Новий псевдонім' }) };
  }

  it('псевдонім без «Додати» зберігається разом із видом; неправильний — спершу помилка біля поля', async () => {
    const { user, dialog, save, onOpenChange, alias } = await newKind();
    await user.type(alias, 'Я Я');
    await save();
    expect(await within(dialog).findByText('Псевдонім — від 1 до 10 літер чи цифр, без пробілів.')).toBeInTheDocument();
    await waitFor(() => expect(alias).toHaveFocus());
    expect(onOpenChange).not.toHaveBeenCalled();

    await user.clear(alias);
    await user.type(alias, 'ЯЯ');
    await save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    const created = (await api.get<PeriodKindDto[]>('/admin/period-kinds')).find((k) => k.code === 'ЯЦ');
    expect(created?.aliases).toEqual(['ЯЯ']);
  });

  it('псевдонім без «Додати» — незбережена зміна: закриття питає', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderWithProviders(
      <>
        <PeriodKindFormDialog kind={kindOf('ЗУ')} open onOpenChange={onOpenChange} />
        <ConfirmDialogHost />
      </>,
    );
    await user.type(await screen.findByRole('textbox', { name: 'Новий псевдонім' }), 'ЯЯ');
    await user.keyboard('{Escape}');
    const question = await screen.findByRole('alertdialog', { name: 'Закрити без збереження?' });
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(question).getByRole('button', { name: 'Закрити' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('неправильний свій колір — помилка біля поля, вид не збережено', async () => {
    const { user, dialog, save, onOpenChange } = await newKind();
    const color = within(dialog).getByRole('textbox', { name: /Свій колір/ });
    await user.type(color, 'червон');
    await save();
    await waitFor(() => expect(color).toHaveAccessibleDescription('Колір має вигляд #1a2b3c'));
    expect(color).toHaveFocus();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
