import { ArrowLeft, ArrowRight, FileInput, ScanSearch } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useGradebook } from "@/api/gradebook";
import { errorMessage, isApiError } from "@/api/errors";
import {
  SHEETS_STALE_CODES,
  sheetsFileProblem,
  useSheetsApply,
  useSheetsCheck,
  useSheetsImports,
  useSheetsPreview,
  useSheetsUndo,
  type SheetsApplyResultDto,
  type SheetsImportDto,
  type SheetsPreviewDto,
} from "@/api/sheets-migration";
import type { Uuid } from "@/api/types";
import { AiBadge } from "@/components/ai";
import { FormAlert } from "@/components/catalog/FormParts";
import {
  BottomActionBar,
  Button,
  buttonClass,
  Field,
  LoadingRegion,
  notify,
  PageErrorScope,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  Textarea,
} from "@/components/ui";
import { countLabel, plural } from "@/lib/labels";
import { CellPreview } from "./CellPreview";
import { ColumnRibbon } from "./ColumnRibbon";
import { ImportHistory, UndoDialog } from "./ImportHistory";
import { SheetDropzone } from "./SheetDropzone";
import { StepRail } from "./StepRail";
import { StudentMatches } from "./StudentMatches";
import {
  assignTarget,
  CELL_FORMS,
  CELL_FORMS_ACC,
  columnsSentence,
  effectiveColumns,
  NO_OVERRIDES,
  overridesKey,
  skippedLines,
  studentSections,
  toRequestOverrides,
  writesSentence,
  type WizardOverrides,
  type WizardStep,
} from "./wizard-model";

const ROW_FORMS = ["рядок", "рядки", "рядків"] as const;

/** Pause after a change before the server re-checks the plan. */
const RECHECK_DELAY_MS = 300;

interface Plan {
  /** The latest answer of the server (preview or dry run). */
  preview: SheetsPreviewDto;
  /** The changes that answer was computed with. */
  checked: string;
}

const STEP_TITLE: Readonly<Record<WizardStep, string>> = {
  file: "Файл старого журналу",
  columns: "Куди йдуть стовпці",
  students: "Хто є хто",
  check: "Що потрапить у журнал",
  done: "Перенесено",
};

/**
 * «Перенести з Google Sheets» (A-01): a teacher brings an old Sheets journal into this gradebook in four steps —
 * the file, the column ribbon (where each sheet column goes, with how sure the server is), the students (confirm a
 * likely match, pick one for a stranger), and the tinted preview — then applies it as one batch with an undo.
 * Every change is re-checked on the server without writing (`dryRun`), so the preview always shows what will be
 * written. On phones each step fills the screen and the actions sit in the bottom bar.
 */
