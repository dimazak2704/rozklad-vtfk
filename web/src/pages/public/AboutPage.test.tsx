import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { qk } from '@/api/queryKeys';
import { setMockTelegram } from '@/mocks/features';
import { renderWithProviders } from '@/test/render';
import AboutPage from './AboutPage';

describe('AboutPage без бота (курсова)', () => {
  it('ні блоку бота, ні QR: викладачам — кабінет і листи на пошту', async () => {
    const { queryClient } = renderWithProviders(<AboutPage />);
    await waitFor(() => expect(queryClient.getQueryData(qk.public.meta())).toBeDefined());
    expect(screen.queryByRole('region', { name: /Telegram-бот/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Telegram/)).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /QR-код/ })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Викладачам' })).toHaveTextContent('Про нові заміни приходить лист на корпоративну пошту.');
  });
});

describe('AboutPage: Telegram-бот', () => {
  it('не обіцяє кнопок одного режиму: у «Призначити й повідомити» бот дає «Добре», а не «Підтверджую»', async () => {
    setMockTelegram(true);
    renderWithProviders(<AboutPage />);
    const bot = await screen.findByRole('region', { name: /Telegram-бот/ });
    expect(bot).toHaveTextContent('Викладачам бот повідомляє про заміни, а відповісти можна однією кнопкою.');
    expect(bot).not.toHaveTextContent('Підтверджую');
  });
});

describe('AboutPage: як читати розклад', () => {
  it('приклад зміни аудиторії називає стан один раз — словом у самій клітинці', () => {
    renderWithProviders(<AboutPage />);
    const legend = screen.getByRole('region', { name: 'Як читати розклад' });
    const sample = within(legend).getAllByRole('listitem').find((item) => item.textContent?.includes('стара → нова'))!;
    const cell = within(sample).getByRole('button');
    // слово стану — у клітинці; поза клітинкою його повторює лише пояснення праворуч
    // видимий текст; опис для читача екрана (.sr-only) стан теж називає, але його не видно
    const visible = { ignore: '.sr-only, script, style' };
    expect(within(cell).getAllByText('Інша аудиторія', visible)).toHaveLength(1);
    expect(within(sample).getAllByText(/Інша аудиторія/, visible)).toHaveLength(2);
  });

  it('пояснює всі стани, які бачить студент: і перенесену пару, і рядки «Вичитано» та «Обʼєднання підгруп»', () => {
    renderWithProviders(<AboutPage />);
    const legend = screen.getByRole('region', { name: 'Як читати розклад' });
    const moved = within(legend).getAllByRole('listitem').find((item) => item.textContent?.includes('на інший час'))!;
    expect(within(moved).getAllByText(/Перенесено/).length).toBeGreaterThan(0);
    expect(legend).toHaveTextContent('Вичитано — години дисципліни закінчилися');
    expect(legend).toHaveTextContent('Обʼєднання підгруп — викладач однієї підгрупи');
  });

  it('пояснює причину заміни так, як її показує сайт, — словами, без кодів розпорядження', () => {
    renderWithProviders(<AboutPage />);
    const legend = screen.getByRole('region', { name: 'Як читати розклад' });
    expect(legend).toHaveTextContent('причину («викладач відсутній», «взаємна заміна») видно в подробицях пари');
    const visible = { ignore: '.sr-only, script, style' };
    expect(within(legend).queryAllByText(/Відп\.|Зв\.зам\./, visible)).toHaveLength(0);
  });
});
