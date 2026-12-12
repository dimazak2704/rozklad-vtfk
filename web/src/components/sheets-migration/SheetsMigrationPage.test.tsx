import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { teacherNamed } from "@/mocks/fixtures";
import {
  demoGradebookId,
  setMockGradebookViewer,
} from "@/mocks/handlers/gradebook";
import { setMockStandTime } from "@/mocks/handlers/meta";
import { apiPath, problem } from "@/mocks/kit";
import { server } from "@/mocks/server";
import { renderWithProviders } from "@/test/render";
import SheetsMigrationPage from "./SheetsMigrationPage";

/** jsdom's File and FormData do not serialise through Node's fetch: use the native ones (see roster-import.test.ts). */
async function useNativeMultipart() {
  const nodeBuffer = "node:buffer";
  const { File: NodeFile } = (await import(/* @vite-ignore */ nodeBuffer)) as {
    File: typeof File;
  };
  const native = await new Request("http://localhost/", {
    method: "POST",
    body: new URLSearchParams("a=1"),
  }).formData();
  vi.stubGlobal("File", NodeFile);
  vi.stubGlobal("FormData", native.constructor);
}

const STP = () => demoGradebookId("СТП");

function renderPage(id = STP()) {
  return renderWithProviders(
    <Routes>
      <Route
        path="/me/journal/:gradebookId/migrate"
        element={<SheetsMigrationPage />}
      />
      <Route path="/me/journal/:gradebookId" element={<p>Журнал відкрито</p>} />
    </Routes>,
    { route: `/me/journal/${id}/migrate` },
  );
}