export default function SheetsMigrationPage() {
  const { gradebookId = "" } = useParams();
  const gradebook = useGradebook(gradebookId);
  const imports = useSheetsImports(gradebookId);
  const previewMutation = useSheetsPreview(gradebookId);
  const checkMutation = useSheetsCheck(gradebookId);
  const applyMutation = useSheetsApply(gradebookId);
  const undoMutation = useSheetsUndo(gradebookId);

  const [step, setStep] = useState<WizardStep>("file");
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** A preview that must be made again (the journal changed, or the server forgot it). */
  const [stale, setStale] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [overrides, setOverrides] = useState<WizardOverrides>(NO_OVERRIDES);
  const [overwrite, setOverwrite] = useState(false);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<
    (SheetsApplyResultDto & { appliedAt: string; undone: boolean }) | null
  >(null);
  const [undoTarget, setUndoTarget] = useState<Pick<
    SheetsImportDto,
    "id" | "cells" | "appliedAt"
  > | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  const summary = gradebook.data?.gradebook;
  const needsReason = gradebook.data?.writeNeedsReason ?? false;
  const canManage = summary
    ? summary.role === "OWNER" || summary.role === "ADMIN"
    : true;
  const key = overridesKey(overrides, overwrite);
  const fresh = plan !== null && plan.checked === key;
  const preview = plan?.preview ?? null;
  const columns = useMemo(
    () =>
      preview
        ? effectiveColumns(preview.columns, preview.targets, overrides)
        : [],
    [preview, overrides],
  );
  const sections = preview ? studentSections(preview, overrides) : null;

  // a new step: its heading takes focus (phones: the step replaces the screen)
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [step]);

  const runPreview = useCallback(
    async (target: File, sheet?: string | null, keep?: WizardOverrides) => {
      setProblem(null);
      setStale(null);
      try {
        const answer = await previewMutation.mutateAsync({
          file: target,
          sheet,
        });
        const kept = keep ?? NO_OVERRIDES;
        // the fresh preview carries none of the changes: the re-check effect sends them
        setPlan({
          preview: answer,
          checked: overridesKey(NO_OVERRIDES, false),
        });
        setOverrides(kept);
        if (!keep) setOverwrite(false);
        return true;
      } catch (error) {
        setProblem(errorMessage(error));
        return false;
      }
    },
    [previewMutation],
  );

  const recognise = async () => {
    if (!file) return setProblem("Додайте файл старого журналу.");
    if (await runPreview(file)) setStep("columns");
  };

  /** The journal changed or the server forgot the preview: read the same file again, keep the teacher's choices. */
  const refresh = async () => {
    if (!file) {
      setPlan(null);
      setStep("file");
      return;
    }
    await runPreview(file, preview?.sheet, overrides);
  };

  // the changes differ from the last check: re-check on the server (one request at a time)
  useEffect(() => {
    if (!plan || fresh || checkMutation.isPending || stale || step === "done")
      return;
    const timer = setTimeout(() => {
      const sent = key;
      checkMutation
        .mutateAsync({
          suggestionId: plan.preview.suggestionId,
          gradebookRevision: plan.preview.gradebookRevision,
          overrides: toRequestOverrides(overrides),
          overwrite,
        })
        .then((answer) => {
          setPlan((current) =>
            current && current.preview.suggestionId === answer.suggestionId
              ? { preview: answer, checked: sent }
              : current,
          );
          setProblem(null);
        })
        .catch((error: unknown) => {
          if (
            isApiError(error) &&
            error.code &&
            SHEETS_STALE_CODES.has(error.code)
          ) {
            setStale(error.message);
            return;
          }
          // the same refusal is not retried in a loop: this combination counts as checked, the error stays visible
          setPlan((current) =>
            current ? { ...current, checked: sent } : current,
          );
          setProblem(errorMessage(error));
        });
    }, RECHECK_DELAY_MS);
    return () => clearTimeout(timer);
    // the request reads the values of this same render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    key,
    fresh,
    checkMutation.isPending,
    stale,
    step,
    plan?.preview.suggestionId,
  ]);

  const apply = async () => {
    if (!plan) return;
    setProblem(null);
    try {
      const answer = await applyMutation.mutateAsync({
        suggestionId: plan.preview.suggestionId,
        gradebookRevision: plan.preview.gradebookRevision,
        overrides: toRequestOverrides(overrides),
        overwrite,
        reason: reason.trim() || null,
      });
      const appliedAt = new Date().toISOString();
      setResult({ ...answer, appliedAt, undone: false });
      setStep("done");
      notify.undo(`Перенесено ${countLabel(answer.applied, CELL_FORMS_ACC)}`, {
        undoLabel: "Скасувати",
        // an ADMIN's undo is audited with its own reason: the toast opens the dialog instead of undoing at once
        onUndo: () => {
          const target = {
            id: answer.importId,
            cells: answer.applied,
            appliedAt,
          };
          if (needsReason) setUndoTarget(target);
          else void undo(target, null);
        },
      });
    } catch (error) {
      if (
        isApiError(error) &&
        error.code &&
        SHEETS_STALE_CODES.has(error.code)
      ) {
        setStale(error.message);
        return;
      }
      setProblem(errorMessage(error));
    }
  };

  const undo = async (
    target: Pick<SheetsImportDto, "id" | "cells" | "appliedAt">,
    why: string | null,
  ) => {
    try {
      const answer = await undoMutation.mutateAsync({
        importId: target.id,
        reason: why,
      });
      setUndoTarget(null);
      setResult((current) =>
        current && current.importId === answer.importId
          ? { ...current, undone: true }
          : current,
      );
      notify.success(
        `Перенесення скасовано: повернули ${countLabel(answer.restored, CELL_FORMS_ACC)}`,
      );
    } catch (error) {
      setUndoTarget(null);
      notify.error(error, "Не вдалося скасувати перенесення");
    }
  };

  const startOver = () => {
    setPlan(null);
    setResult(null);
    setFile(null);
    setOverrides(NO_OVERRIDES);
    setOverwrite(false);
    setProblem(null);
    setStale(null);
    setStep("file");
  };

  const onTarget = (index: number, targetId: Uuid | null) => {
    if (!preview) return;
    const next = assignTarget(
      overrides,
      columns,
      preview.targets,
      index,
      targetId,
    );
    setOverrides(next.overrides);
    if (next.displaced)
      notify.info(
        `Стовпець ${next.displaced} тепер не переноситься: його місце зайняв інший.`,
      );
  };

  const onStudent = (row: number, studentId: Uuid | null) => {
    setOverrides((current) => {
      const students = new Map(current.students);
      students.set(row, studentId);
      return { ...current, students };
    });
  };

  const checking = checkMutation.isPending || (plan !== null && !fresh);
  const writes = preview?.summary.writes ?? 0;
  const missingReason = needsReason && reason.trim() === "";
  const canApply =
    fresh &&
    !checking &&
    writes > 0 &&
    !missingReason &&
    !stale &&
    !applyMutation.isPending;
  const back = {
    to: `/me/journal/${gradebookId}`,
    label: summary ? summary.discipline.shortName : "Журнал групи",
  };

  return (
    <div className="flex max-w-5xl min-w-0 flex-col gap-6">
      <PageHeader
        title="Перенести з Google Sheets"
        size="headline"
        back={back}
        meta={
          summary ? (
            <span>
              {summary.discipline.name} ·{" "}
              <span className="font-[650] whitespace-nowrap text-primary">
                {summary.group.code}
              </span>
            </span>
          ) : undefined
        }
      />

      <PageErrorScope queries={[gradebook]}>
        {gradebook.isError ? null : !summary ? (
          <LoadingRegion label="Завантажуємо журнал…">
            <Skeleton className="h-10 w-80 max-w-full rounded-full" />
            <Skeleton className="mt-6 h-48 w-full rounded-panel" />
          </LoadingRegion>
        ) : !canManage ? (
          <p className="text-body text-secondary">
            Переносити старий журнал може лише викладач цієї дисципліни.{" "}
            <Link
              to={back.to}
              className="text-accent underline-offset-4 hover-fine:underline"
            >
              Повернутися до журналу
            </Link>
          </p>
        ) : (
          <div className="flex min-w-0 flex-col gap-6">
            {step !== "done" ? (
              <StepRail
                current={step}
                reachable={(s) => s === "file" || plan !== null}
                onStep={setStep}
              />
            ) : null}

            <section
              aria-labelledby="sheets-step"
              className="flex min-w-0 flex-col gap-4"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2
                    id="sheets-step"
                    ref={heading}
                    tabIndex={-1}
                    className="text-title text-primary focus:outline-none"
                  >
                    {STEP_TITLE[step]}
                  </h2>
                  {step === "columns" && preview ? (
                    <AiLine preview={preview} />
                  ) : null}
                </div>
                <StepLead
                  step={step}
                  preview={preview}
                  columnsText={columns.length ? columnsSentence(columns) : ""}
                  sections={sections}
                  result={result}
                />
              </div>

              {stale ? (
                <div
                  role="alert"
                  className="flex flex-col gap-3 rounded-control border border-change bg-change-subtle px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-ui font-medium text-change">{stale}</p>
                  <Button
                    variant="secondary"
                    iconStart={
                      <ScanSearch aria-hidden="true" className="size-4" />
                    }
                    onClick={() => void refresh()}
                    loading={previewMutation.isPending}
                    loadingLabel="Перевіряємо"
                    className="sm:shrink-0"
                  >
                    Перевірити заново
                  </Button>
                </div>
              ) : null}
              <FormAlert message={problem} />

              {step === "file" ? (
                <div className="flex max-w-2xl flex-col gap-6">
                  <SheetDropzone
                    file={file}
                    disabled={previewMutation.isPending}
                    onProblem={setProblem}
                    onFile={(next) => {
                      setPlan(null);
                      setOverrides(NO_OVERRIDES);
                      setStale(null);
                      if (!next) {
                        setFile(null);
                        setProblem(null);
                        return;
                      }
                      const issue = sheetsFileProblem(next);
                      setProblem(issue);
                      setFile(issue ? null : next);
                    }}
                  />
                  <ImportHistory
                    imports={imports.data ?? []}
                    onUndo={setUndoTarget}
                    undoing={
                      undoMutation.isPending
                        ? (undoMutation.variables?.importId ?? null)
                        : null
                    }
                  />
                </div>
              ) : null}

              {step === "columns" && preview ? (
                <>
                  {preview.sheets.length > 1 ? (
                    <Field label="Аркуш" className="max-w-xs">
                      <Select
                        value={preview.sheet}
                        onValueChange={(sheet) => {
                          if (file && sheet !== preview.sheet)
                            void runPreview(file, sheet);
                        }}
                        options={preview.sheets.map((s) => ({
                          value: s,
                          label: s,
                        }))}
                        disabled={previewMutation.isPending}
                      />
                    </Field>
                  ) : null}
                  <ColumnRibbon
                    columns={columns}
                    targets={preview.targets}
                    onTarget={onTarget}
                    disabled={previewMutation.isPending}
                  />
                  {preview.warnings.map((warning) => (
                    <p key={warning} className="text-caption text-muted">
                      {warning}
                    </p>
                  ))}
                </>
              ) : null}

              {step === "students" && preview ? (
                <StudentMatches
                  students={preview.students}
                  roster={preview.roster}
                  overrides={overrides}
                  onStudent={onStudent}
                />
              ) : null}

              {step === "check" && preview ? (
                <>
                  <Switch
                    checked={overwrite}
                    onCheckedChange={setOverwrite}
                    label="Замінювати оцінки, які вже є в журналі"
                    description="Вимкнено — у журналі лишається те, що там уже стоїть."
                  />
                  <CellPreview
                    preview={{ ...preview, columns }}
                    stale={checking}
                  />
                  {skippedLines(preview.summary.skipped).length > 0 ? (
                    <ul className="flex flex-col gap-1 text-caption text-secondary">
                      {skippedLines(preview.summary.skipped).map((line) => (
                        <li key={line}>{line}.</li>
                      ))}
                    </ul>
                  ) : null}
                  {needsReason ? (
                    <Field
                      label="Причина"
                      required
                      hint="Ви змінюєте журнал іншого викладача: причину побачить аудит."
                      className="max-w-xl"
                    >
                      <Textarea
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        rows={2}
                        maxLength={500}
                      />
                    </Field>
                  ) : null}
                </>
              ) : null}

              {step === "done" && result ? (
                <DoneStep
                  result={result}
                  gradebookId={gradebookId}
                  onUndo={() =>
                    setUndoTarget({
                      id: result.importId,
                      cells: result.applied,
                      appliedAt: result.appliedAt,
                    })
                  }
                  onAgain={startOver}
                  undoing={undoMutation.isPending}
                />
              ) : null}
            </section>

            {step !== "done" ? (
              <BottomActionBar
                label="Кроки перенесення"
                status={barStatus(step, {
                  file,
                  checking,
                  writes,
                  open: sections?.open ?? 0,
                  missingReason,
                  stale: stale !== null,
                })}
              >
                {step !== "file" ? (
                  <Button
                    variant="secondary"
                    iconStart={
                      <ArrowLeft aria-hidden="true" className="size-4" />
                    }
                    onClick={() => setStep(previousStep(step))}
                  >
                    Назад
                  </Button>
                ) : null}
                {step === "file" ? (
                  <Button
                    variant="primary"
                    iconStart={
                      <ScanSearch aria-hidden="true" className="size-4" />
                    }
                    onClick={() => void recognise()}
                    loading={previewMutation.isPending}
                    loadingLabel="Розпізнаємо"
                    disabled={!file}
                  >
                    Розпізнати
                  </Button>
                ) : step === "check" ? (
                  <Button
                    variant="primary"
                    iconStart={
                      <FileInput aria-hidden="true" className="size-4" />
                    }
                    onClick={() => void apply()}
                    disabled={!canApply}
                    loading={applyMutation.isPending}
                    loadingLabel="Переносимо"
                  >
                    {fresh && writes > 0
                      ? `Перенести ${countLabel(writes, CELL_FORMS_ACC)}`
                      : "Перенести"}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    iconEnd={
                      <ArrowRight aria-hidden="true" className="size-4" />
                    }
                    onClick={() =>
                      setStep(step === "columns" ? "students" : "check")
                    }
                    disabled={!preview}
                  >
                    Далі
                  </Button>
                )}
              </BottomActionBar>
            ) : null}
          </div>
        )}
      </PageErrorScope>

      <UndoDialog
        target={undoTarget}
        needsReason={needsReason}
        pending={undoMutation.isPending}
        onCancel={() => setUndoTarget(null)}
        onConfirm={(why) => undoTarget && void undo(undoTarget, why)}
      />
    </div>
  );
}

