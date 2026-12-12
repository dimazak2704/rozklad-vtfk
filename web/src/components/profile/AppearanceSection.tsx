import { THEME_OPTIONS } from '@/components/shell/theme-options';
import { SegmentedControl } from '@/components/ui';
import { useThemeStore, type ThemePreference } from '@/stores/theme';
import { ProfileRow, ProfileSection } from './ProfileRows';

const SEGMENTS = THEME_OPTIONS.map((option) => ({ value: option.value, label: option.label }));

/**
 * «Вигляд»: тема (як у системі, світла, темна) — той самий вибір, що в меню облікового запису й «Ще», тож
 * перемикач тут і там завжди показує одне. Зберігається на пристрої.
 */
export function AppearanceSection() {
  const preference = useThemeStore((state) => state.preference);
  const setPreference = useThemeStore((state) => state.setPreference);
  return (
    <ProfileSection title="Вигляд">
      <ProfileRow label="Тема">
        <SegmentedControl<ThemePreference>
          aria-label="Тема"
          value={preference}
          onValueChange={setPreference}
          options={SEGMENTS}
          className="w-full sm:max-w-md"
          stretch
        />
      </ProfileRow>
    </ProfileSection>
  );
}
