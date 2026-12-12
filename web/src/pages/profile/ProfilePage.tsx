import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useEmailPreferences } from '@/api/email';
import { useTelegramEnabled } from '@/api/meta';
import { isTelegramBound, useMyTelegram } from '@/api/my-telegram';
import type { EmailAddressStatus } from '@/api/types';
import { ACTIVE_ROUTES, paths } from '@/app/routes';
import { useCurrentProfile, type CurrentProfileState } from '@/auth/useCurrentProfile';
import { TelegramLink } from '@/components/notifications/TelegramLink';
import { AppearanceSection } from '@/components/profile/AppearanceSection';
import { CompletenessRing } from '@/components/profile/CompletenessRing';
import { ProfileHeader } from '@/components/profile/ProfileHeader';
import { ProfileRow, ProfileSection } from '@/components/profile/ProfileRows';
import { profileSteps, subgroupLabel } from '@/components/profile/profile-model';
import { RoleBadges } from '@/components/profile/RoleBadges';
import { SecuritySection } from '@/components/profile/SecuritySection';
import { PageErrorBanner, PageHeader, Skeleton } from '@/components/ui';

const TITLE = 'Профіль';

/** Посилання-рядок на іншу сторінку кабінету: увесь рядок — ціль 44+ px. */
function RowLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-11 items-center gap-1 rounded-control text-ui font-[650] text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      {children}
      <ChevronRight aria-hidden="true" className="size-4" />
    </Link>
  );
}

/** Сторінка налаштувань сповіщень студента (лейн 1-4c) — лише коли вона вже є в реєстрі. */
function studentNotificationsPath(): string | null {
  return ACTIVE_ROUTES.some((route) => route.path === '/s/notifications') ? '/s/notifications' : null;
}

function ProfileSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true">
      <span className="sr-only" role="status">
        Відкриваємо профіль…
      </span>
      <Skeleton className="h-9 w-40" />
      <div className="flex items-center gap-4">
        <Skeleton className="size-16 rounded-full" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-32" />
        </div>
      </div>
      <Skeleton className="h-40 w-full max-w-3xl" />
    </div>
  );
}

interface LayoutProps {
  profile: CurrentProfileState;
  ring: ReactNode;
  telegram: ReactNode;
  account: ReactNode;
  notifications: ReactNode;
  staff: boolean;
}

/**
 * Каркас для всіх ролей: хто я й готовність профілю зверху, далі Telegram (на телефоні він одразу під кільцем —
 * людина бачить, як сегмент домальовується, коли бот привʼязав чат), обліковий запис, сповіщення, безпека, вигляд.
 */
function ProfileLayout({ profile, ring, telegram, account, notifications, staff }: LayoutProps) {
  const user = profile.user;
  if (!user) return null;
  return (
    <div className="flex flex-col gap-8 lg:gap-10">
      <PageHeader title={TITLE} size="headline" />
      <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between lg:gap-12">
        <ProfileHeader
          name={user.name}
          username={user.username}
          email={user.email}
          badges={<RoleBadges roles={profile.roles} curatedGroups={profile.curatedGroups} student={profile.student} />}
          className="lg:pt-1"
        />
        {ring ? <div className="lg:w-80 lg:shrink-0">{ring}</div> : null}
      </div>
      <div className="flex max-w-3xl flex-col gap-10">
        {telegram}
        {account}
        {notifications}
        <SecuritySection staff={staff} username={user.username} onSignOut={() => void profile.signOut()} />
        <AppearanceSection />
      </div>
    </div>
  );
}