function previousStep(step: WizardStep): WizardStep {
  if (step === "check") return "students";
  if (step === "students") return "columns";
  return "file";
}

function barStatus(
  step: WizardStep,
  state: {
    file: File | null;
    checking: boolean;
    writes: number;
    open: number;
    missingReason: boolean;
    stale: boolean;
  },
): string {
  if (state.stale) return "Перевірте перенесення ще раз";
  if (step === "file")
    return state.file ? "Файл додано" : "Спершу додайте файл";
  if (step === "students" && state.open > 0)
    return `${state.open === 1 ? "Один рядок чекає" : `${countLabel(state.open, ROW_FORMS)} ${plural(state.open, ["чекає", "чекають", "чекають"])}`} підтвердження — без нього не перенесемо`;
  if (state.checking) return "Перевіряємо зміни…";
  if (step === "check") {
    if (state.writes === 0) return "Нічого переносити";
    if (state.missingReason) return "Вкажіть причину";
    return `У журнал потрапить ${countLabel(state.writes, CELL_FORMS)}`;
  }
  return `Буде перенесено ${countLabel(state.writes, CELL_FORMS_ACC)}`;
}

function AiLine({ preview }: { preview: SheetsPreviewDto }) {
  if (preview.ai.failureMessage)
    return (
      <span className="text-caption text-change">
        {preview.ai.failureMessage}
      </span>
    );
  if (preview.ai.mode === "OFF" || preview.ai.asked === 0)
    return (
      <span className="text-caption text-muted">
        За датами й розкладом, без ШІ
      </span>
    );
  return <AiBadge mode={preview.ai.mode} />;
}

