/**
 * Один документ на сторінці: сформувати для перегляду, завантажити в будь-якому форматі, стежити за фоновою
 * задачею. Уже сформовані файли (на ці самі параметри) віддаються миттєво, ще в жесті натискання — так на
 * телефоні відкривається меню «Поділитися». Змінені параметри роблять попередній перегляд застарілим.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { isApiError } from '@/api/errors';
import {
  cleanParams,
  fetchReportJob,
  FORMAT_LABEL,
  generateReport,
  isJobFinished,
  previewFormat,
  reportKeys,
  reportPaths,
  useReportJob,
  type GeneratedReport,
  type ReportCatalogEntryDto,
  type ReportFamily,
  type ReportFormat,
  type ReportJobDto,
  type ReportParamValues,
} from '@/api/reports';
import type { Uuid } from '@/api/types';
import { notify } from '@/components/ui';
import { downloadFile, saveFile } from '@/lib/files';

/** Ключ документа: вид звіту + непорожні параметри в сталому порядку. */
export function documentKey(kind: string, values: ReportParamValues): string {
  const params = cleanParams(values);
  return JSON.stringify([kind, Object.keys(params).sort().map((name) => [name, params[name]])]);
}

const FAILED_TEXT = 'Не вдалося сформувати документ.';

function failedToastId(jobId: Uuid): string {
  return `report-job-failed-${jobId}`;
}

interface Generated {
  key: string;
  result: GeneratedReport;
}

export interface ReportDocument {
  /** Задача, сторінки якої показуємо (може бути застарілою). */
  previewJobId: Uuid | null;
  /** Перегляд зроблено з інших параметрів. */
  stale: boolean;
  /** Формується документ для перегляду. */
  generating: boolean;
  /** Готовий формат поточних параметрів (основна кнопка завантаження). */
  readyFormat: ReportFormat | null;
  /** Формат, що зараз завантажується. */
  busy: ReportFormat | null;
  /** Фонова задача ще не завершилась. */
  waiting: boolean;
  /** Сформувати документ для перегляду. Помилку повертає (поля форми), тост показує сам. */
  generate: () => Promise<unknown>;
  download: (format: ReportFormat) => Promise<void>;
}

export function useReportDocument(family: ReportFamily, entry: ReportCatalogEntryDto | undefined, values: ReportParamValues): ReportDocument {
  const [results, setResults] = useState<Map<string, Generated>>(new Map());
  const [preview, setPreview] = useState<Generated | null>(null);
  const [generating, setGenerating] = useState(false);
  const [busy, setBusy] = useState<ReportFormat | null>(null);
  const queryClient = useQueryClient();

  const key = entry ? documentKey(entry.kind, values) : null;
  const asyncJobId = preview?.result.type === 'job' ? preview.result.jobId : null;
  const job = useReportJob(family, asyncJobId);
  const jobDone = job.data?.status === 'DONE';
  const waiting = asyncJobId !== null && !isJobFinished(job.data);
  const failedJobId = job.data?.status === 'FAILED' ? job.data.id : null;
  const failedMessage = job.data?.status === 'FAILED' ? job.data.error?.message : undefined;

  // тост — побічна дія, тож в ефекті; id задачі робить його одним, навіть якщо ефект спрацює двічі (StrictMode)
  useEffect(() => {
    if (failedJobId) notify.error(failedMessage ?? FAILED_TEXT, undefined, { id: failedToastId(failedJobId) });
  }, [failedJobId, failedMessage]);

  const remember = (format: ReportFormat, result: GeneratedReport) => {
    if (!key) return;
    const generated = { key, result };
    setResults((current) => new Map(current).set(`${key}|${format}`, generated));
    return generated;
  };

  const generate = async (): Promise<unknown> => {
    if (!entry || !key) return null;
    const format = previewFormat(entry);
    setGenerating(true);
    try {
      const result = await generateReport(family, entry.kind, format, values);
      const generated = remember(format, result);
      if (generated) setPreview(generated);
      return null;
    } catch (error) {
      if (!(isApiError(error) && error.isValidation)) notify.error(error, 'Не вдалося сформувати документ');
      return error;
    } finally {
      setGenerating(false);
    }
  };

  const save = async (result: GeneratedReport, format: ReportFormat) => {
    if (result.type === 'file') {
      await saveFile(result.file, result.file.name);
      return;
    }
    // стан кожної сформованої задачі свій: формат, зроблений раніше, лишається доступним і після іншого перегляду
    const known = result.jobId === asyncJobId ? job.data : undefined;
    const state: ReportJobDto =
      known?.status === 'DONE'
        ? known
        : await queryClient.fetchQuery({
            queryKey: reportKeys.job(family, result.jobId),
            queryFn: ({ signal }) => fetchReportJob(family, result.jobId, signal),
            staleTime: 0,
          });
    if (state.status === 'FAILED') {
      notify.error(state.error?.message ?? FAILED_TEXT, undefined, { id: failedToastId(state.id) });
      return;
    }
    if (state.status !== 'DONE') {
      notify.info('Документ ще формується. Кнопка завантаження спрацює, щойно він буде готовий.');
      return;
    }
    await downloadFile(reportPaths.file(family, result.jobId), state.fileName ?? `${entry?.title ?? 'Документ'}.${format}`);
  };

  const download = async (format: ReportFormat) => {
    if (!entry || !key) return;
    const cached = results.get(`${key}|${format}`);
    try {
      if (cached) {
        await save(cached.result, format);
        return;
      }
      setBusy(format);
      const result = await generateReport(family, entry.kind, format, values);
      remember(format, result);
      if (result.type === 'job') {
        // фоновий документ: показуємо його й чекаємо на готовність
        setPreview({ key, result });
        notify.info('Документ формується у фоні. Завантажте його, коли зʼявиться перегляд.');
        return;
      }
      await saveFile(result.file, result.file.name);
    } catch (error) {
      notify.error(error, `Не вдалося завантажити ${FORMAT_LABEL[format]}`);
    } finally {
      setBusy(null);
    }
  };

  const current = preview && preview.key === key ? preview : null;
  const readyFormat = current && (current.result.type === 'file' || jobDone) ? current.result.format : null;

  return {
    previewJobId: preview && !(preview.result.type === 'job' && !jobDone) ? preview.result.jobId : null,
    stale: preview !== null && preview.key !== key,
    generating: generating || (waiting && preview?.key === key),
    readyFormat,
    busy,
    waiting,
    generate,
    download,
  };
}
