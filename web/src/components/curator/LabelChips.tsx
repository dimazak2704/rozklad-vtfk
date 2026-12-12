import type { LabelChipDto } from '@/api/curator';
import { Badge } from '@/components/ui';
import { labelTone } from './insight';

/** Мітки студента: назва словом, колір лише підкріплює. Мітка одного журналу — з підказкою, що вона не групова. */
export function LabelChips({ labels, size = 'sm' }: { labels: ReadonlyArray<Pick<LabelChipDto, 'id' | 'name' | 'colorToken' | 'groupWide'>>; size?: 'sm' | 'md' }) {
  if (labels.length === 0) return null;
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {labels.map((label) => (
        <Badge key={label.id} tone={labelTone(label.colorToken)} size={size} title={label.groupWide ? undefined : 'Мітка одного журналу'}>
          {label.name}
        </Badge>
      ))}
    </span>
  );
}