function StepLead({
  step,
  preview,
  columnsText,
  sections,
  result,
}: {
  step: WizardStep;
  preview: SheetsPreviewDto | null;
  columnsText: string;
  sections: ReturnType<typeof studentSections> | null;
  result: { applied: number; undone: boolean } | null;
}) {
  let text = "";
  if (step === "file")
    text =
      "Система сама знайде стовпець із прізвищами й дати пар. Перед записом ви побачите, що й куди потрапить.";
  if (step === "columns") text = columnsText;
  if (step === "students" && sections) {
    text =
      sections.open > 0
        ? `${sections.open === 1 ? "Один рядок схожий" : `${countLabel(sections.open, ROW_FORMS)} ${plural(sections.open, ["схожий", "схожі", "схожі"])}`} на студентів групи, але не напевно. Підтвердьте або виберіть самі.`
        : sections.attention.length > 0
          ? "Рядки нижче без вашого вибору не перенесемо. Решту зіставлено напевно."
          : "Кожен рядок таблиці знайшов свого студента.";
  }
  if (step === "check" && preview)
    text = `${writesSentence(preview.summary)} Ще нічого не записано.`;
  if (step === "done" && result) {
    text = result.undone
      ? "Перенесення скасовано: журнал такий, як був до нього."
      : `Записали ${countLabel(result.applied, CELL_FORMS_ACC)} одним кроком. Його можна скасувати цілком, поки цих клітинок ніхто не змінив.`;
  }
  return text ? (
    <p
      className="max-w-[68ch] text-body text-pretty text-secondary"
      aria-live="polite"
    >
      {text}
    </p>
  ) : null;
}

function DoneStep({
  result,
  gradebookId,
  onUndo,
  onAgain,
  undoing,
}: {
  result: SheetsApplyResultDto & { undone: boolean };
  gradebookId: string;
  onUndo: () => void;
  onAgain: () => void;
  undoing: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {result.rejected.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-ui font-[650] text-primary">
            Журнал не прийняв частину клітинок:
          </p>
          <ul className="flex flex-col gap-1 text-ui text-secondary">
            {result.rejected.map((r) => (
              <li key={r.code}>
                {countLabel(r.count, CELL_FORMS)} — {r.detail}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Link
          to={`/me/journal/${gradebookId}`}
          className={buttonClass({ variant: "primary" })}
        >
          Відкрити журнал
        </Link>
        {result.undone ? (
          <Button variant="secondary" onClick={onAgain}>
            Перенести інший файл
          </Button>
        ) : (
          <Button
            variant="secondary"
            onClick={onUndo}
            loading={undoing}
            loadingLabel="Скасовуємо"
          >
            Скасувати перенесення
          </Button>
        )}
      </div>
    </div>
  );
}
