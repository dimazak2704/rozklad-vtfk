package ua.vtc.rozklad.core.assist.internal.masking;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.UUID;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.assist.RosterEntry;

/**
 * {@link RosterMasker} on generated rosters (never a real list): case endings, apostrophes, double surnames, short
 * forms, initials, namesakes, people outside the roster, contacts and JSON.
 */
class RosterMaskerTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static RosterEntry student(String last, String first, String middle) {
        return new RosterEntry(UUID.nameUUIDFromBytes((last + first).getBytes()), last, first, middle, null, null);
    }

    private static String mask(List<RosterEntry> roster, String text) {
        return new RosterMasker(roster, Diminutives.builtIn()).mask(text, new PseudonymMap());
    }

    @Nested
    class CaseEndings {

        @ParameterizedTest
        @ValueSource(strings = {"Коваленко", "Коваленка", "Коваленкові", "Коваленку", "Коваленком", "коваленко",
                "КОВАЛЕНКА"})
        void surnameInEndingO(String form) {
            assertThat(mask(List.of(student("Коваленко", "Олег", "Петрович")), "Оцінку отримав " + form + " сьогодні"))
                    .isEqualTo("Оцінку отримав [S1] сьогодні");
        }

        @ParameterizedTest
        @ValueSource(strings = {"Ковальська", "Ковальської", "Ковальській", "Ковальську", "Ковальською",
                "Ковальський", "Ковальського"})
        void adjectivalSurname(String form) {
            assertThat(mask(List.of(student("Ковальська", "Ірина", "Василівна")), "Була " + form + "."))
                    .isEqualTo("Була [S1].");
        }

        @ParameterizedTest
        @ValueSource(strings = {"Коваль", "Коваля", "Ковалю", "Ковалем", "Ковалеві"})
        void softSurname(String form) {
            assertThat(mask(List.of(student("Коваль", "Тарас", null)), form + " запізнився")).isEqualTo("[S1] запізнився");
        }

        @ParameterizedTest
        @ValueSource(strings = {"Лебедя", "Лебедеві", "Лебідь"})
        void vowelAlternation(String form) {
            assertThat(mask(List.of(student("Лебідь", "Марко", null)), "про " + form)).isEqualTo("про [S1]");
        }

        @ParameterizedTest
        @ValueSource(strings = {"Кравець", "Кравця", "Кравцем", "Кравцеві"})
        void fleetingVowel(String form) {
            assertThat(mask(List.of(student("Кравець", "Назар", null)), form)).isEqualTo("[S1]");
        }

        @ParameterizedTest
        @ValueSource(strings = {"Мельник", "Мельника", "Мельникові", "Мельником", "Мельниками"})
        void consonantSurnameAndThePluralFallback(String form) {
            assertThat(mask(List.of(student("Мельник", "Яна", null)), "і " + form)).isEqualTo("і [S1]");
        }

        @ParameterizedTest
        @ValueSource(strings = {"Ольга", "Ольги", "Ользі", "Ольгою", "Ольго"})
        void firstNameWithConsonantAlternation(String form) {
            assertThat(mask(List.of(student("Шевчук", "Ольга", "Іванівна")), "Скажіть " + form))
                    .isEqualTo("Скажіть [S1]");
        }

        @ParameterizedTest
        @ValueSource(strings = {"Андрій", "Андрія", "Андрієві", "Андрієм", "Андрію"})
        void firstNameInJ(String form) {
            assertThat(mask(List.of(student("Бондар", "Андрій", "Олегович")), form + " пропустив"))
                    .isEqualTo("[S1] пропустив");
        }

        @ParameterizedTest
        @ValueSource(strings = {"Петрова", "Петрової", "Петровій", "Петров", "Петровим"})
        void russianTypeSurname(String form) {
            assertThat(mask(List.of(student("Петрова", "Дарина", null)), "у " + form)).isEqualTo("у [S1]");
        }

        @Test
        void patronymicAlone() {
            assertThat(mask(List.of(student("Шевчук", "Ольга", "Іванівна")), "Іванівні передали"))
                    .isEqualTo("[S1] передали");
        }
    }

    @Nested
    class Spelling {

        @ParameterizedTest
        @ValueSource(strings = {"П'ятничук", "П’ятничук", "Пʼятничуку", "П`ятничука"})
        void anyApostrophe(String form) {
            assertThat(mask(List.of(student("Пʼятничук", "Остап", null)), form + " відповідав"))
                    .isEqualTo("[S1] відповідав");
        }

        @Test
        void doubleSurnameWholeOrByParts() {
            List<RosterEntry> roster = List.of(student("Іваненко-Петренко", "Марія", "Олегівна"));
            assertThat(mask(roster, "Іваненко-Петренко Марія")).isEqualTo("[S1]");
            assertThat(mask(roster, "Петренко сказала")).isEqualTo("[S1] сказала");
        }

        @Test
        void latinLookAlikeLettersInsideACyrillicWord() {
            // латинські K, o, a
            assertThat(mask(List.of(student("Коваленко", "Олег", null)), "Kоваленкo прийшов"))
                    .isEqualTo("[S1] прийшов");
        }

        @Test
        void officialTransliteration() {
            assertThat(mask(List.of(student("Коваленко", "Юлія", null)), "Kovalenko Yuliia")).isEqualTo("[S1]");
        }

        @Test
        void quotesAroundANameAreKept() {
            assertThat(mask(List.of(student("Коваль", "Тарас", null)), "«Коваль» і 'Коваль'"))
                    .isEqualTo("«[S1]» і '[S1]'");
        }
    }

    @Nested
    class ShortForms {

        @ParameterizedTest
        @ValueSource(strings = {"Сашко", "Сашка", "Сашкові", "Саша", "Саші", "Олесь"})
        void diminutivesOfTheFirstName(String form) {
            assertThat(mask(List.of(student("Гребінь", "Олександр", null)), form + " не здав"))
                    .isEqualTo("[S1] не здав");
        }

        @Test
        void aShortFormSharedByTwoStudentsIsNotGuessed() {
            List<RosterEntry> roster = List.of(student("Гребінь", "Олександр", null),
                    student("Дорош", "Олександра", null));
            assertThat(mask(roster, "Саша не здав")).isEqualTo("[NAME] не здав");
        }
    }

    @Nested
    class InitialsAndNamesakes {

        private final List<RosterEntry> namesakes = List.of(student("Коваленко", "Олег", "Петрович"),
                student("Коваленко", "Ірина", "Сергіївна"));

        @Test
        void initialsAfterOrBeforeTheSurnameAreAbsorbed() {
            List<RosterEntry> roster = List.of(student("Коваленко", "Олег", "Петрович"));
            assertThat(mask(roster, "Коваленко О. П. відсутній")).isEqualTo("[S1] відсутній");
            assertThat(mask(roster, "О.П. Коваленко відсутній")).isEqualTo("[S1] відсутній");
            assertThat(mask(roster, "Коваленко О.П.")).isEqualTo("[S1]");
        }

        @Test
        void initialsPickTheNamesake() {
            assertThat(mask(namesakes, "Коваленко І. С.")).isEqualTo("[S1]");
            PseudonymMap pseudonyms = new PseudonymMap();
            new RosterMasker(namesakes, Diminutives.builtIn()).mask("Коваленко І.", pseudonyms);
            assertThat(pseudonyms.studentFor("[S1]")).get().extracting(RosterEntry::firstName).isEqualTo("Ірина");
        }

        @Test
        void aSurnameOfTwoStudentsWithoutMoreIsAName() {
            assertThat(mask(namesakes, "Коваленко відсутній")).isEqualTo("[NAME] відсутній");
            assertThat(mask(namesakes, "Коваленко Олег відсутній")).isEqualTo("[S1] відсутній");
        }

        @Test
        void twoStudentsSideBySideGetTwoPseudonyms() {
            List<RosterEntry> roster = List.of(student("Коваленко", "Олег", null), student("Мельник", "Яна", null));
            assertThat(mask(roster, "Коваленко Олег Мельник Яна")).isEqualTo("[S1] [S2]");
            assertThat(mask(roster, "Коваленко Олег, Мельник Яна; Коваленко")).isEqualTo("[S1], [S2]; [S1]");
        }

        @Test
        void sameStudentSamePseudonymAcrossTexts() {
            RosterMasker masker = new RosterMasker(List.of(student("Коваленко", "Олег", null),
                    student("Мельник", "Яна", null)), Diminutives.builtIn());
            PseudonymMap pseudonyms = new PseudonymMap();
            assertThat(masker.mask("Мельник", pseudonyms)).isEqualTo("[S1]");
            assertThat(masker.mask("Коваленко і Мельник", pseudonyms)).isEqualTo("[S2] і [S1]");
            assertThat(pseudonyms.unmask("[S2] і [S1], [S9]", RosterEntry::displayName))
                    .isEqualTo("Коваленко Олег і Мельник Яна, [S9]");
        }
    }

    @Nested
    class OutsideTheRoster {

        @Test
        void aFullNameTripleOfSomeoneElseIsAPerson() {
            assertThat(mask(List.of(), "Звернувся Петренко Іван Сергійович з 2КІ1"))
                    .isEqualTo("Звернувся [PERSON] з 2КІ1");
        }

        @Test
        void surnameWithInitialsAndBareInitials() {
            assertThat(mask(List.of(), "Викладач Кренцін М. Д. і М.Д. погодили"))
                    .isEqualTo("Викладач [PERSON] і [INITIALS] погодили");
            assertThat(mask(List.of(), "М. Д. Кренцін")).isEqualTo("[PERSON]");
        }

        @Test
        void namesWithAnApostropheOutsideTheRosterArePeopleToo() {
            assertThat(mask(List.of(), "Звернувся Лук'ян Ілля Андрійович")).isEqualTo("Звернувся [PERSON]");
            assertThat(mask(List.of(), "Підписав Остап’юк М. Т. сьогодні")).isEqualTo("Підписав [PERSON] сьогодні");
        }

        @Test
        void ordinaryTextStaysAsItIs() {
            String text = "Лабораторна робота №3, оцінка 5, 2 пари пропусків за 20.11.2026, група 4КІ1.";
            assertThat(mask(List.of(student("Коваленко", "Олег", "Петрович"), student("Мельник", "Яна", null)), text))
                    .isEqualTo(text);
        }
    }

    @Nested
    class Contacts {

        @Test
        void emailsPhonesRecordBooksAndLongNumbers() {
            RosterEntry withBook = new RosterEntry(UUID.randomUUID(), "Тестенко", "Марія", null, "КІ-0101",
                    "maria.t@demo.rozklad.local");
            String masked = mask(List.of(withBook), "Пишіть на maria.t@demo.rozklad.local або any@example.com, "
                    + "тел. +380 67 123 45 67, 067-123-45-67, (067)1234567, залікова кі-0101, квиток 12345678, рік 2026");
            assertThat(masked).isEqualTo("Пишіть на [EMAIL] або [EMAIL], тел. [PHONE], [PHONE], [PHONE], "
                    + "залікова [RECORD_BOOK], квиток [NUMBER], рік 2026");
        }
    }

    @Nested
    class Json {

        @Test
        void valuesAndKeysAreMaskedNumbersSanitised() {
            RosterMasker masker = new RosterMasker(List.of(student("Коваленко", "Олег", null)), Diminutives.builtIn());
            PseudonymMap pseudonyms = new PseudonymMap();
            JsonNode input = JSON.readTree("""
                    {"Коваленко":{"note":"Коваленкові 2","hours":4,"average":4.1234567,"book":12345678,
                     "rows":["Коваленко О.", true, null]}}
                    """);
            JsonNode masked = masker.mask(input, pseudonyms);
            assertThat(JSON.writeValueAsString(masked)).isEqualTo(
                    "{\"[S1]\":{\"note\":\"[S1] 2\",\"hours\":4,\"average\":4.123,\"book\":\"[NUMBER]\","
                            + "\"rows\":[\"[S1]\",true,null]}}");
            assertThat(input.toString()).contains("Коваленкові");
            assertThat(masker.leaks(JSON.writeValueAsString(masked))).isEmpty();
        }

        @Test
        void keysThatMaskToTheSameTokenStayApart() {
            RosterMasker masker = new RosterMasker(List.of(), Diminutives.builtIn());
            JsonNode masked = masker.mask(JSON.readTree("{\"a@x.ua\":1,\"b@x.ua\":2}"), new PseudonymMap());
            assertThat(masked.toString()).isEqualTo("{\"[EMAIL]\":1,\"[EMAIL]#2\":2}");
        }
    }

    @Nested
    class Leaks {

        @Test
        void rawTextIsReportedByKindOnly() {
            RosterEntry withBook = new RosterEntry(UUID.randomUUID(), "Тестенко", "Марія", null, "КІ-0101", null);
            RosterMasker masker = new RosterMasker(List.of(withBook), Diminutives.builtIn());
            assertThat(masker.leaks("Тестенко, a@b.ua, 0671234567, 1234567, КІ-0101, Петренко Іван Сергійович"))
                    .containsExactly("DIGITS", "EMAIL", "PERSON", "PHONE", "RECORD_BOOK", "ROSTER_NAME");
            assertThat(masker.leaks(masker.mask("Тестенко, a@b.ua, 0671234567, КІ-0101", new PseudonymMap())))
                    .isEmpty();
        }

        @Test
        void denyListHasEveryFormAndTheRecordBook() {
            RosterEntry withBook = new RosterEntry(UUID.randomUUID(), "Тестенко", "Олександр", null, "КІ-0101", null);
            assertThat(new RosterMasker(List.of(withBook), Diminutives.builtIn()).denyList())
                    .contains("тестенко", "тестенкові", "олександр", "олександрові", "сашко", "сашкові", "кі-0101",
                            "testenko");
        }
    }

    /** Generated roster: invented stems with real surname suffixes, declined by hand-written rules of the test. */
    @Test
    void generatedRosterLeavesNoStemBehind() {
        Random random = new Random(20261120);
        String[] stems = {"Дзвін", "Ясногор", "Квітобр", "Мідьк", "Тихогай", "Зорян", "Ліщин", "Острож", "Буйвід",
                "Вербич", "Гайдам", "Жовтоб", "Калинц", "Перелес", "Сонцед", "Ярмолич"};
        String[][] suffixes = {
                {"енко", "енка", "енкові", "енком"},
                {"ук", "ука", "укові", "уком"},
                {"ський", "ського", "ському", "ським"},
                {"ська", "ської", "ській", "ською"},
                {"ич", "ича", "ичеві", "ичем"},
                {"ак", "ака", "акові", "аком"}};
        String[] firstNames = {"Олег", "Ірина", "Тарас", "Марія", "Андрій", "Дарина", "Назар", "Соломія"};
        List<RosterEntry> roster = new ArrayList<>();
        List<String> sentences = new ArrayList<>();
        for (String stem : stems) {
            String[] forms = suffixes[random.nextInt(suffixes.length)];
            String first = firstNames[random.nextInt(firstNames.length)];
            roster.add(student(stem + forms[0], first, null));
            for (String form : forms) {
                sentences.add("Студент " + stem + form + " має 2 пропуски.");
            }
        }
        RosterMasker masker = new RosterMasker(roster, Diminutives.builtIn());
        String masked = masker.mask(String.join(" ", sentences), new PseudonymMap());
        for (String stem : stems) {
            assertThat(masked.toLowerCase(Locale.ROOT)).doesNotContain(stem.toLowerCase(Locale.ROOT));
        }
        assertThat(masker.leaks(masked)).isEmpty();
    }
}