const xlsx = (name = "journal-4ki1.xlsx") =>
  new File(["PK synthetic"], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

async function recognise(
  user: ReturnType<typeof userEvent.setup>,
  file = xlsx(),
) {
  await screen.findByRole("heading", { name: "Файл старого журналу" });
  await user.upload(screen.getByLabelText("Вибрати файл журналу"), file);
  await user.click(screen.getByRole("button", { name: "Розпізнати" }));
  await screen.findByRole(
    "heading",
    { name: "Куди йдуть стовпці" },
    { timeout: 5000 },
  );
}

beforeEach(async () => {
  await useNativeMultipart();
  setMockStandTime("2026-11-19T08:00:00Z");
  setMockGradebookViewer({
    teacherId: teacherNamed("Кренцін").id,
    admin: false,
  });
});

describe("SheetsMigrationPage", () => {
  it("walks file → columns → students → check → apply, then undoes the whole import", async () => {
    const user = userEvent.setup();
    renderPage();
    await recognise(user);

    // the ribbon names every sheet column with its tone, the unresolved one too
    const ribbon = screen.getByRole("list", { name: "Стовпці таблиці" });
    expect(
      within(ribbon).getByRole("button", {
        name: /Л\.р\.\?: пару не знайдено/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/варто перевірити/)).toBeInTheDocument();

    // re-target the unresolved column onto a free lesson
    await user.click(
      screen.getByRole("button", { name: /Л\.р\.\? → Пару не вибрано/ }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: /Стовпець .* «Л\.р\.\?»/,
    });
    const free = within(dialog)
      .getAllByRole("radio")
      .find(
        (radio) =>
          !radio.closest("label")?.textContent?.includes("Зараз тут") &&
          (radio as HTMLInputElement).value !== "__skip__",
      );
    expect(free).toBeTruthy();
    await user.click(free as HTMLElement);
    await user.click(within(dialog).getByRole("button", { name: "Готово" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Л\.р\.\? → .*Ваш вибір/ }),
      ).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Далі" }));
    await screen.findByRole("heading", { name: "Хто є хто" });
    // the fuzzy row asks for a confirmation
    const confirm = screen.getByRole("button", { name: /^Так, це / });
    await user.click(confirm);
    await waitFor(() =>
      expect(
        screen.getByText(
          "Рядки нижче без вашого вибору не перенесемо. Решту зіставлено напевно.",
        ),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/повторює рядок/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Далі" }));
    await screen.findByRole("heading", { name: "Що потрапить у журнал" });
    const region = screen.getByRole("region", {
      name: "Попередній перегляд перенесення",
    });
    expect(within(region).getAllByText(/: нова$/).length).toBeGreaterThan(0);
    expect(
      within(region).getByText(/: не підходить для журналу$/),
    ).toBeInTheDocument();

    const applyButton = await screen.findByRole(
      "button",
      { name: /^Перенести \d+/ },
      { timeout: 5000 },
    );
    await waitFor(() => expect(applyButton).toBeEnabled());
    await user.click(applyButton);
    await screen.findByRole("heading", { name: "Перенесено" });
    expect(
      screen.getByRole("link", { name: "Відкрити журнал" }),
    ).toHaveAttribute("href", `/me/journal/${STP()}`);

    await user.click(
      screen.getByRole("button", { name: "Скасувати перенесення" }),
    );
    const undoDialog = await screen.findByRole("dialog", {
      name: "Скасувати перенесення?",
    });
    await user.click(
      within(undoDialog).getByRole("button", { name: "Скасувати перенесення" }),
    );
    await screen.findByText(
      "Перенесення скасовано: журнал такий, як був до нього.",
    );
    expect(
      screen.getByRole("button", { name: "Перенести інший файл" }),
    ).toBeInTheDocument();
  }, 30_000);

  it("refuses an ODS file before sending it", async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderPage();
    await screen.findByRole("heading", { name: "Файл старого журналу" });
    await user.upload(
      screen.getByLabelText("Вибрати файл журналу"),
      new File(["x"], "journal.ods"),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Файли ODS не читаються",
    );
    expect(screen.getByRole("button", { name: "Розпізнати" })).toBeDisabled();
  });

  it("shows the server problem when the layout is not found", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "Файл старого журналу" });
    await user.upload(
      screen.getByLabelText("Вибрати файл журналу"),
      xlsx("layout-missing.xlsx"),
    );
    await user.click(screen.getByRole("button", { name: "Розпізнати" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не знайшли стовпця з прізвищами",
    );
    expect(
      screen.getByRole("heading", { name: "Файл старого журналу" }),
    ).toBeInTheDocument();
  });

  it("a changed journal asks to check again and re-reads the same file", async () => {
    const user = userEvent.setup();
    renderPage();
    await recognise(user);
    await user.click(screen.getByRole("button", { name: "Далі" }));
    await user.click(screen.getByRole("button", { name: "Далі" }));
    await screen.findByRole("heading", { name: "Що потрапить у журнал" });

    server.use(
      http.post(apiPath("/me/journal/gradebooks/:id/migration/apply"), () =>
        problem({
          status: 409,
          code: "SHEETS_REVISION_CHANGED",
          detail:
            "Поки ви переглядали, журнал змінився. Перевірте перенесення ще раз.",
        }),
      ),
    );
    const applyButton = await screen.findByRole("button", {
      name: /^Перенести \d+/,
    });
    await waitFor(() => expect(applyButton).toBeEnabled());
    await user.click(applyButton);
    expect(
      await screen.findByText(
        "Поки ви переглядали, журнал змінився. Перевірте перенесення ще раз.",
      ),
    ).toBeInTheDocument();
    server.resetHandlers();

    await user.click(screen.getByRole("button", { name: "Перевірити заново" }));
    await waitFor(() =>
      expect(screen.queryByText(/журнал змінився/)).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^Перенести \d+/ }),
      ).toBeEnabled(),
    );
  }, 20_000);

  it("a teacher who only views the gradebook is told so", async () => {
    setMockGradebookViewer({
      teacherId: teacherNamed("Непийвода").id,
      admin: false,
    });
    renderPage();
    expect(
      await screen.findByText(
        /Переносити старий журнал може лише викладач цієї дисципліни/,
      ),
    ).toBeInTheDocument();
  });

  it("an ADMIN must give a reason before applying", async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const user = userEvent.setup();
    renderPage();
    await recognise(user);
    await user.click(screen.getByRole("button", { name: "Далі" }));
    await user.click(screen.getByRole("button", { name: "Далі" }));
    await screen.findByRole("heading", { name: "Що потрапить у журнал" });
    expect(await screen.findByText("Вкажіть причину")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Перенести/ })).toBeDisabled();
    await user.type(
      screen.getByRole("textbox", { name: /Причина/ }),
      "Перенесення старого журналу",
    );
    const applyButton = screen.getByRole("button", { name: /^Перенести \d+/ });
    await waitFor(() => expect(applyButton).toBeEnabled());
    await user.click(applyButton);
    await screen.findByRole("heading", { name: "Перенесено" });

    // the undo is audited too: its own reason, empty every time the dialog opens
    await user.click(
      screen.getByRole("button", { name: "Скасувати перенесення" }),
    );
    let undoDialog = await screen.findByRole("dialog", {
      name: "Скасувати перенесення?",
    });
    expect(
      within(undoDialog).getByRole("button", { name: "Скасувати перенесення" }),
    ).toBeDisabled();
    await user.type(
      within(undoDialog).getByRole("textbox", { name: /Причина/ }),
      "Помилковий файл",
    );
    await user.click(
      within(undoDialog).getByRole("button", { name: "Залишити" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Скасувати перенесення" }),
    );
    undoDialog = await screen.findByRole("dialog", {
      name: "Скасувати перенесення?",
    });
    expect(
      within(undoDialog).getByRole("textbox", { name: /Причина/ }),
    ).toHaveValue("");
    await user.type(
      within(undoDialog).getByRole("textbox", { name: /Причина/ }),
      "Помилковий файл",
    );
    await user.click(
      within(undoDialog).getByRole("button", { name: "Скасувати перенесення" }),
    );
    await screen.findByText(
      "Перенесення скасовано: журнал такий, як був до нього.",
    );
  }, 30_000);

  it("an undo refused because a cell changed keeps the import undoable", async () => {
    const user = userEvent.setup();
    renderPage();
    await recognise(user);
    await user.click(screen.getByRole("button", { name: "Далі" }));
    await user.click(screen.getByRole("button", { name: "Далі" }));
    const applyButton = await screen.findByRole(
      "button",
      { name: /^Перенести \d+/ },
      { timeout: 5000 },
    );
    await waitFor(() => expect(applyButton).toBeEnabled());
    await user.click(applyButton);
    await screen.findByRole("heading", { name: "Перенесено" });

    server.use(
      http.post(
        apiPath("/me/journal/gradebooks/:id/migration/imports/:importId/undo"),
        () =>
          problem({
            status: 409,
            code: "SHEETS_UNDO_CONFLICT",
            detail:
              "Частину клітинок уже змінили. Скасувати все разом не можна.",
          }),
      ),
    );
    await user.click(
      screen.getByRole("button", { name: "Скасувати перенесення" }),
    );
    const undoDialog = await screen.findByRole("dialog", {
      name: "Скасувати перенесення?",
    });
    await user.click(
      within(undoDialog).getByRole("button", { name: "Скасувати перенесення" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Скасувати перенесення?" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByText(
        "Перенесення скасовано: журнал такий, як був до нього.",
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Скасувати перенесення" }),
    ).toBeEnabled();
  }, 30_000);
});
