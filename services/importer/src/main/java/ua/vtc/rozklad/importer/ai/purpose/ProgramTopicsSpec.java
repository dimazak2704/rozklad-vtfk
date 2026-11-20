package ua.vtc.rozklad.importer.ai.purpose;

import static ua.vtc.rozklad.importer.ai.AiSchemas.arrayOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.enumOf;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullable;
import static ua.vtc.rozklad.importer.ai.AiSchemas.nullableString;
import static ua.vtc.rozklad.importer.ai.AiSchemas.object;
import static ua.vtc.rozklad.importer.ai.AiSchemas.props;
import static ua.vtc.rozklad.importer.ai.AiSchemas.string;

import java.util.Map;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.importer.ai.AiPurpose;

/**
 * Topics with hours from a discipline programme (J-02, lane 2-1a). Input: the text of the programme's thematic plan,
 * for example {@code {"discipline":"Бази даних","text":"Тема 1. …"}}; answer: the topics in order.
 */
@Component
public class ProgramTopicsSpec implements AssistPurposeSpec {

    static final String PROMPT = """
            Це текст тематичного плану з робочої програми навчальної дисципліни коледжу. Випиши всі теми в тому
            порядку, як вони йдуть у документі. number — номер теми, як надруковано («1», «1.2»), або null; title — назва теми
            без номера; hours — кількість годин теми з плану або null, якщо її не видно; kind — вид заняття: LECTURE (лекція),
            PRACTICE (практичне чи семінар), LAB (лабораторна), SELF_STUDY (самостійна робота), OTHER; section — назва розділу
            чи модуля, до якого належить тема, або null. Нічого не додавай від себе. Сумніви пиши у warnings.
            """;

    @Override
    public AiPurpose purpose() {
        return AiPurpose.PROGRAM_TOPICS;
    }

    @Override
    public String prompt() {
        return PROMPT;
    }

    @Override
    public int dailyCap() {
        return 100;
    }

    @Override
    public Map<String, Object> schema() {
        Map<String, Object> topic = object(props(
                "number", nullableString(),
                "title", string(),
                "hours", nullable("number"),
                "kind", enumOf("LECTURE", "PRACTICE", "LAB", "SELF_STUDY", "OTHER"),
                "section", nullableString()));
        return object(props(
                "topics", arrayOf(topic),
                "warnings", arrayOf(string())));
    }
}
