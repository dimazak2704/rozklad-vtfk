import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { GradebookLabelDto, GradebookLabelRequest, GradebookMarkDto, GradebookMarkRequest } from '@/api/types';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { TEST_MARK_ABSENT } from '@/test/gradebook';
import { LabelDialog, MarkDialog } from './DictionaryForms';

const OWN_LABEL: GradebookLabelDto = {
  id: 'label-own',
  scope: 'TEACHER',
  target: 'CELL',
  name: 'Відпрацьовано',
  meaning: 'Пропуск відпрацьовано',
  colorToken: 'add',
  visibleToStudent: true,
  active: true,
  position: 1,
  version: 3,
};

describe('«Поважна причина» в позначці', () => {
  it('є лише в позначці пропуску й іде в запит; знятий «пропуск» не надсилає поважну причину', async () => {
    const bodies: GradebookMarkRequest[] = [];
    server.use(
      http.post(apiPath('/me/journal/marks'), async ({ request }) => {
        const body = (await request.json()) as GradebookMarkRequest;
        bodies.push(body);
        return HttpResponse.json({ ...TEST_MARK_ABSENT, id: 'mark-new', scope: 'TEACHER', ...body } as GradebookMarkDto, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<MarkDialog mark={null} open onOpenChange={() => undefined} />);
    const dialog = await screen.findByRole('dialog', { name: 'Нова позначка' });
    expect(within(dialog).queryByRole('checkbox', { name: /Поважна причина/ })).not.toBeInTheDocument();

    await user.type(within(dialog).getByRole('textbox', { name: /Код/ }), 'нп');
    await user.type(within(dialog).getByRole('textbox', { name: /Що означає/ }), 'Хворів, є довідка');
    await user.click(within(dialog).getByRole('checkbox', { name: /Це пропуск/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Поважна причина/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Додати позначку' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ code: 'нп', absence: true, excused: true });
  });

  it('прапорець без пропуску не надсилається як true', async () => {
    const bodies: GradebookMarkRequest[] = [];
    server.use(
      http.put(apiPath('/me/journal/marks/:id'), async ({ request }) => {
        const body = (await request.json()) as GradebookMarkRequest;
        bodies.push(body);
        return HttpResponse.json({ ...TEST_MARK_ABSENT, ...body } as GradebookMarkDto);
      }),
    );
    const user = userEvent.setup();
    const mark: GradebookMarkDto = { ...TEST_MARK_ABSENT, id: 'mark-own', scope: 'TEACHER', code: 'хв', meaning: 'Хворів', excused: true, builtin: false };
    renderWithProviders(<MarkDialog mark={mark} open onOpenChange={() => undefined} />);
    const dialog = await screen.findByRole('dialog', { name: 'Позначка «хв»' });
    expect(within(dialog).getByRole('checkbox', { name: /Поважна причина/ })).toBeChecked();
    await user.click(within(dialog).getByRole('checkbox', { name: /Це пропуск/ }));
    expect(within(dialog).queryByRole('checkbox', { name: /Поважна причина/ })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ absence: false, excused: false, version: mark.version });
  });
});

describe('«Видно студенту» в мітці', () => {
  it('показує збережений прапорець і надсилає змінений', async () => {
    const bodies: GradebookLabelRequest[] = [];
    server.use(
      http.put(apiPath('/me/journal/labels/:id'), async ({ request }) => {
        const body = (await request.json()) as GradebookLabelRequest;
        bodies.push(body);
        return HttpResponse.json({ ...OWN_LABEL, ...body, version: 4 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<LabelDialog label={OWN_LABEL} open onOpenChange={() => undefined} />);
    const dialog = await screen.findByRole('dialog', { name: 'Мітка «Відпрацьовано»' });
    const visible = within(dialog).getByRole('checkbox', { name: /Видно студенту/ });
    expect(visible).toBeChecked();
    await user.click(visible);
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ visibleToStudent: false, version: 3 });
  });

  it('нова мітка типово не видна студентові', async () => {
    renderWithProviders(<LabelDialog label={null} open onOpenChange={() => undefined} />);
    const dialog = await screen.findByRole('dialog', { name: 'Нова мітка' });
    expect(within(dialog).getByRole('checkbox', { name: /Видно студенту/ })).not.toBeChecked();
  });
});
