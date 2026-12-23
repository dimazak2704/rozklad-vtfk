import { KeyRound, Link2Off, Pencil, Plus, RotateCcw, Search, ShieldOff } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  useAccessList,
  useRestoreAccess,
  useRevokeAccess,
  useUnbindGoogle,
  type AccessDto,
  type AccessRole,
  type AccessStatus,
} from '@/api/access';
import { useMe } from '@/api/me';
import { useTelegramEnabled } from '@/api/meta';
import { EditAccessDialog } from '@/components/access/EditAccessDialog';
import { GrantAccessDialog } from '@/components/access/GrantAccessDialog';
import { PasswordLinkDialog } from '@/components/access/PasswordLinkDialog';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { OfflineState } from '@/components/admin-daily/OfflineState';
import { ReadOnlyNote } from '@/components/admin/ReadOnlyNote';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { loginName, needsTeacherLink, rolesText, signInText, sortAccess, STATUS_KIND, STATUS_LABEL } from '@/components/access/labels';
import { useTableUrlState } from '@/components/catalog/useTableUrlState';
import {
  Button,
  DataTable,
  EmptyState,
  Input,
  PageHeader,
  Panel,
  RowActions,
  RowOpen,
  Select,
  StatusText,
  notify,
  type DataTableColumn,
  type RowAction,
} from '@/components/ui';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { formatInstant } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { confirm } from '@/stores/confirm';
import { handleSearchEscape, useHotkeys } from '@/hooks/useHotkeys';
import { useTeacherLabel } from '@/components/admin-daily/useTeacherLabel';

const ALL = 'all';
type RoleFilter = AccessRole | typeof ALL;
type StatusFilter = AccessStatus | typeof ALL;

const ROLE_FILTERS: ReadonlyArray<{ value: RoleFilter; label: string }> = [
  { value: ALL, label: 'Усі ролі' },
  { value: 'ADMIN', label: 'Адміністратори' },
  { value: 'DISPATCHER', label: 'Диспетчери' },
  { value: 'TEACHER', label: 'Викладачі' },
];

const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: ALL, label: 'Усі стани' },
  { value: 'ACTIVE', label: 'Активні' },
  { value: 'REVOKED', label: 'Відкликані' },
];

type Dialog =
  | { kind: 'grant' }
  | { kind: 'edit'; access: AccessDto }
  | { kind: 'password'; access: AccessDto; granted?: boolean }
  | null;

const ACCOUNTS = ['обліковий запис', 'облікові записи', 'облікових записів'] as const;
const ACTIVE = ['активний', 'активні', 'активних'] as const;
const UNLINKED = 'Не повʼязано з викладачем';

function parseRole(raw: string | undefined): RoleFilter {
  return ROLE_FILTERS.find((option) => option.value === raw)?.value ?? ALL;
}

function parseStatus(raw: string | undefined): StatusFilter {
  return STATUS_FILTERS.find((option) => option.value === raw)?.value ?? ALL;
}

function Muted({ children }: { children: string }) {
  return <span className="text-muted">{children}</span>;
}

/**
 * «Доступи»: хто може увійти. Доступ за e-mail — це те, що пропускає вхід через Google; пароль людина задає
 * сама за одноразовим посиланням. Відкликаний доступ повертає лише «Повернути доступ».
 * Змінює доступи лише адміністратор: диспетчер бачить список без «Надати доступ» і без дій у рядках — так він не
 * може ні змінити ролі, ні відкликати чийсь доступ (сервер відповів би 403).
 */
/** «name@domain» з можливим переносом одразу після «@»: так адреса рветься на межі, а не посеред домену. */
function breakAfterAt(login: string): ReactNode {
  const at = login.indexOf('@');
  if (at < 0) return login;
  return (
    <>
      {login.slice(0, at + 1)}
      <wbr />
      {login.slice(at + 1)}
    </>
  );
}

