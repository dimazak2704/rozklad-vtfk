import type { ReactNode } from 'react';
import { useTelegramEnabled } from '@/api/meta';
import { useBellProfiles } from '@/api/public';
import type { SettingsDto } from '@/api/types';
import { SkeletonText } from '@/components/ui';
import { countLabel } from '@/lib/labels';
import { APPROVAL_OPTIONS, profileSummary } from './labels';
import { SettingsSection, SignaturePreview } from './SettingsSection';

const DAYS = ['день', 'дні', 'днів'] as const;

/** Назва налаштування й поточне значення; пояснення — дрібніше під значенням. */
function Value({ term, hint, children }: { term: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption text-muted">{term}</dt>
      <dd className="text-ui text-primary">{children}</dd>
      {hint ? <dd className="text-caption text-secondary">{hint}</dd> : null}
    </div>
  );
}

function BellProfileValue({ id }: { id: string | null }) {
  const profiles = useBellProfiles();
  if (id === null) return <>Не вибрано</>;
  if (profiles.isPending) return <SkeletonText lines={1} className="max-w-48" />;
  const profile = profiles.data?.profiles?.find((p) => p.id === id);
  if (!profile) return <span className="text-secondary">{profiles.isError ? 'Профілі не завантажилися' : 'Профіль не знайдено'}</span>;
  return (
    <>
      {profile.name} <span className="text-secondary">· {profileSummary(profile)}</span>
    </>
  );
}

interface SettingsViewProps {
  settings: SettingsDto;
  /** Довідка про нумерацію — у розділі «Розпорядження». */
  numbering: ReactNode;
  /** Моделі й витрати ШІ — у розділі «ШІ». */
  ai: ReactNode;
}

/**
 * Налаштування лише для перегляду (диспетчер без ролі адміністратора): ті самі розділи, що у формі, але значення —
 * звичайним текстом, без полів і кнопки збереження. Сервер однаково відповів би 403 на PUT.
 */
export function SettingsView({ settings, numbering, ai }: SettingsViewProps) {
  const telegram = useTelegramEnabled();
  const approval = APPROVAL_OPTIONS.find((option) => option.value === settings.approvalMode);

  return (
    <div className="flex flex-col">
      <SettingsSection id="changes" title="Заміни" description="Що відбувається, коли диспетчер обирає викладача на заміну.">
        <dl className="flex flex-col gap-4">
          <Value term="Як призначати заміну" hint={approval?.description}>
            {approval?.label ?? settings.approvalMode}
          </Value>
          <Value term="Скільки чекати відповіді">
            {settings.approvalMode === 'CONFIRM' ? (
              <span className="tabular-nums">{settings.confirmTimeoutMinutes} хв</span>
            ) : (
              <span className="text-secondary">Не діє: лише для режиму «Чекати згоди викладача»</span>
            )}
          </Value>
        </dl>
      </SettingsSection>

      <SettingsSection
        id="orders"
        title="Розпорядження"
        description="Підпис унизу кожного розпорядження. Номер присвоюється під час публікації, наскрізно в межах семестру."
      >
        <dl className="grid gap-4 sm:grid-cols-2">
          <Value term="Посада підписанта">{settings.signatoryPosition}</Value>
          <Value term="Імʼя підписанта">{settings.signatoryName}</Value>
        </dl>
        <SignaturePreview position={settings.signatoryPosition} name={settings.signatoryName} />
        {numbering}
      </SettingsSection>

      <SettingsSection id="schedule" title="Розклад" description="Дзвінки, облік годин і межі пар для генератора розкладу.">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Value term="Профіль дзвінків">
              <BellProfileValue id={settings.activeBellProfileId} />
            </Value>
          </div>
          <Value term="Годин за пару">
            <span className="tabular-nums">{settings.hoursPerPair}</span>
          </Value>
          {settings.teacherMaxPairsPerDay !== undefined ? (
            <Value term="Найбільше пар на день у викладача">
              <span className="tabular-nums">{settings.teacherMaxPairsPerDay}</span>
            </Value>
          ) : null}
          {settings.fridayMaxPairs !== undefined ? (
            <Value term="Максимум пар у пʼятницю">
              <span className="tabular-nums">{settings.fridayMaxPairs}</span>
            </Value>
          ) : null}
        </dl>
      </SettingsSection>

      <SettingsSection id="public" title="Публічний сайт" description="Що бачать студенти й батьки без входу.">
        <dl className="flex flex-col gap-4">
          <Value term="Назва коледжу">{settings.collegeName}</Value>
          <Value term="Повні імена викладачів">
            {settings.showTeacherFullNames ? 'Показуються на сторінці викладача, у картці заняття й у пошуку' : 'Лише прізвище та ініціали, як у друкованому розкладі'}
          </Value>
          <Value term="Історія замін для відвідувачів">
            {settings.changesHistoryDays === 0 ? 'Лише від сьогодні' : <span className="tabular-nums">{countLabel(settings.changesHistoryDays, DAYS)} назад</span>}
          </Value>
        </dl>
      </SettingsSection>

      <SettingsSection
        id="ai"
        title="ШІ"
        description={telegram ? 'Розбір відсутностей з повідомлень у боті й розпізнавання документів під час імпорту.' : 'Розпізнавання документів під час імпорту.'}
      >
        {ai}
      </SettingsSection>
    </div>
  );
}
