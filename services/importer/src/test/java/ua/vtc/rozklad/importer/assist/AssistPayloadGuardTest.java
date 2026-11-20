package ua.vtc.rozklad.importer.assist;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.assist.AssistPayloadGuard.Reason;

/**
 * The importer's second line of defence (ROADMAP §5.7). Names are synthetic: «Зорянчук», «Ладимира», «Остапчин».
 */
class AssistPayloadGuardTest {

    private static final String SALT = "c2FsdC1mb3ItdGVzdHM";
    private static final List<String> PLACEHOLDERS = List.of("[S1]", "[S2]", "[S12]", "[PERSON]", "[NAME]", "[EMAIL]",
            "[PHONE]", "[NUMBER]", "[RECORD_BOOK]", "[INITIALS]");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** Core's list for one synthetic student: case forms of the surname and the first name. */
    private final AssistPayloadGuard guard = new AssistPayloadGuard(SALT,
            List.of(hash("зорянчук"), hash("зорянчука"), hash("зорянчукові"), hash("ладимира"), hash("ладимири"),
                    hash("остап'юк")),
            PLACEHOLDERS);

    @Test
    void maskedPayloadPasses() {
        assertThat(guard.check(json("""
                {"sheets":[{"name":"Аркуш1","rows":[["№","ПІБ","Залікова"],["1","[S1]","[RECORD_BOOK]"],
                 ["2","[S12]","[RECORD_BOOK]"]]}],"note":"[PERSON] просить перевірити [EMAIL], тел. [PHONE]",
                 "date":"2026-11-20","hours":12,"average":4.375,"group":"4КІ1","teacher":"[INITIALS] [NAME]"}
                """))).isEmpty();
    }

    @Test
    void aSingleSurnameIsFoundThroughTheHashListInAnyListedForm() {
        assertThat(guard.check(json("{\"text\":\"Пропуски в Зорянчука за жовтень\"}"))).containsExactly(Reason.ROSTER_NAME);
        assertThat(guard.check(json("{\"text\":\"ЗОРЯНЧУКОВІ\"}"))).containsExactly(Reason.ROSTER_NAME);
        assertThat(guard.check(json("{\"Ладимира\":1}"))).as("keys are scanned").containsExactly(Reason.ROSTER_NAME);
        assertThat(guard.check(json("{\"rows\":[[\"x\",\"ладимири\"]]}"))).containsExactly(Reason.ROSTER_NAME);
    }

    @Test
    void wordsAreNormalisedLikeCore() {
        // латинська «o» у кириличному слові, інший апостроф, апостроф на краю слова, дефіс ділить слова
        assertThat(guard.check(json("{\"t\":\"Зорянчук\"}".replace("о", "o")))).containsExactly(Reason.ROSTER_NAME);
        assertThat(guard.check(json("{\"t\":\"Остапʼюк\"}"))).containsExactly(Reason.ROSTER_NAME);
        assertThat(guard.check(json("{\"t\":\"'Остап’юк'\"}"))).containsExactly(Reason.ROSTER_NAME);
        assertThat(guard.check(json("{\"t\":\"Коваль-Зорянчук\"}"))).containsExactly(Reason.ROSTER_NAME);
        assertThat(guard.check(json("{\"t\":\"Зорянчуківна\"}"))).as("other forms are core's job").isEmpty();
    }

    @Test
    void theHashIsTheOneCoreSends() {
        assertThat(guard.hash("зорянчук")).isEqualTo(hash("зорянчук")).hasSize(32).matches("[0-9a-f]+");
        assertThat(AssistPayloadGuard.normalize("ЗoРЯНЧУК")).isEqualTo("зорянчук");
        assertThat(AssistPayloadGuard.normalize("Smith")).as("pure Latin stays Latin").isEqualTo("smith");
    }

    @ParameterizedTest
    @ValueSource(strings = {"пишіть на student.one@example.com", "Mail: a_b@college.edu.ua"})
    void emailsAreRejected(String text) {
        assertThat(guard.check(text(text))).contains(Reason.EMAIL);
    }

    @ParameterizedTest
    @ValueSource(strings = {"тел. +380 67 123 45 67", "0671234567", "(067) 123-45-67", "+48 601 234 567"})
    void phonesAreRejected(String text) {
        assertThat(guard.check(text(text))).contains(Reason.PHONE);
    }

    @Test
    void sixDigitsInARowAreRejectedInTextAndNumbers() {
        assertThat(guard.check(text("залікова 123456"))).containsExactly(Reason.DIGITS);
        assertThat(guard.check(json("{\"id\":1234567}"))).containsExactly(Reason.DIGITS);
        assertThat(guard.check(json("{\"x\":0.1234567}"))).containsExactly(Reason.DIGITS);
        assertThat(guard.check(text("12345 і 2026-11-20"))).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"Гнатюк Мирослава Тарасівна", "Сидоренко-Вовк Остап Ігорович", "Лук'ян Ілля Андрійович"})
    void cyrillicNameTriplesAreRejected(String text) {
        assertThat(guard.check(text("Довідка: " + text + " хворіла"))).contains(Reason.NAME_TRIPLE);
    }

    @ParameterizedTest
    @ValueSource(strings = {"Гнатюк М. Т.", "М.Т. Гнатюк", "підпис М. Т.", "К.В."})
    void initialsAreRejected(String text) {
        assertThat(guard.check(text(text))).contains(Reason.INITIALS);
    }

    @Test
    void allowlistedPlaceholdersAreRemovedButNameLikeEntriesAreIgnored() {
        AssistPayloadGuard loose = new AssistPayloadGuard(SALT, List.of(hash("зорянчук")),
                List.of("Зорянчук", "[S1]", "[INITIALS]", "К.В."));

        assertThat(loose.check(text("[S1] і [INITIALS]"))).isEmpty();
        assertThat(loose.check(text("Зорянчук"))).as("a name cannot be allowlisted").containsExactly(Reason.ROSTER_NAME);
        assertThat(loose.check(text("К.В."))).containsExactly(Reason.INITIALS);
        assertThat(guard.check(text("[S12][S12][S12][S12][S12][S12]"))).isEmpty();
    }

    @Test
    void manyReasonsAreReportedTogetherWithoutText() {
        Set<Reason> reasons = guard.check(json("""
                {"a":"Зорянчук","b":"x@y.ua","c":"Гнатюк Мирослава Тарасівна","d":["0671234567", 9999999]}
                """));

        assertThat(reasons).containsExactlyInAnyOrder(Reason.ROSTER_NAME, Reason.EMAIL, Reason.NAME_TRIPLE,
                Reason.PHONE, Reason.DIGITS);
    }

    @Test
    void withoutHashesOnlyThePatternsApply() {
        AssistPayloadGuard noRoster = new AssistPayloadGuard(SALT, List.of(), PLACEHOLDERS);

        assertThat(noRoster.check(text("Зорянчук"))).isEmpty();
        assertThat(noRoster.check(json("null"))).isEmpty();
        assertThat(noRoster.check(text("Гнатюк М. Т."))).containsExactly(Reason.INITIALS);
    }

    private static JsonNode text(String text) {
        return JSON.createObjectNode().put("text", text);
    }

    private static JsonNode json(String json) {
        return JSON.readTree(json);
    }

    /** Independent of the guard: lower-case hex of the first 16 bytes of SHA-256(salt + ":" + form). */
    private static String hash(String form) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest((SALT + ":" + form).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 16);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
