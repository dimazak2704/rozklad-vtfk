package ua.vtc.rozklad.core.assist.internal.ask;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * {@code app.assist.ask.*}: limits of the natural-language questions and drafts (lane 3-7a).
 *
 * @param aiCallsPerHour   AI calls (questions that need the LLM and drafts) one account may make in a sliding
 *                         hour; protects the shared daily caps of the importer from one busy user
 * @param maxQuestionChars longest question
 * @param maxDraftChars    longest draft context
 * @param llmGroupsMax     largest number of groups a question's roster is masked against before the LLM is asked;
 *                         more (an admin without a group) and the question stays on the rules path
 */
@Validated
@ConfigurationProperties("app.assist.ask")
public record AskProperties(
        @Min(1) @DefaultValue("60") int aiCallsPerHour,
        @Min(20) @Max(2000) @DefaultValue("500") int maxQuestionChars,
        @Min(100) @Max(10000) @DefaultValue("2000") int maxDraftChars,
        @Min(1) @DefaultValue("20") int llmGroupsMax) {
}
