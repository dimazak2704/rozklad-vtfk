import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import InvitePage from './InvitePage';

function renderAt(token: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/invite/:token" element={<InvitePage />} />
    </Routes>,
    { route: `/invite/${token}` },
  );
}

describe('Реєстрація за запрошенням', () => {
  it('речення про логін і пароль та про диспетчера розділені пробілом, а не злиплися', async () => {
    renderAt('demo');
    const intro = await screen.findByText(/^Запрошення для/);
    expect(intro).toHaveTextContent(/придумайте логін і пароль\. Диспетчер пароля не бачить\./);
    expect(intro.textContent).not.toMatch(/пароль\.Диспетчер/);
  });
});

describe('Реєстрація за запрошенням: фонове оновлення не вдалося', () => {
  it('напівзаповнена форма лишається', async () => {
    const { queryClient } = renderAt('demo');
    await userEvent.type(await screen.findByRole('textbox', { name: /^Логін/ }), 'krentsin');
    server.use(http.get(apiPath('/*'), () => problem({ status: 503, detail: 'Збій' })));
    await act(async () => {
      await queryClient.refetchQueries();
      // TanStack сповіщає компоненти наступним тактом: інакше перевірили б екран до перемальовування
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByRole('textbox', { name: /^Логін/ })).toHaveValue('krentsin');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
