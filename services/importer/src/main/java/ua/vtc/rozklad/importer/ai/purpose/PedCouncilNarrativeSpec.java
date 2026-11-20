package ua.vtc.rozklad.importer.ai.purpose;

import static ua.vtc.rozklad.importer.ai.AiSchemas.arrayOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;
import static ua.vtc.rozklad.importer.ai.AiSchemas.string;

import java.util.Map;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * The narrative of the pedagogical council report (D-06, lane 4-3a). Input: aggregates of the department or the
 * college for a semester with small counts suppressed; answer: sections of a formal text.
 */
@Component
public class PedCouncilNarrativeSpec implements AssistPurposeSpec {

    static final String PROMPT = """
            Це знеособлені підсумки семестру (успішність, якість знань, пропуски, борги за групами й курсами;
            кількості менші за 3 показано як «<3») для звіту на педагогічну раду коледжу. Напиши текст офіційно-діловим
            стилем: sections — розділи у логічному порядку (title — назва розділу, text — один-два абзаци з цифрами з вхідних
            даних); summary — висновок у двох-трьох реченнях. Не називай студентів навіть псевдонімами і не вигадуй цифр.
            """;

    @Override
    public AiPurpose purpose() {
        return AiPurpose.PED_COUNCIL_NARRATIVE;
    }

    @Override
    public String prompt() {
        return PROMPT;
    }

    @Override
    public int dailyCap() {
        return 30;
    }

    @Override
    public Long maxTokens() {
        return 8000L;
    }

    @Override
    public Map<String, Object> schema() {
        Map<String, Object> section = object(props(
                "title", string(),
                "text", string()));
        return object(props(
                "sections", arrayOf(section),
                "summary", string()));
    }
}
