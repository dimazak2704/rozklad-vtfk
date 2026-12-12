import { Send } from 'lucide-react';
import { useState } from 'react';
import {
  classroomExportPath,
  useSendClassroomCodes,
  useUnlinkClassroom,
  type ClassroomExportFormat,
  type ClassroomOverviewDto,
  type ClassroomRowDto,
} from '@/api/classroom';
import { errorMessage, isApiError } from '@/api/errors';
import type { ReportFormat } from '@/api/reports';
import { DownloadMenu } from '@/components/documents/DownloadMenu';
import { Button, ConfirmDialog, EmptyState, notify } from '@/components/ui';
import { downloadFile } from '@/lib/files';
import { plural } from '@/lib/labels';
import { ClassroomTable } from './ClassroomTable';
import { LinkExistingDialog } from './LinkExistingDialog';
import { DEMO_NOTE, summarySentence } from './model';

const EXPORT_FORMATS: readonly ClassroomExportFormat[] = ['xlsx', 'pdf'];
const CHAT_ACC = ['чат', 'чати', 'чатів'] as const;

export interface ClassroomBoardProps {
  overview: ClassroomOverviewDto;
  /** Куди веде «Відкрити журнал». */
  journalHref: (row: ClassroomRowDto) => string;
  /** Чи можна привʼязувати й відвʼязувати (сторінка викладача; адміністратор лише дивиться). */
  manage: boolean;
  /** Експорт для куратора: група, яку можна вивантажити (куратор групи чи адміністратор). */
  exportGroup?: { id: string; code: string } | null;
  /** Порожній список: речення для цього вигляду. */
  emptyTitle: string;
  emptyDescription?: string;
}

/**
 * Тіло «Класрумів»: речення-підсумок, демо-позначка, експорт і надсилання для групи, таблиця (картки на телефоні),
 * діалоги «Привʼязати наявний» і «Відвʼязати». Спільне для кабінету викладача й адмінки.
 */
export function ClassroomBoard({ overview, journalHref, manage, exportGroup = null, emptyTitle, emptyDescription }: ClassroomBoardProps) {
  const [linkRow, setLinkRow] = useState<ClassroomRowDto | null>(null);
  const [unlinkRow, setUnlinkRow] = useState<ClassroomRowDto | null>(null);
  const [busyFormat, setBusyFormat] = useState<ReportFormat | null>(null);
  const unlink = useUnlinkClassroom();
  const send = useSendClassroomCodes();
  const rows = overview.rows;
  const group = overview.group;
  const showGroup = new Set(rows.map((row) => row.group.id)).size > 1;

  const download = async (format: ReportFormat) => {
    if (!exportGroup || (format !== 'xlsx' && format !== 'pdf')) return;
    setBusyFormat(format);
    try {
      await downloadFile(classroomExportPath(format), `Класи ${exportGroup.code}.${format}`, { query: { groupId: exportGroup.id } });
    } catch (error) {
      notify.error(error, 'Список не завантажено');
    } finally {
      setBusyFormat(null);
    }
  };

  const sendCodes = async () => {
    if (!group) return;
    try {
      const result = await send.mutateAsync(group.id);
      if (!result.capability) notify.info('Надсилання кодів через бота ще не підключено.');
      else notify.success(`Коди надіслано: ${result.chats}\u00a0${plural(result.chats, CHAT_ACC)}`);
    } catch (error) {
      notify.error(error, 'Коди не надіслано');
    }
  };

  if (rows.length === 0) {
    return <EmptyState align="start" title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="classroom-summary" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="classroom-summary" className="text-title text-primary" data-testid="classroom-summary">
            {summarySentence(rows)}
          </h2>
          {overview.provider === 'FAKE' ? <p className="text-caption font-[550] text-change">{DEMO_NOTE}</p> : null}
        </div>
        {exportGroup || (group && overview.sendAvailable) ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            {exportGroup ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-caption font-[650] text-secondary">Експорт для куратора</span>
                <DownloadMenu formats={EXPORT_FORMATS} busy={busyFormat} onDownload={(format) => void download(format)} />
              </div>
            ) : null}
            {group && overview.sendAvailable ? (
              <Button
                variant="ghost"
                className="self-end"
                iconStart={<Send aria-hidden="true" className="size-4" />}
                loading={send.isPending}
                loadingLabel="Надсилаємо"
                onClick={() => void sendCodes()}
              >
                Надіслати групі через бота
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>

      <ClassroomTable
        rows={rows}
        caption={group ? `Класи журналів групи ${group.code}` : 'Класи моїх журналів'}
        showGroup={showGroup}
        journalHref={journalHref}
        onLink={manage ? setLinkRow : undefined}
        onUnlink={manage ? setUnlinkRow : undefined}
      />

      <LinkExistingDialog key={linkRow?.gradebookId ?? 'closed'} row={linkRow} onClose={() => setLinkRow(null)} />
      <ConfirmDialog
        open={unlinkRow !== null}
        onOpenChange={(open) => (!open ? setUnlinkRow(null) : undefined)}
        tone="danger"
        title="Відвʼязати клас від журналу?"
        objectName={unlinkRow?.link?.courseName}
        description="Клас лишиться в Google Classroom разом з учасниками й завданнями, журнал лише перестане показувати його код. Привʼязати його знову можна будь-коли."
        confirmLabel="Відвʼязати"
        onConfirm={async () => {
          const target = unlinkRow;
          if (!target?.link) return;
          try {
            await unlink.mutateAsync({
              gradebookId: target.gradebookId,
              version: target.link.version,
            });
            notify.success('Клас відвʼязано');
          } catch (error) {
            // 409: клас щойно змінив хтось інший — список уже перечитано, пояснення лишається в діалозі
            throw new Error(
              isApiError(error) && error.status === 409 ? 'Клас щойно змінив інший користувач: ми оновили список, перевірте й повторіть.' : errorMessage(error),
              {
                cause: error,
              },
            );
          }
        }}
      />
    </div>
  );
}
