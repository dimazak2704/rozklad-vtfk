import type { TopicProgressDto } from '@/api/topics';
import { cn } from '@/lib/cn';
import { progressShare, progressSentence } from './topic-model';

export interface TopicProgressLineProps {
  progress: TopicProgressDto;
  className?: string;
}

/**
 * «Пройдено 18 з 32 тем · відставання 2 пари»: речення й тонка смуга під ним. Відставання — словом і кольором
 * тексту зміни (читається й у відтінках сірого: слово «відставання»), без червоної заливки.
 */
export function TopicProgressLine({ progress, className }: TopicProgressLineProps) {
  const sentence = progressSentence(progress);
  if (!sentence) return null;
  const [head, lag] = sentence.split(' · ');
  const share = progressShare(progress);
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <p role="status" aria-live="polite" className="text-ui text-primary">
        <span className="font-[650]">{head}</span>
        {lag ? <span className="text-change"> · {lag}</span> : null}
      </p>
      <div
        role="meter"
        aria-label="Пройдено тем"
        aria-valuemin={0}
        aria-valuemax={progress.topics}
        aria-valuenow={progress.coveredTopics}
        aria-valuetext={head}
        className="h-1 w-full max-w-md overflow-hidden rounded-full bg-sunken"
      >
        <div
          className="h-full origin-left rounded-full bg-[var(--text-color-secondary)] transition-transform duration-300 ease-out motion-reduce:transition-none"
          style={{ transform: `scaleX(${share})` }}
        />
      </div>
    </div>
  );
}