export default function AccessPage() {
  const name = useTeacherLabel();
  const { canManageSystem } = useCurrentUser();
  // пошук і фільтри — в адресі, як у довідниках: «Назад» з картки чи оновлення сторінки їх не скидає
  const table = useTableUrlState(null, ['role', 'status']);
  const search = table.q;
  const searchRef = useRef<HTMLInputElement>(null);
  useHotkeys([{ keys: '/', handler: () => searchRef.current?.focus(), description: 'Пошук користувача', group: 'Доступ' }]);
  const role = parseRole(table.get('role'));
  const status = parseStatus(table.get('status'));
  const q = useDebouncedValue(search.trim(), 250);
  const list = useAccessList({ q: q || undefined, role: role === ALL ? undefined : role, status: status === ALL ? undefined : status });
  const rows = useMemo(() => (list.data ? sortAccess(list.data) : undefined), [list.data]);
  const offline = waitsForNetwork(list);
  const activeCount = rows?.filter((a) => a.status === 'ACTIVE').length ?? 0;
  const revoke = useRevokeAccess();
  const restore = useRestoreAccess();
  const unbind = useUnbindGoogle();
  const telegram = useTelegramEnabled();
  // свій доступ відкликати не можна (core відповідає 422 SELF_REVOKE) — пункту меню для себе немає
  const me = useMe();
  // мої права вже забрали, а токен ще каже «адміністратор»: сервер відхилить будь-яку зміну, зокрема «Повернути доступ» собі
  // (свій рядок шукаємо і в повному списку: пошук чи фільтр його ховає)
  const everyone = useAccessList({});
  const ownRightsLost = [list.data, everyone.data].some((accounts) => {
    const own = accounts?.find((a) => a.id === me.data?.userId);
    return own !== undefined && (own.status !== 'ACTIVE' || (me.data?.roles.includes('ADMIN') && !own.roles.includes('ADMIN')));
  });
  const readOnly = !canManageSystem || ownRightsLost;
  const [state, setDialog] = useState<Dialog>(null);
  // у режимі перегляду вікон зміни немає: їх нічим відкрити, і навіть випадковий стан тут нічого не покаже
  const dialog = readOnly ? null : state;
  const filtered = Boolean(q) || role !== ALL || status !== ALL;

  const revokeAccess = async (access: AccessDto) => {
    await confirm({
      title: 'Відкликати доступ?',
      objectName: access.displayName,
      description:
        'Людина більше не зможе увійти ні через Google, ні з паролем; відкриті запрошення й посилання перестануть діяти. ' +
        // чат викладача — теж доступ: у ньому приходять прохання про заміни й повідомляють про відсутність
        (telegram && access.teacher ? 'Telegram викладача відвʼяжеться. ' : '') +
        'Відкликайте доступ, коли працівник іде з коледжу. Повернути можна в цьому ж списку.',
      confirmLabel: 'Відкликати доступ',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await revoke.mutateAsync(access.id);
          notify.success(`Доступ відкликано: ${access.displayName}`);
        } catch (error) {
          notify.error(error, 'Не вдалося відкликати доступ');
        }
      },
    });
  };

  const restoreAccess = async (access: AccessDto) => {
    try {
      await restore.mutateAsync(access.id);
      notify.success(`Доступ повернуто: ${access.displayName}`);
    } catch (error) {
      notify.error(error, 'Не вдалося повернути доступ');
    }
  };

  const unbindGoogle = async (access: AccessDto) => {
    await confirm({
      title: 'Відв’язати Google?',
      objectName: access.displayName,
      description:
        'Потрібно, коли акаунт Google створили заново з тією самою адресою. Усі відкриті сеанси цієї людини завершаться, а наступний вхід через Google прив’яже новий акаунт.',
      confirmLabel: 'Відв’язати',
      onConfirm: async () => {
        try {
          await unbind.mutateAsync(access.id);
          notify.success(`Google відв’язано: ${access.displayName}`);
        } catch (error) {
          notify.error(error, 'Не вдалося відв’язати Google');
        }
      },
    });
  };

  const columns = useMemo<Array<DataTableColumn<AccessDto>>>(
    () => [
      {
        id: 'name',
        header: 'Ім’я',
        rowHeader: true,
        cell: (a) => (
          <span className="flex flex-col">
            <span className="flex flex-wrap items-baseline gap-x-2">
              {/* імʼя — основна дія рядка (змінити доступ); у режимі перегляду це звичайний текст */}
              <RowOpen className="font-[650]">{a.displayName}</RowOpen>
              {a.demo ? <span className="text-caption font-normal text-muted">демо</span> : null}
            </span>
            <span className="text-caption font-normal text-muted">{loginName(a)}</span>
          </span>
        ),
      },
      { id: 'roles', header: 'Ролі', hideBelow: 'sm', cell: (a) => rolesText(a.roles) },
      {
        id: 'teacher',
        header: 'Викладач',
        hideBelow: 'md',
        className: 'max-md:hidden!',
        cell: (a) =>
          a.teacher ? (
            name(a.teacher)
          ) : needsTeacherLink(a) ? (
            // роль «Викладач» без запису викладача: ні «мого розкладу», ні замін — виправляють у «Змінити доступ»
            <StatusText kind="pending">{UNLINKED}</StatusText>
          ) : (
            <Muted>—</Muted>
          ),
      },
      {
        id: 'signIn',
        header: 'Вхід',
        hideBelow: 'lg',
        className: 'max-md:hidden!',
        cell: (a) => {
          const text = signInText(a);
          if (text) return text;
          // відкликаний чи вимкнений: чому входу немає, каже «Стан»
          if (a.status !== 'ACTIVE') return <Muted>—</Muted>;
          if (!a.lastLoginAt) return <Muted>ще не входили</Muted>;
          // входила, але Google відвʼязали: доступ за e-mail прив’яже Google під час наступного входу
          return <Muted>{a.email ? 'Google ще не привʼязано' : 'немає способу входу'}</Muted>;
        },
      },
      {
        id: 'status',
        header: 'Стан',
        cell: (a) => <StatusText kind={STATUS_KIND[a.status]}>{STATUS_LABEL[a.status]}</StatusText>,
      },
      {
        id: 'lastLogin',
        header: 'Останній вхід',
        hideBelow: 'lg',
        className: 'max-md:hidden!',
        // дата — довідка, не головне в рядку: вторинним кольором, щоб не перекрикувала ім’я
        cell: (a) => (a.lastLoginAt ? <span className="text-secondary figures">{formatInstant(a.lastLoginAt)}</span> : <Muted>—</Muted>),
      },
    ],
    [name],
  );

  const actionsFor = (a: AccessDto): RowAction[] => {
    const self = me.data?.userId === a.id;
    const actions: RowAction[] = [{ label: 'Змінити доступ', icon: <Pencil aria-hidden="true" />, onSelect: () => setDialog({ kind: 'edit', access: a }) }];
    if (a.status !== 'REVOKED') {
      actions.push({ label: 'Створити посилання для пароля', icon: <KeyRound aria-hidden="true" />, onSelect: () => setDialog({ kind: 'password', access: a }) });
    }
    if (a.google.linked) {
      actions.push({ label: 'Відв’язати Google', icon: <Link2Off aria-hidden="true" />, onSelect: () => void unbindGoogle(a) });
    }
    if (a.status === 'REVOKED') {
      actions.push({ label: 'Повернути доступ', icon: <RotateCcw aria-hidden="true" />, separatorBefore: true, onSelect: () => void restoreAccess(a) });
    } else if (!self) {
      actions.push({
        label: 'Відкликати доступ',
        icon: <ShieldOff aria-hidden="true" />,
        tone: 'danger',
        separatorBefore: true,
        onSelect: () => void revokeAccess(a),
      });
    }
    return actions;
  };

  const reset = table.reset;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Доступи"
        primaryAction={
          readOnly ? undefined : (
            <Button variant="primary" iconStart={<Plus aria-hidden="true" className="size-4" />} onClick={() => setDialog({ kind: 'grant' })}>
              Надати доступ
            </Button>
          )
        }
      />
      {readOnly ? <ReadOnlyNote /> : null}
      <div className="flex flex-wrap items-end gap-3">
        <Input
          ref={searchRef}
          onKeyDown={(event) => handleSearchEscape(event, search, () => table.set({ q: '' }))}
          aria-label="Пошук за ім’ям, e-mail або логіном"
          placeholder="Ім’я, e-mail або логін"
          value={search}
          onChange={(event) => table.set({ q: event.target.value })}
          // з іконкою, як пошук довідників: тоді й обгортка має ширину, і фільтри стають у той самий рядок
          iconStart={<Search aria-hidden="true" className="size-4" />}
          wrapperClassName="w-full sm:w-72"
        />
        <Select<RoleFilter>
          aria-label="Роль"
          value={role}
          onValueChange={(value) => table.set({ role: value === ALL ? null : value })}
          options={ROLE_FILTERS}
          className="w-44"
        />
        <Select<StatusFilter>
          aria-label="Стан"
          value={status}
          onValueChange={(value) => table.set({ status: value === ALL ? null : value })}
          options={STATUS_FILTERS}
          className="w-40"
        />
      </div>
      {rows ? (
        <p className="-mt-2 text-caption text-muted figures" aria-live="polite">
          {countLabel(rows.length, ACCOUNTS)}
          {status === ALL && activeCount < rows.length ? ` · ${countLabel(activeCount, ACTIVE)}` : null}
        </p>
      ) : null}
      <Panel flush>
        <DataTable
          caption="Хто може увійти"
          columns={columns}
          rows={offline ? [] : rows}
          getRowId={(a) => a.id}
          loading={list.isPending && !offline}
          error={list.error}
          onRetry={() => void list.refetch()}
          onRowClick={readOnly ? undefined : (a) => setDialog({ kind: 'edit', access: a })}
          rowClassName={(a) => (a.status === 'ACTIVE' ? undefined : 'text-muted')}
          // на телефоні — рядок списку: імʼя, логін і ролі, стан праворуч (без стосу «Стан: Активний»)
          mobileRow={(a) => ({
            title: a.displayName,
            // логін — своїм рядком, роль — під ним. Довга адреса переноситься лише після «@» (або, якщо й так не
            // влазить, цілими частинами), а не посеред домену, як було з overflow-wrap: anywhere
            caption: (
              <span className="flex min-w-0 flex-col">
                {loginName(a) ? <span className="[overflow-wrap:break-word]">{breakAfterAt(loginName(a))}</span> : null}
                <span>{rolesText(a.roles)}</span>
              </span>
            ),
            status: needsTeacherLink(a) ? (
              <StatusText kind="pending">Без викладача</StatusText>
            ) : (
              <StatusText kind={STATUS_KIND[a.status]}>{STATUS_LABEL[a.status]}</StatusText>
            ),
          })}
          rowActions={readOnly ? undefined : (a) => <RowActions rowLabel={a.displayName} actions={actionsFor(a)} />}
          empty={
            offline ? (
              <OfflineState size="sm" description="Список ще не завантажено. Він зʼявиться сам, щойно відновиться звʼязок." />
            ) : filtered ? (
              <EmptyState
                size="sm"
                title="За цим фільтром нікого немає."
                action={
                  <Button variant="ghost" size="sm" onClick={reset}>
                    Показати всіх
                  </Button>
                }
              />
            ) : (
              <EmptyState size="sm" title="Доступу ще ні в кого немає." />
            )
          }
        />
      </Panel>

      {dialog?.kind === 'grant' ? (
        <GrantAccessDialog
          open
          // закриття форми після успіху не має закрити вікно з посиланням, яке відкрив onGranted
          onOpenChange={(open) => (open ? undefined : setDialog((current) => (current?.kind === 'grant' ? null : current)))}
          onGranted={(granted) => setDialog({ kind: 'password', access: granted, granted: true })}
        />
      ) : null}
      {dialog?.kind === 'edit' ? (
        <EditAccessDialog key={dialog.access.id} access={dialog.access} open onOpenChange={(open) => (open ? undefined : setDialog(null))} />
      ) : null}
      {dialog?.kind === 'password' ? (
        <PasswordLinkDialog
          key={dialog.access.id}
          access={dialog.access}
          granted={dialog.granted}
          open
          onOpenChange={(open) => (open ? undefined : setDialog(null))}
        />
      ) : null}
    </div>
  );
}
