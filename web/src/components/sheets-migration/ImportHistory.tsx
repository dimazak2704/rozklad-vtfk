import { useState } from "react";
import type { SheetsImportDto } from "@/api/sheets-migration";
import type { Uuid } from "@/api/types";
import {
  Button,
  Dialog,
  DialogContent,
  Field,
  Textarea,
} from "@/components/ui";
import { countLabel } from "@/lib/labels";
import { CELL_FORMS, whenText } from "./wizard-model";

interface ImportHistoryProps {
  imports: readonly SheetsImportDto[];
  onUndo: (item: SheetsImportDto) => void;
  undoing?: Uuid | null;
}

/** Earlier migrations of this gradebook, newest first, each undoable while none of its cells changed. */
export function ImportHistory({
  imports,
  onUndo,
  undoing,
}: ImportHistoryProps) {
  if (imports.length === 0) return null;
  return (
    <section aria-labelledby="sheets-history" className="flex flex-col gap-3">
      <h2 id="sheets-history" className="text-heading text-primary">
        Попередні перенесення
      </h2>
      <ul className="flex flex-col divide-y divide-separator rounded-panel border border-default bg-surface">
        {imports.map((item) => (
          <li
            key={item.id}
            className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-ui font-[650] text-primary">
                {whenText(item.appliedAt)} ·{" "}
                {countLabel(item.cells, CELL_FORMS)}
              </span>
              <span className="text-caption text-secondary">
                {item.undoneAt
                  ? `${item.actor}. Скасовано ${whenText(item.undoneAt)}`
                  : item.actor}
              </span>
            </span>
            {item.undoable ? (
              <Button
                variant="ghost"
                onClick={() => onUndo(item)}
                loading={undoing === item.id}
                loadingLabel="Скасовуємо"
                className="self-start sm:self-auto"
              >
                Скасувати перенесення
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface UndoDialogProps {
  /** The import to undo; `null` closes the dialog. */
  target: Pick<SheetsImportDto, "id" | "cells" | "appliedAt"> | null;
  /** ADMIN writes another teacher's gradebook: the undo is audited with a reason. */
  needsReason: boolean;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (reason: string | null) => void;
}

/** Undo confirmation: what returns and when it cannot (a cell changed since). */
export function UndoDialog({
  target,
  needsReason,
  pending,
  onCancel,
  onConfirm,
}: UndoDialogProps) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      {/* keyed by the import: a reason typed for one undo never carries over to the next */}
      {target ? (
        <UndoDialogBody
          key={target.id}
          target={target}
          needsReason={needsReason}
          pending={pending}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      ) : null}
    </Dialog>
  );
}

function UndoDialogBody({
  target,
  needsReason,
  pending,
  onCancel,
  onConfirm,
}: Omit<UndoDialogProps, "target"> & {
  target: NonNullable<UndoDialogProps["target"]>;
}) {
  const [reason, setReason] = useState("");
  const missing = needsReason && reason.trim() === "";
  return (
    <DialogContent
      size="sm"
      title="Скасувати перенесення?"
      description={`${countLabel(target.cells, CELL_FORMS)} з перенесення ${whenText(target.appliedAt)} повернуться до значень, які були до нього. Якщо хтось уже змінив одну з них, скасування не спрацює.`}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={pending}>
            Залишити
          </Button>
          <Button
            variant="primary"
            onClick={() => onConfirm(reason.trim() || null)}
            disabled={missing}
            loading={pending}
            loadingLabel="Скасовуємо"
          >
            Скасувати перенесення
          </Button>
        </>
      }
    >
      {needsReason ? (
        <Field
          label="Причина"
          required
          hint="Ви змінюєте журнал іншого викладача: причину побачить аудит."
        >
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            maxLength={500}
          />
        </Field>
      ) : null}
    </DialogContent>
  );
}