/** Профіль студента: група й підгрупа, власний Telegram (лише особистий чат), вхід через Google. */
function StudentProfile({ profile }: { profile: CurrentProfileState }) {
  const telegramEnabled = useTelegramEnabled();
  const student = profile.student;
  const telegram = useMyTelegram({ enabled: telegramEnabled });
  const steps = profileSteps({
    audience: 'STUDENT',
    teacherLinked: false,
    isTeacher: false,
    studentLinked: student !== null,
    emailStatus: null,
    telegramEnabled,
    telegramBound: isTelegramBound(telegram.data),
  });
  const ready = !telegramEnabled || !telegram.isPending;
  const notificationsPath = studentNotificationsPath();
  const sub = student ? subgroupLabel(student.subgroups) : null;
  const subgroup = student?.subgroups.length === 1 ? student.subgroups[0] : undefined;

  return (
    <ProfileLayout
      profile={profile}
      staff={false}
      ring={steps.length >= 2 ? ready ? <CompletenessRing steps={steps} /> : <Skeleton className="h-36 w-full" /> : null}
      telegram={telegramEnabled ? <TelegramLink audience="STUDENT" allowUnlink /> : null}
      account={
        <ProfileSection title="Навчання">
          {student ? (
            <ProfileRow
              label="Група"
              action={<RowLink to={`${paths.group(student.groupCode)}${subgroup ? `?sub=${subgroup}` : ''}`}>Розклад групи</RowLink>}
            >
              <span className="font-[650]">{student.groupCode}</span>
              {sub ? <span className="text-secondary">, {sub}</span> : null}
            </ProfileRow>
          ) : (
            <ProfileRow label="Група">
              <span className="text-secondary">
                Обліковий запис ще не повʼязаний зі студентом. Попросіть куратора привʼязати його до вас у списку групи.
              </span>
            </ProfileRow>
          )}
        </ProfileSection>
      }
      notifications={
        notificationsPath ? (
          <ProfileSection title="Сповіщення">
            <ProfileRow label="Що надсилати" action={<RowLink to={notificationsPath}>Налаштувати</RowLink>}>
              {/* без бота нічого не обіцяє чат (TELEGRAM_ENABLED=false) */}
              <span className="text-secondary">Оцінки, пропуски, заміни: {telegramEnabled ? 'у кабінет і в Telegram.' : 'у кабінет.'}</span>
            </ProfileRow>
          </ProfileSection>
        ) : null
      }
    />
  );
}

/** Профіль персоналу: викладач (і куратор), диспетчер. Пошта для листів і Telegram — лише для викладача. */
function StaffProfile({ profile }: { profile: CurrentProfileState }) {
  const telegramEnabled = useTelegramEnabled();
  const teacher = profile.me?.teacher ?? null;
  const isTeacher = profile.isTeacher;
  const email = useEmailPreferences();
  const telegram = useMyTelegram({ enabled: telegramEnabled && teacher !== null });
  const emailStatus: EmailAddressStatus | null = email.data?.addressStatus ?? null;
  const steps = profileSteps({
    audience: 'STAFF',
    teacherLinked: teacher !== null,
    isTeacher,
    studentLinked: false,
    emailStatus,
    // без викладача Telegram кабінету підключати нікому — пункт тоді «не готово» з поясненням першого кроку
    telegramEnabled,
    telegramBound: teacher !== null && isTelegramBound(telegram.data),
  });
  const ready = !email.isPending && (!telegramEnabled || teacher === null || !telegram.isPending);

  return (
    <ProfileLayout
      profile={profile}
      staff
      ring={steps.length >= 2 ? ready ? <CompletenessRing steps={steps} /> : <Skeleton className="h-36 w-full" /> : null}
      telegram={telegramEnabled && teacher ? <TelegramLink audience="TEACHER" teacherId={teacher.id} allowUnlink /> : null}
      account={
        <ProfileSection title="Обліковий запис">
          <ProfileRow label="Викладач">
            {teacher ? (
              teacher.displayName
            ) : (
              <span className="text-secondary">
                {isTeacher ? 'Обліковий запис ще не повʼязаний з викладачем. Зверніться до диспетчера.' : 'Обліковий запис диспетчера без розкладу викладача.'}
              </span>
            )}
          </ProfileRow>
          {profile.curatedGroups.length > 0 ? (
            <ProfileRow label="Кураторство">{profile.curatedGroups.map((group) => group.code).join(', ')}</ProfileRow>
          ) : null}
          {email.data?.address ? <ProfileRow label="Пошта для листів">{email.data.address}</ProfileRow> : null}
        </ProfileSection>
      }
      notifications={
        isTeacher ? (
          <ProfileSection title="Сповіщення">
            <ProfileRow label="Листи й Telegram" action={<RowLink to="/me/notifications">Налаштувати</RowLink>}>
              <span className="text-secondary">Які листи про ваші заміни приходять на пошту.</span>
            </ProfileRow>
          </ProfileSection>
        ) : null
      }
    />
  );
}

/**
 * «Профіль» (P-01) для кожної ролі: `/me/profile` персоналу й `/s/profile` студента (DEC-06). Тиха сторінка
 * налаштувань: хто я, готовність профілю, мій Telegram (wow-момент — рядок стає «привʼязано» наживо, а сегмент
 * кільця домальовується), обліковий запис, сповіщення, безпека, тема.
 */
export default function ProfilePage() {
  const profile = useCurrentProfile();
  if (profile.profilePending || !profile.user) return <ProfileSkeleton />;
  if (profile.profileError) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={TITLE} size="headline" />
        <PageErrorBanner
          error={profile.profileError}
          title="Не вдалося відкрити профіль"
          onRetry={profile.refetchProfile}
          retrying={profile.profileFetching}
        />
      </div>
    );
  }
  return profile.isStudent ? <StudentProfile profile={profile} /> : <StaffProfile profile={profile} />;
}
