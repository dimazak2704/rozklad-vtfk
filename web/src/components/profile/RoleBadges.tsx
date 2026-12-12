import { Badge } from '@/components/ui';
import { cn } from '@/lib/cn';
import { roleLabels, type RoleLabelsInput } from './profile-model';

export interface RoleBadgesProps extends RoleLabelsInput {
  className?: string;
}

/**
 * Ролі людини тихими нейтральними позначками: «Викладач», «Куратор 4КІ1», «Диспетчер» або «Студент 4КІ1,
 * 1 підгрупа». Колір тут нічого не означає, тож його немає (DESIGN §11.12).
 */
export function RoleBadges({ className, ...input }: RoleBadgesProps) {
  const labels = roleLabels(input);
  if (labels.length === 0) return null;
  return (
    <ul aria-label="Ролі" className={cn('flex flex-wrap gap-1.5', className)}>
      {labels.map((label) => (
        <li key={label} className="max-w-full">
          <Badge className="max-w-full truncate">{label}</Badge>
        </li>
      ))}
    </ul>
  );
}
