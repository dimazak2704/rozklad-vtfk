import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_LIMITS } from '@/api/settings-limits';
import type { SettingsDto } from '@/api/types';
import { notify } from '@/components/ui';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { SettingsForm } from './SettingsForm';

vi.setConfig({ testTimeout: 20_000 });

const settings: SettingsDto = {
  approvalMode: 'CONFIRM',
  confirmTimeoutMinutes: 15,
  signatoryPosition: 'Заступник директора з НР',
  signatoryName: 'Микола ПОЛІЩУК',
  collegeName: 'Вінницький технічний фаховий коледж',
  hoursPerPair: 2,
  showTeacherFullNames: false,
  changesHistoryDays: 7,
  activeBellProfileId: null,
  version: 0,
};

beforeEach(() => resetMockStores());

describe('налаштування: фокус після панелі «Є незбережені зміни»', () => {
  it('«Зберегти» прибирає панель — фокус повертається до поля, яке змінювали, а не падає на сторінку', async () => {
    server.use(http.put(apiPath('/admin/settings'), async ({ request }) => HttpResponse.json({ ...(await request.json() as SettingsDto), version: 1 })));
    const user = userEvent.setup();
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    const position = screen.getByRole('textbox', { name: /Посада підписанта/ });
    await user.clear(position);
    await user.type(position, 'Директор');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));

    await waitFor(() => expect(screen.queryByText('Є незбережені зміни')).not.toBeInTheDocument());
    await waitFor(() => expect(position).toHaveFocus());
    expect(position).toHaveValue('Директор');
  });

  it('«Скасувати зміни» повертає значення й фокус до поля', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    const name = screen.getByRole('textbox', { name: /Імʼя підписанта/ });
    await user.type(name, 'О');
    await user.click(screen.getByRole('button', { name: /Скасувати/ }));

    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveValue('Микола ПОЛІЩУК');
  });
});

