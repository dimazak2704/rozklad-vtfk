import { ApiError } from '@/api/errors';
import { AiSuggestionPanel } from '@/components/ai';
import { Section } from '@/components/ui';

const noop = () => undefined;

/** Стани панелі пропозиції ШІ (0b-5c): тексти й позначки синтетичні, імен студентів тут немає. */
export function AiDemos() {
  return (
    <Section
      id="ai"
      title="ШІ"
      description="Панель пропозиції ШІ: очікування, запит, готова пропозиція з «Що бачив ШІ», відмова й режим із можливостей."
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <AiSuggestionPanel purpose="STUDENT_LIST_LAYOUT" title="Стовпці списку групи" state="idle" onRequest={noop} />
        <AiSuggestionPanel purpose="PROGRAM_TOPICS" mode="DEMO" title="Теми з робочої програми" state="loading" onCancel={noop} />
        <AiSuggestionPanel
          purpose="STUDENT_LIST_LAYOUT"
          mode="LIVE"
          title="Стовпці списку групи"
          state="ready"
          onAccept={noop}
          onDismiss={noop}
          onRequest={noop}
          masked="Рядок 3: [S1] | [RECORD_BOOK] | [EMAIL]; рядок 4: [S2] | [RECORD_BOOK] | [PHONE]"
        >
          <p>Прізвище й ім&apos;я — стовпець B, номер заліковки — C, пошта — D. Рядки 1–2 — шапка.</p>
        </AiSuggestionPanel>
        <AiSuggestionPanel
          purpose="TEXT_DRAFT"
          mode="LIVE"
          title="Чернетка повідомлення"
          state="error"
          error={new ApiError({ status: 422, code: 'AI_PAYLOAD_REJECTED' })}
          onRequest={noop}
          onDismiss={noop}
        />
        <AiSuggestionPanel purpose="GROUP_SUMMARY" title="Огляд групи" state="idle" onRequest={noop} />
      </div>
    </Section>
  );
}
