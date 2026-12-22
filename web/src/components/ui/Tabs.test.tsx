import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './Tabs';

function Page({ onCommit }: { onCommit?: (tab: string, logShown: boolean) => void }) {
  const [tab, setTab] = useState('mine');
  // як ScrollRestoration: дивиться на сторінку в тому самому коміті, що й зміна вкладки
  useLayoutEffect(() => {
    onCommit?.(tab, document.getElementById('log-content') !== null);
  });
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList aria-label="Розділи">
        <TabsTrigger value="mine">Мої листи</TabsTrigger>
        <TabsTrigger value="log">Журнал</TabsTrigger>
      </TabsList>
      <TabsContent value="mine">
        <p>Перемикачі</p>
      </TabsContent>
      <TabsContent value="log">
        <p id="log-content">Записи журналу</p>
      </TabsContent>
    </Tabs>
  );
}

describe('Tabs', () => {
  it('кільце фокуса вкладки з клавіатури має суцільний стиль: outline-none у Tailwind v4 інакше ховає його', () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Перша</TabsTrigger>
          <TabsTrigger value="b">Друга</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab).toHaveClass('focus-visible:outline-2', 'focus-visible:outline-solid');
    }
  });
});

describe('TabsContent', () => {
  it('keepMounted: набране у формі не зникає, коли глянули в іншу вкладку, а до першого показу форми немає', async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="report">
        <TabsList aria-label="Розділи">
          <TabsTrigger value="report">Звіт</TabsTrigger>
          <TabsTrigger value="draft">Чернетка</TabsTrigger>
        </TabsList>
        <TabsContent value="report">Рядки звіту</TabsContent>
        <TabsContent value="draft" keepMounted>
          <input aria-label="Номер" />
        </TabsContent>
      </Tabs>,
    );
    expect(screen.queryByRole('textbox', { hidden: true })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Чернетка' }));
    await user.type(screen.getByRole('textbox', { name: 'Номер' }), '35');
    await user.click(screen.getByRole('tab', { name: 'Звіт' }));
    // сховане — не лише від очей: ні читач екрана, ні Tab туди не потрапляють
    expect(screen.queryByRole('textbox', { name: 'Номер' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Чернетка' }));
    expect(screen.getByRole('textbox', { name: 'Номер' })).toHaveValue('35');
  });

  it('неактивна вкладка прихована й нічого не монтує', () => {
    render(<Page />);
    expect(screen.getByText('Перемикачі')).toBeVisible();
    expect(screen.queryByText('Записи журналу')).toBeNull();
    expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(2);
  });

  it('вміст нової вкладки є вже в тому коміті, що й зміна вкладки (а не кадром пізніше)', async () => {
    const commits: { tab: string; shown: boolean }[] = [];
    render(<Page onCommit={(tab, shown) => commits.push({ tab, shown })} />);
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Журнал' }));
    // кожен коміт з уже вибраним журналом має і його вміст: прокрутку «Назад» відновлюють на повній сторінці
    const withLog = commits.filter((commit) => commit.tab === 'log');
    expect(withLog.length).toBeGreaterThan(0);
    expect(withLog.every((commit) => commit.shown)).toBe(true);
    expect(screen.getByText('Записи журналу')).toBeVisible();
    expect(screen.queryByText('Перемикачі')).toBeNull();
  });

  it('без value працює з defaultValue', async () => {
    render(
      <Tabs defaultValue="a">
        <TabsList aria-label="Розділи">
          <TabsTrigger value="a">А</TabsTrigger>
          <TabsTrigger value="b">Б</TabsTrigger>
        </TabsList>
        <TabsContent value="a">Вміст А</TabsContent>
        <TabsContent value="b">Вміст Б</TabsContent>
      </Tabs>,
    );
    expect(screen.getByText('Вміст А')).toBeVisible();
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Б' }));
    expect(screen.getByText('Вміст Б')).toBeVisible();
    expect(screen.queryByText('Вміст А')).toBeNull();
  });
});
