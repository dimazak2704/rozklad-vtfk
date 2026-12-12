import { FileDown, ScanSearch, UserPlus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { assistKeys, useAssistMode } from '@/api/assist';
import { useCatalogOptions } from '@/api/catalog';
import { isApiError } from '@/api/errors';
import {
  downloadRosterTemplate,
  rosterFileProblem,
  useRosterApply,
  useRosterPreview,
  type RosterColumnDto,
  type RosterColumnRole,
  type RosterImportPreviewDto,
} from '@/api/roster-import';
import type { IsoDate, Uuid } from '@/api/types';
import { AiBadge } from '@/components/ai';
import { DateInput } from '@/components/calendar/DateInput';
import { FormAlert } from '@/components/catalog/FormParts';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { PastePreview } from '@/components/contingent/PastePreview';
import { ColumnRoles } from '@/components/roster/ColumnRoles';
import { aiModeOf, bulkSummary, dataRangeText, hasRole, mappingProblems, overridesOf, withRole, writesOf } from '@/components/roster/roster-mapping';
import { RosterDropzone } from '@/components/roster/RosterDropzone';
import { BottomActionBar, Button, buttonClass, Combobox, Field, Input, notify, PageHeader, Panel, SegmentedControl, Textarea } from '@/components/ui';
import { formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { trackFinal } from '@/lib/undo/actions';

type Source = 'file' | 'paste';

const PATHS: Record<Source, string> = { file: '/admin/students/import', paste: '/admin/students/paste' };
const TITLES: Record<Source, string> = { file: 'Завантажити список групи', paste: 'Вставити список групи' };
const EXAMPLE = ['ПІБ\t№ залікової книжки\tФінансування\tПідгрупа', 'Мельник Тарас Олегович\tКІ-26-001\tбюджет\t1'].join('\n');
/** Пауза після введення номера наказу, перш ніж перевірити ще раз. */
const RECHECK_DELAY_MS = 350;

/** Що вже перевірено: ролі й поля форми. Інший підпис — перевірка застаріла. */
function signature(columns: readonly RosterColumnDto[], groupId: Uuid | null, enrolledOn: IsoDate, orderRef: string): string {
  return JSON.stringify([columns.map((c) => c.role), groupId, enrolledOn, orderRef.trim()]);
}

interface Check {
  preview: RosterImportPreviewDto;
  /** Пропозиція сервера з першого розбору: від неї рахуються зміни людини. */
  baseline: RosterColumnDto[];
  columns: RosterColumnDto[];
  /** Підпис останньої успішної перевірки. */
  checked: string;
}

/**
 * Імпорт списку групи (S-10): таблиця з будь-якою шапкою (файл) або рядки з Google Таблиць (вставка). Сервер каже,
 * як зрозумів стовпці («Ми зрозуміли так»), людина за потреби перепризначає ролі — і перевірка без запису
 * оновлюється сама. «Зберегти» пише все або нічого. Дві вкладки — дві адреси: `/admin/students/import` і
 * `/admin/students/paste`; група — у `?group=`.
 */
export default function StudentsImportPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const source: Source = location.pathname.endsWith('/paste') ? 'paste' : 'file';
  const groupId = params.get('group');
  const groups = useCatalogOptions('groups');
  const aiMode = useAssistMode('STUDENT_LIST_LAYOUT');
  const preview = useRosterPreview();
  const apply = useRosterApply();
  const queryClient = useQueryClient();

  const [enrolledOn, setEnrolledOn] = useState<IsoDate>(todayInKyiv());
  const [orderRef, setOrderRef] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [saved, setSaved] = useState<RosterImportPreviewDto | null>(null);

  const setGroup = (value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set('group', value);
    else next.delete('group');
    void navigate({ pathname: location.pathname, search: next.toString() }, { replace: true });
  };
  const switchSource = (next: Source) => {
    if (next === source) return;
    setCheck(null);
    setProblem(null);
    void navigate({ pathname: PATHS[next], search: params.toString() }, { replace: true });
  };

  const columns = useMemo(() => check?.columns ?? [], [check]);
  const problems = check ? mappingProblems(columns, groupId !== null) : [];
  const current = check ? signature(columns, groupId, enrolledOn, orderRef) : '';
  const fresh = check !== null && check.checked === current;
  const dateValid = isIsoDate(enrolledOn);

  /** Перевірити ще раз з тими самими рядками на сервері, але з новими ролями чи полями. */
  const recheck = async (target: Check, sig: string) => {
    try {
      const result = await apply.mutateAsync({
        dryRun: true,
        body: {
          suggestionId: target.preview.suggestionId,
          version: target.preview.version,
          overrides: overridesOf(target.baseline, target.columns),
          groupId,
          enrolledOn,
          orderRef: orderRef.trim() || null,
        },
      });
      setCheck((prev) => (prev && prev.preview.suggestionId === result.suggestionId ? { ...prev, preview: result, checked: sig } : prev));
      setProblem(null);
    } catch (error) {
      if (isApiError(error) && (error.code === 'ROSTER_IMPORT_EXPIRED' || error.code === 'ROSTER_IMPORT_CHANGED')) {
        setCheck(null);
        setProblem(`${error.message} Натисніть «Розпізнати» ще раз.`);
        return;
      }
      // не повторюємо ту саму відмову по колу: ця комбінація вважається перевіреною, помилка — над списком
      setCheck((prev) => (prev ? { ...prev, checked: sig } : prev));
      setProblem(errorText(error));
    }
  };

  // ролі чи поля змінилися — перевіряємо ще раз сам (по одному запиту: кожен збільшує версію на сервері)
  useEffect(() => {
    if (!check || fresh || apply.isPending || problems.length > 0 || !dateValid) return;
    const timer = setTimeout(() => void recheck(check, current), RECHECK_DELAY_MS);
    return () => clearTimeout(timer);
    // recheck читає свіжі значення з того самого рендера, що й current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, fresh, apply.isPending, problems.length, dateValid]);

  const recognize = async () => {
    setProblem(null);
    setSaved(null);
    if (!dateValid) return setProblem('Вкажіть дату зарахування у форматі дд.мм.рррр.');
    if (source === 'file' && !file) return setProblem('Додайте файл зі списком групи.');
    if (source === 'paste' && text.trim() === '') return setProblem('Вставте хоча б один рядок зі студентом.');
    try {
      const result = await preview.mutateAsync({
        file: source === 'file' ? file : null,
        text: source === 'paste' ? text : null,
        enrolledOn,
        groupId,
        orderRef: orderRef.trim() || null,
      });
      // режим ШІ міг змінитися, поки сторінка відкрита: речення «ШІ вимкнено» має бути правдою
      if (result.mappingSource === 'RULES') void queryClient.invalidateQueries({ queryKey: assistKeys.capabilities() });
      const cols = result.mapping.columns;
      setCheck({ preview: result, baseline: cols, columns: cols, checked: signature(cols, groupId, enrolledOn, orderRef) });
    } catch (error) {
      setCheck(null);
      setProblem(errorText(error));
    }
  };

  const save = async () => {
    if (!check) return;
    setProblem(null);
    try {
      const result = await apply.mutateAsync({
        dryRun: false,
        body: {
          suggestionId: check.preview.suggestionId,
          version: check.preview.version,
          overrides: overridesOf(check.baseline, check.columns),
          groupId,
          enrolledOn,
          orderRef: orderRef.trim() || null,
        },
      });
      setSaved(result);
      setCheck(null);
      setFile(null);
      setText('');
      const codes = result.bulk.map((b) => b.groupCode).join(', ');
      const total = writesOf(result);
      trackFinal(`${codes}: імпортовано список (${countLabel(total, STUDENT_FORMS)})`, 'Студентів з імпорту змінюють у їхніх картках.');
      notify.success(`Список ${codes} збережено: ${countLabel(total, STUDENT_FORMS)}`);
    } catch (error) {
      if (isApiError(error) && error.code === 'ROSTER_IMPORT_EXPIRED') setCheck(null);
      // інша вкладка чи помилки в рядках — перевіряємо ще раз, щоб показати актуальний стан
      else if (isApiError(error) && (error.code === 'ROSTER_IMPORT_CHANGED' || error.code === 'ROSTER_IMPORT_INVALID')) {
        setCheck((prev) => (prev ? { ...prev, checked: '' } : prev));
      }
      setProblem(errorText(error));
    }
  };

  const changeRole = (index: number, role: RosterColumnRole) => {
    setCheck((prev) => (prev ? { ...prev, columns: withRole(prev.columns, index, role) } : prev));
  };

  const result = check?.preview ?? null;
  const writes = result ? writesOf(result) : 0;
  const nameMissing = problems.some((p) => p.key === 'name-missing');
  const attention = useMemo(() => {
    const flagged = new Set<number>();
    for (const c of columns) {
      if (c.role !== 'IGNORE' && c.confidence > 0 && c.confidence < 0.9) flagged.add(c.index);
      if (nameMissing && c.role === 'IGNORE' && c.samples.length > 0) flagged.add(c.index);
    }
    return flagged;
  }, [columns, nameMissing]);
  const checking = apply.isPending && apply.variables?.dryRun === true;
  const saving = apply.isPending && apply.variables?.dryRun === false;
  const canSave = fresh && !checking && result !== null && result.canApply && writes > 0 && problems.length === 0;
  const groupCodes = result?.bulk.map((b) => b.groupCode) ?? [];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={TITLES[source]} />

      <SegmentedControl<Source>
        aria-label="Звідки список"
        value={source}
        onValueChange={switchSource}
        options={[
          { value: 'file', label: 'Файл' },
          { value: 'paste', label: 'Вставити з таблиці' },
        ]}
        className="w-full sm:w-fit"
        stretch
      />

      <Panel>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Група" hint={hasRole(columns, 'GROUP') ? 'Для рядків без коду групи' : undefined}>
              <Combobox
                value={groupId}
                onValueChange={setGroup}
                options={(groups.items ?? []).map((g) => ({ value: g.id, label: g.code, description: `${g.course} курс` }))}
                placeholder="Оберіть групу"
                searchPlaceholder="Код: 4КІ1 або 4ki1"
                loading={groups.isPending}
              />
            </Field>
            <Field label="Зараховано з" required hint="Нові студенти навчаються в групі з цієї дати.">
              <DateInput value={enrolledOn} onChange={setEnrolledOn} />
            </Field>
            <Field label="Наказ" hint="Напр., № 101-к від 28.08.2026">
              <Input value={orderRef} onChange={(event) => setOrderRef(event.target.value)} autoComplete="off" />
            </Field>
          </div>

          {source === 'file' ? (
            <RosterDropzone
              file={file}
              disabled={preview.isPending}
              onProblem={setProblem}
              onFile={(next) => {
                setCheck(null);
                setSaved(null);
                if (!next) {
                  setFile(null);
                  return;
                }
                const issue = rosterFileProblem(next);
                setProblem(issue);
                setFile(issue ? null : next);
              }}
            />
          ) : (
            <Field label="Рядки з таблиці" required hint="Скопіюйте стовпці з Google Таблиць разом із заголовком. До 200 рядків.">
              <Textarea
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setCheck(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    void recognize();
                  }
                }}
                rows={8}
                spellCheck={false}
                placeholder={EXAMPLE}
                className="font-mono"
              />
            </Field>
          )}

          <FormAlert message={problem} />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={check ? 'secondary' : 'primary'}
              iconStart={<ScanSearch aria-hidden="true" className="size-4" />}
              loading={preview.isPending}
              loadingLabel="Розпізнаємо"
              onClick={() => void recognize()}
            >
              {check ? 'Розпізнати знову' : 'Розпізнати'}
            </Button>
            {source === 'file' ? (
              <Button
                variant="ghost"
                iconStart={<FileDown aria-hidden="true" className="size-4" />}
                onClick={() => void downloadRosterTemplate().catch((error: unknown) => notify.error(errorText(error)))}
              >
                Шаблон .xlsx
              </Button>
            ) : (
              <span className="text-caption text-muted pointer-coarse:hidden">Ctrl+Enter — розпізнати</span>
            )}
          </div>
        </div>
      </Panel>

      {check && result ? (
        <section aria-labelledby="roster-understood" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id="roster-understood" className="text-title text-primary">
                Ми зрозуміли так
              </h2>
              {aiModeOf(result.mappingSource) ? (
                <AiBadge mode={aiModeOf(result.mappingSource) ?? undefined} />
              ) : (
                <span className="text-caption text-muted">За заголовками, без ШІ</span>
              )}
            </div>
            <p className="text-body text-secondary">
              {dataRangeText(result.mapping)}
              {nameMissing
                ? aiMode === 'OFF'
                  ? ' ШІ вимкнено, тому стовпці впізнано лише за заголовками. Позначте, де ПІБ, — далі перевіримо самі.'
                  : ' Стовпця з ПІБ не впізнали: позначте його, і перевірка запуститься сама.'
                : ' Якщо роль не та — натисніть на неї й оберіть іншу.'}
            </p>
            {result.warnings.map((warning) => (
              <p key={warning} className="text-caption text-muted">
                {warning}
              </p>
            ))}
          </div>

          <ColumnRoles columns={columns} onRoleChange={changeRole} attention={attention} disabled={saving} />

          {problems.length > 0 ? (
            <ul role="alert" className="flex flex-col gap-1 rounded-control border border-change bg-change-subtle px-3 py-2.5 text-ui text-change">
              {problems.map((p) => (
                <li key={p.key}>{p.message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {check && result && problems.length === 0 ? (
        <section aria-labelledby="roster-check" aria-busy={checking} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 id="roster-check" className="text-title text-primary">
              Що станеться
            </h2>
            <p className="text-body text-secondary" aria-live="polite">
              {checking || !fresh ? 'Перевіряємо з новими ролями…' : result.canApply ? 'Ще нічого не збережено.' : 'Виправте рядки з помилками у файлі й завантажте знову: збережеться все або нічого.'}
            </p>
          </div>
          {result.bulk.map((item) => (
            <div key={item.groupCode} className="flex flex-col gap-2">
              <h3 className="text-heading text-primary">
                {item.groupCode}
                <span className="ms-2 text-ui font-normal text-secondary">
                  {item.result ? bulkSummary(item.result, false) || 'порожньо' : countLabel(item.rows, ['рядок', 'рядки', 'рядків'])}
                </span>
              </h3>
              {item.problem ? <p className="text-ui text-change">{item.problem}</p> : null}
              {item.result ? (
                <Panel flush>
                  <PastePreview rows={item.result.rows} label={`Рядки списку ${item.groupCode}`} />
                </Panel>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {check && result ? (
        <BottomActionBar
          label="Збереження списку"
          status={
            canSave
              ? `Збережеться ${countLabel(writes, STUDENT_FORMS)} у ${groupCodes.join(', ')}`
              : problems.length > 0
                ? 'Спершу позначте ролі стовпців'
                : !fresh || checking
                  ? 'Перевіряємо…'
                  : writes === 0 && result.canApply
                    ? 'Нічого зберігати: усі без змін'
                    : 'Є помилки — нічого не збережеться'
          }
        >
          <Button
            variant="primary"
            iconStart={<UserPlus aria-hidden="true" className="size-4" />}
            disabled={!canSave}
            loading={saving}
            loadingLabel="Зберігаємо"
            onClick={() => void save()}
          >
            {canSave ? `Зберегти ${countLabel(writes, STUDENT_FORMS)}` : 'Зберегти'}
          </Button>
        </BottomActionBar>
      ) : null}

      {saved ? (
        <section aria-labelledby="roster-saved" aria-live="polite" className="flex flex-col gap-4">
          <h2 id="roster-saved" className="text-title text-primary">
            Збережено
          </h2>
          {saved.bulk.map((item) =>
            item.result && item.group ? (
              <div key={item.groupCode} className="flex flex-col gap-2">
                <p className="text-body text-secondary">
                  <span className="font-[650] text-primary">{item.groupCode}</span> з {formatNumericDate(item.result.enrolledOn)}: {bulkSummary(item.result, true)}.{' '}
                  <Link to={`/admin/students?group=${item.group.id}`} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
                    Відкрити список {item.groupCode}
                  </Link>
                </p>
                <Panel flush>
                  <PastePreview rows={item.result.rows} applied label={`Збережені рядки ${item.groupCode}`} />
                </Panel>
              </div>
            ) : null,
          )}
        </section>
      ) : null}
    </div>
  );
}

function errorText(error: unknown): string {
  if (isApiError(error) && error.errors.length > 0) return error.errors.map((e) => e.message).join(' ');
  return error instanceof Error ? error.message : 'Не вдалося розпізнати список.';
}
