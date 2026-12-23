import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { AiUsageDto } from '@/api/types';
import { AiInfo } from '@/components/admin-daily/settings/ReadOnlyBlocks';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { AiUsageWidget } from './AiUsageWidget';
import { usdShort } from './labels';
import { UploadPanel } from './UploadPanel';

/** На сервері немає ключа: importer так само віддає моделі й бюджет, але enabled = false. */
beforeEach(async () => {
  const usage = await api.get<AiUsageDto>('/import/ai/usage');
  server.use(http.get(apiPath('/import/ai/usage'), () => HttpResponse.json({ ...usage, enabled: false })));
});

const pick = async (name: string) => {
  const user = userEvent.setup({ applyAccept: false });
  const { container } = renderWithProviders(<UploadPanel onUploaded={vi.fn()} />);
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('немає поля файла');
  await user.upload(input, new File(['x'], name));
  return screen.findByRole('button', { name: 'Завантажити й розібрати' });
};

describe('ШІ вимкнено на сервері', () => {
  it('«Імпорт» каже, що працює без ШІ, а не показує нулі й моделі', async () => {
    renderWithProviders(<AiUsageWidget />);
    const block = await screen.findByRole('region', { name: 'ШІ вимкнено' });
    expect(within(block).getByText(/Фото, скани й навчальні плани зараз не розпізнати/)).toBeInTheDocument();
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Моделі' })).not.toBeInTheDocument();
  });

  it('«Налаштування» кажуть стан і яким ключем увімкнути', async () => {
    renderWithProviders(<AiInfo />);
    expect(await screen.findByText('ШІ вимкнено.')).toBeInTheDocument();
    expect(screen.getByText('ANTHROPIC_API_KEY')).toBeInTheDocument();
    expect(screen.queryByText('Модель для тексту')).not.toBeInTheDocument();
  });

  it('фото розпорядження не завантажити: пояснення й що робити замість', async () => {
    const button = await pick('розпорядження 58.jpg');
    expect(await screen.findByText('Фото, скан і PDF читає ШІ, а його вимкнено. Завантажте розпорядження у Word (DOCX).')).toBeInTheDocument();
    // ШІ вимкнено — і про витрату його бюджету не кажемо (читачеві екрана підказка звучала б разом із помилкою)
    expect(screen.queryByText(/витрачає бюджет ШІ/)).not.toBeInTheDocument();
    expect(button).toBeDisabled();
  });

  it('навчальний план не завантажити й у Excel: його читає лише модель', async () => {
    const button = await pick('навчальний план КІ.xlsx');
    expect(await screen.findByText('Навчальний план читає ШІ, а його вимкнено. Внесіть години в «Навантаженні».')).toBeInTheDocument();
    expect(button).toBeDisabled();
  });

  it('розклад у Excel імпортується без ШІ як завжди', async () => {
    const button = await pick('Розклад 2026-2027.xlsx');
    await vi.waitFor(() => expect(button).toBeEnabled());
    expect(screen.queryByText(/читає ШІ/)).not.toBeInTheDocument();
  });
});

it('витрати ШІ в завданнях — тим самим записом, що й у «Налаштуваннях»', () => {
  const plain = (value: number) => usdShort(value).replace(/\s/g, ' ');
  expect([0, 0.004, 0.04, 2].map(plain)).toEqual(['0,00 $', '< 0,01 $', '0,04 $', '2,00 $']);
});