describe('налаштування: їх тим часом змінив хтось інший', () => {
  const COLLEGE = 'Вінницький фаховий коледж';
  const fresh: SettingsDto = { ...settings, collegeName: COLLEGE, signatoryName: 'Олена КОВАЛЬ', version: 5 };
  const form = (value: SettingsDto) => <SettingsForm settings={value} guardNavigation={false} numbering={null} ai={null} />;
  const field = (name: RegExp) => screen.getByRole('textbox', { name });
  const save = () => screen.getByRole('button', { name: 'Зберегти' });

  /** Сервер, на якому вже лежить `fresh`: стару версію відхиляє, нову зберігає. Повертає отримані тіла PUT. */
  function changedServer() {
    const sent: SettingsDto[] = [];
    server.use(
      http.get(apiPath('/admin/settings'), () => HttpResponse.json(fresh)),
      http.put(apiPath('/admin/settings'), async ({ request }) => {
        const body = (await request.json()) as SettingsDto;
        sent.push(body);
        if (body.version !== fresh.version) return problem({ status: 409, slug: 'stale-data' });
        return HttpResponse.json({ ...body, version: body.version + 1 });
      }),
    );
    return sent;
  }

  it('незмінена форма переймає свіжі значення й версію', async () => {
    const sent = changedServer();
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(form(settings));
    rerender(form(fresh));
    await waitFor(() => expect(field(/Назва коледжу/)).toHaveValue(COLLEGE));
    expect(screen.queryByText('Є незбережені зміни')).not.toBeInTheDocument();

    await user.type(field(/Посада підписанта/), '!');
    await user.click(save());
    await waitFor(() => expect(sent.map((body) => body.version)).toEqual([5]));
  });

  it('старіші дані з кешу форму назад не відкочують', async () => {
    const { rerender } = renderWithProviders(form(fresh));
    rerender(form(settings));
    await act(async () => {});
    expect(field(/Назва коледжу/)).toHaveValue(COLLEGE);
  });

  it('після 409 введене лишається, решта полів — свіжі, і друге збереження проходить', async () => {
    const sent = changedServer();
    const user = userEvent.setup();
    renderWithProviders(form(settings));
    await user.clear(field(/Посада підписанта/));
    await user.type(field(/Посада підписанта/), 'Директор');
    await user.click(save());

    await waitFor(() => expect(field(/Назва коледжу/)).toHaveValue(COLLEGE));
    expect(field(/Імʼя підписанта/)).toHaveValue('Олена КОВАЛЬ');
    expect(field(/Посада підписанта/)).toHaveValue('Директор');
    expect(screen.getByText('Є незбережені зміни')).toBeInTheDocument();

    await user.click(save());
    await waitFor(() => expect(screen.queryByText('Є незбережені зміни')).not.toBeInTheDocument());
    expect(sent.map((body) => body.version)).toEqual([0, 5]);
    // чужі зміни не перезаписано старими значеннями
    expect(sent[1]).toMatchObject({ signatoryPosition: 'Директор', collegeName: COLLEGE, signatoryName: 'Олена КОВАЛЬ' });
  });

  it('колега вже зберіг те саме: зберігати нічого, і сповіщення не просить зберегти ще раз', async () => {
    changedServer();
    const warning = vi.spyOn(notify, 'warning');
    const user = userEvent.setup();
    renderWithProviders(form(settings));
    await user.clear(field(/Назва коледжу/));
    await user.type(field(/Назва коледжу/), COLLEGE);
    await user.click(save());
    await waitFor(() => expect(field(/Імʼя підписанта/)).toHaveValue('Олена КОВАЛЬ'));
    expect(screen.queryByText('Є незбережені зміни')).not.toBeInTheDocument();
    expect(warning).toHaveBeenCalledExactlyOnceWith('Налаштування щойно змінив хтось інший', { description: 'Ваші правки там уже є, решту оновлено.' });
    warning.mockRestore();
  });

  it('після 409 «Скасувати зміни» повертає до свіжих значень, а не до тих, що були при відкритті', async () => {
    changedServer();
    const user = userEvent.setup();
    renderWithProviders(form(settings));
    await user.clear(field(/Назва коледжу/));
    await user.type(field(/Назва коледжу/), 'Мій коледж');
    await user.click(save());
    await waitFor(() => expect(field(/Імʼя підписанта/)).toHaveValue('Олена КОВАЛЬ'));
    expect(field(/Назва коледжу/)).toHaveValue('Мій коледж');
    await user.click(screen.getByRole('button', { name: /Скасувати/ }));
    expect(field(/Назва коледжу/)).toHaveValue(COLLEGE);
  });

  it('свіжі налаштування не завантажились — введене на місці, наступна спроба знову їх перечитує', async () => {
    const sent = changedServer();
    server.use(http.get(apiPath('/admin/settings'), () => problem({ status: 503 }), { once: true }));
    const user = userEvent.setup();
    renderWithProviders(form(settings));
    await user.type(field(/Посада підписанта/), '!');
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await waitFor(() => expect(save()).toBeEnabled());
    expect(field(/Посада підписанта/)).toHaveValue('Заступник директора з НР!');
    await user.click(save());
    await waitFor(() => expect(field(/Назва коледжу/)).toHaveValue(COLLEGE));
    expect(field(/Посада підписанта/)).toHaveValue('Заступник директора з НР!');
  });
});

it('межі чисел видно в підказках до помилки', () => {
  renderWithProviders(
    <SettingsForm settings={{ ...settings, teacherMaxPairsPerDay: 4, fridayMaxPairs: 3 }} guardNavigation={false} numbering={null} ai={null} />,
  );
  const hints = [
    ['hoursPerPair', /^Годин за пару/],
    ['teacherMaxPairsPerDay', /^Найбільше пар на день/],
    ['fridayMaxPairs', /^Максимум пар у пʼятницю/],
    ['changesHistoryDays', /^Історія замін/],
  ] as const;
  for (const [key, name] of hints) {
    const { min, max } = SETTINGS_LIMITS[key];
    expect(screen.getByRole('spinbutton', { name })).toHaveAccessibleDescription(new RegExp(`Від ${min} до ${max}\\D`));
  }
});
