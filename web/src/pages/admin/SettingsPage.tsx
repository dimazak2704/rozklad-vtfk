import { Link } from 'react-router';
import { usePublicMeta } from '@/api/meta';
import { useSettings } from '@/api/settings';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { OfflineState } from '@/components/admin-daily/OfflineState';
import { AiInfo, NumberingInfo } from '@/components/admin-daily/settings/ReadOnlyBlocks';
import { SettingsForm } from '@/components/admin-daily/settings/SettingsForm';
import { SettingsNav } from '@/components/admin-daily/settings/SettingsNav';
import { SettingsView } from '@/components/admin-daily/settings/SettingsView';
import { ReadOnlyNote } from '@/components/admin/ReadOnlyNote';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { LoadingRegion, PageErrorBanner, PageHeader, Skeleton, SkeletonText } from '@/components/ui';

function FormSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо налаштування…" className="flex flex-col gap-8">
      {[0, 1, 2].map((key) => (
        <div key={key} className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <SkeletonText lines={2} />
          <div className="flex flex-col gap-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-9 w-full max-w-md" />
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-9 w-full max-w-md" />
          </div>
        </div>
      ))}
    </LoadingRegion>
  );
}

/** Налаштування системи: погодження замін, підписант розпорядження, дзвінки, публічний сайт, ШІ. */
export default function SettingsPage() {
  const settings = useSettings();
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? undefined;
  // диспетчер бачить налаштування, але змінює їх лише адміністратор
  const readOnly = !useCurrentUser().canManageSystem;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Налаштування"
        meta={
          // одним абзацом: рядок контексту — flex-контейнер, і окремий текстовий вузол «.» став би своїм елементом
          // з проміжком перед ним; посилання з крапкою не розриваються
          <span>
            {readOnly ? 'Тут видно, як налаштовано систему.' : 'Зміни діють одразу після збереження.'} Листи на пошту —{' '}
            <span className="whitespace-nowrap">
              <Link to="/admin/notifications" className="font-[650] text-accent underline-offset-2 hover:underline">
                у «Сповіщеннях»
              </Link>
              .
            </span>
          </span>
        }
      />
      {readOnly ? <ReadOnlyNote className="max-w-[80rem]" /> : null}
      <div className="grid max-w-[80rem] items-start gap-4 xl:grid-cols-[13rem_minmax(0,1fr)] xl:gap-7">
        {waitsForNetwork(settings) ? (
          <div className="col-span-full">
            <OfflineState description="Налаштування ще не завантажені. Вони зʼявляться самі, щойно відновиться звʼязок." />
          </div>
        ) : settings.isPending ? (
          <>
            <Skeleton className="h-11 w-full xl:h-56" />
            <FormSkeleton />
          </>
        ) : settings.isError ? (
          <PageErrorBanner className="col-span-full" error={settings.error} title="Налаштування не завантажено" retrying={settings.isFetching} onRetry={() => void settings.refetch()} />
        ) : (
          <>
            <SettingsNav />
            {readOnly ? (
              <SettingsView settings={settings.data} numbering={<NumberingInfo semester={semester} />} ai={<AiInfo />} />
            ) : (
              <SettingsForm settings={settings.data} numbering={<NumberingInfo semester={semester} />} ai={<AiInfo />} />
            )}
          </>
        )}
      </div>
    </div>
  );
}
