package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.catalog.CatalogText;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;

/**
 * Shapes of group-list cells shared by the layout rules and the masker: what looks like a name, an e-mail, a phone,
 * a date, a record book; the header titles of each column role; and the vocabulary of words that are safe to send
 * to the AI verbatim (header and title words, funding words — never names).
 */
final class RosterText {

    static final Pattern EMAIL = Pattern.compile("[^\\s@]+@[^\\s@]+\\.[^\\s@]+");
    private static final Pattern PHONE = Pattern.compile("\\+?\\d{9,13}");
    private static final Pattern PHONE_CHARS = Pattern.compile("[+\\d\\s()\\-.]+");
    private static final Pattern DATE = Pattern.compile(
            "\\d{1,2}[./\\-]\\d{1,2}[./\\-](?:\\d{4}|\\d{2})(?:\\s*р\\.?)?|\\d{4}-\\d{2}-\\d{2}");
    private static final Pattern ROW_NUMBER = Pattern.compile("\\d{1,4}\\.?");
    private static final Pattern RECORD_BOOK = Pattern.compile("[\\p{L}\\d№/.\\- ]{4,24}");
    private static final Pattern DIGIT = Pattern.compile("\\d");
    private static final String LETTERS = "\\p{L}'’ʼ`";
    private static final Pattern NAME_WORD = Pattern.compile(
            "\\p{Lu}[" + LETTERS + "]*(?:-\\p{L}[" + LETTERS + "]*)*");
    private static final Pattern INITIALS = Pattern.compile("(?:\\p{Lu}\\.\\s?){1,2}");
    private static final Pattern PATRONYMIC = Pattern.compile(
            ".*(?:ович|евич|йович|ьович|івна|ївна|ічна|овна|евна)", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern TOKEN_SPLIT = Pattern.compile("[^\\p{L}\\p{N}№#'’ʼ`]+");
    private static final Pattern PUNCTUATION = Pattern.compile("[.,:;()«»\"“”„!?*]+");
    private static final Pattern SPACES = Pattern.compile("\\s+");
    private static final Locale UKRAINIAN = Locale.forLanguageTag("uk");

    /** Normalized words that may leave core verbatim: titles, headers, funding, statuses. Never a name. */
    static final Set<String> VOCABULARY = Set.of(
            "№", "#", "n", "nn", "з", "п", "і", "й", "та", "до", "від", "на", "за", "у", "в", "б", "к",
            "номер", "номери", "список", "списки", "студентів", "студенти", "студент", "студента", "студентки",
            "здобувач", "здобувачі", "здобувачів", "здобувача", "освіти", "група", "групи", "групі", "гр",
            "академгрупа", "шифр", "курс", "курсу", "спеціальність", "спеціальності", "спец", "відділення",
            "навчальний", "навчального", "рік", "року", "семестр", "форма", "форми", "навчання", "денна", "заочна",
            "дистанційна", "вечірня", "бюджет", "бюджетна", "бюджетний", "контракт", "контрактна", "контрактний",
            "держзамовлення", "державне", "державна", "регіональне", "регіональна", "замовлення", "рз", "дз",
            "фінансування", "джерело", "основа", "примітка", "примітки", "коментар", "коментарі", "статус",
            "підгрупа", "підгрупи", "підгр", "пг", "прізвище", "прізвища", "імя", "по", "батькові", "побатькові",
            "піб", "ініціали", "залікової", "залікова", "залікові", "книжки", "книжка", "зк", "телефон", "тел",
            "моб", "мобільний", "номера", "email", "e", "mail", "пошта", "пошти", "електронна", "електронної",
            "адреса", "дата", "народження", "нар", "стать", "чол", "жін", "так", "ні", "разом", "всього",
            "усього", "підпис", "куратор", "куратора", "завідувач", "заступник", "директор", "директора",
            "староста", "секретар", "академвідпустка", "відрахований", "відрахована", "переведений", "переведена",
            "поновлений", "поновлена", "зарахований", "зарахована", "інше", "аркуш", "лист", "sheet", "name",
            "surname", "first", "last", "middle", "full", "student", "group", "id", "phone", "note", "subgroup",
            "funding", "birth", "date", "record", "book", "no", "csv", "нотатки", "оцінка", "оцінки",
            "паспорт", "ідентифікаційний", "код", "рнокпп", "громадянство", "гуртожиток", "батьки", "контакт",
            "контакти", "місце", "проживання", "вступ", "наказ", "наказу", "зарахування", "відрахування", "пільги",
            "пільга", "середній", "бал", "рейтинг", "атестат", "документ", "освіта", "базова", "повна", "загальна",
            "середня", "мова", "іноземна", "профіль", "кваліфікація", "освітня", "програма", "особова", "справа",
            "дані", "про", "відомості", "інформація", "вступу", "навч", "р", "залік", "заліковка", "заліковки",
            "інфо", "info", "фін", "ел", "пп", "зп");

    private RosterText() {
    }

    /** Lower case, apostrophes dropped, Latin look-alikes in Cyrillic words replaced. */
    static String normalize(String text) {
        return CatalogText.normalize(text);
    }

    static boolean isEmail(String cell) {
        return EMAIL.matcher(cell).find();
    }

    static boolean isPhone(String cell) {
        if (!PHONE_CHARS.matcher(cell).matches()) {
            return false;
        }
        String digits = cell.replaceAll("[^+\\d]", "");
        return PHONE.matcher(digits).matches() && (digits.startsWith("+") || digits.startsWith("0")
                || digits.startsWith("38"));
    }

    static boolean isDate(String cell) {
        return DATE.matcher(cell).matches();
    }

    /** «1», «12.», a running number or a subgroup. */
    static boolean isSmallNumber(String cell) {
        return ROW_NUMBER.matcher(cell).matches();
    }

    static Integer smallNumber(String cell) {
        return isSmallNumber(cell) ? Integer.valueOf(cell.replace(".", "")) : null;
    }

    /** Four or more digits in a short code without spaces in the middle of words: «ЗК-990001», «12345678». */
    static boolean isRecordBook(String cell) {
        if (!RECORD_BOOK.matcher(cell).matches() || isDate(cell) || isPhone(cell)) {
            return false;
        }
        long digits = DIGIT.matcher(cell).results().count();
        return digits >= 4 && SPACES.split(cell).length <= 3;
    }

    static boolean hasDigit(String cell) {
        return DIGIT.matcher(cell).find();
    }

    /** A cell of initials only: «І.О.», «К.». */
    static boolean isInitials(String cell) {
        return INITIALS.matcher(cell.strip()).matches();
    }

    static boolean isPatronymic(String word) {
        return PATRONYMIC.matcher(word).matches();
    }

    /**
     * How many words of a person's name the cell holds: 0 when it does not look like a name, otherwise 1–4. A name
     * is 1–4 capitalised (or upper-case) words, apostrophes and hyphens allowed, initials allowed after the first
     * word; no digit, no vocabulary word, at least one word of two letters or more.
     */
    static int nameWords(String cell) {
        if (cell.isEmpty() || hasDigit(cell) || cell.contains("@")) {
            return 0;
        }
        List<String> words = words(cell);
        if (words.isEmpty() || words.size() > 4) {
            return 0;
        }
        boolean fullWord = false;
        for (String word : words) {
            if (vocabulary(word)) {
                return 0;
            }
            if (NAME_WORD.matcher(word).matches() && letters(word) >= 2) {
                fullWord = true;
            } else if (!INITIALS.matcher(word).matches()) {
                return 0;
            }
        }
        return fullWord ? words.size() : 0;
    }

    /** The word, or a part of it between hyphens, is a vocabulary word («Прізвище», «E-mail»). */
    private static boolean vocabulary(String word) {
        if (VOCABULARY.contains(normalize(word))) {
            return true;
        }
        for (String part : word.split("-")) {
            if (!part.isEmpty() && VOCABULARY.contains(normalize(part))) {
                return true;
            }
        }
        return false;
    }

    /** Words of a name cell: split on spaces, «І.О.» kept as one word, stray commas dropped. */
    static List<String> words(String cell) {
        List<String> words = new ArrayList<>();
        for (String raw : SPACES.split(cell.strip())) {
            String word = raw.replaceAll("^[,;]+|[,;]+$", "");
            if (!word.isEmpty()) {
                words.add(word);
            }
        }
        return words;
    }

    /** {@code true} when every word of the cell is a vocabulary word, a short number or a known group code. */
    static boolean safeWords(String cell, GroupCodes codes) {
        boolean any = false;
        for (String token : TOKEN_SPLIT.split(cell)) {
            if (token.isEmpty()) {
                continue;
            }
            any = true;
            String normalized = normalize(token);
            if (!VOCABULARY.contains(normalized) && !(token.length() <= 3 && token.chars().allMatch(Character::isDigit))
                    && !codes.isCode(token)) {
                return false;
            }
        }
        return any;
    }

    /** Normalized words of a cell (for comparisons with the roster). */
    static List<String> tokens(String cell) {
        List<String> tokens = new ArrayList<>();
        for (String token : TOKEN_SPLIT.split(cell)) {
            String normalized = normalize(token).replaceAll("^'+|'+$", "");
            if (normalized.length() >= 2) {
                tokens.add(normalized);
            }
        }
        return tokens;
    }

    /** «ПЕТРЕНКО» → «Петренко», «Д'ЯЧЕНКО-ШЕВЧУК» → «Д'яченко-Шевчук»; other words unchanged. */
    static String fixCase(String word) {
        if (letters(word) < 2 || !word.equals(word.toUpperCase(UKRAINIAN))) {
            return word;
        }
        StringBuilder out = new StringBuilder(word.length());
        boolean start = true;
        for (char c : word.toCharArray()) {
            out.append(start ? c : Character.toLowerCase(c));
            start = c == '-';
        }
        return out.toString();
    }

    private static int letters(String word) {
        return (int) word.chars().filter(Character::isLetter).count();
    }

    // --- header titles --------------------------------------------------------------------------------------

    /** A recognised header title: the role and, for a full-name column, the order of the name parts. */
    record HeaderHint(ColumnRole role, NameOrder order) {
    }

    /** The role a header title names, or {@code null}. */
    static HeaderHint header(String title) {
        String key = SPACES.matcher(PUNCTUATION.matcher(normalize(title)).replaceAll(" ")).replaceAll(" ").strip();
        if (key.isEmpty()) {
            return null;
        }
        String compact = key.replace(" ", "");
        if (key.contains("залік") || key.contains("книжк") || compact.equals("№зк") || key.contains("record")) {
            return hint(ColumnRole.RECORD_BOOK);
        }
        if (Set.of("№", "#", "n", "nn", "з/п", "п/п", "№з/п", "№п/п", "№п", "номер").contains(compact)) {
            return hint(ColumnRole.ROW_NUMBER);
        }
        if (key.contains("mail") || key.contains("пошт")) {
            return hint(ColumnRole.EMAIL);
        }
        if (key.startsWith("тел") || key.startsWith("моб") || key.contains("phone")) {
            return hint(ColumnRole.PHONE);
        }
        if (key.contains("підгруп") || compact.equals("п/г") || compact.equals("пг") || key.contains("subgroup")
                || compact.equals("підгр")) {
            return hint(ColumnRole.SUBGROUP);
        }
        if (key.contains("народж") || key.contains("birth")) {
            return hint(ColumnRole.BIRTH_DATE);
        }
        if (key.contains("фінанс") || key.contains("бюджет") || key.contains("контракт") || key.contains("держзамовл")
                || key.contains("основа навчання") || key.equals("форма навчання") || key.contains("funding")) {
            return hint(ColumnRole.FUNDING);
        }
        if (Set.of("група", "гр", "шифр групи", "академгрупа", "group", "група студента").contains(key)) {
            return hint(ColumnRole.GROUP);
        }
        if (key.startsWith("приміт") || key.startsWith("коментар") || key.equals("статус") || key.equals("note")) {
            return hint(ColumnRole.NOTE);
        }
        return nameHeader(key);
    }

    private static HeaderHint nameHeader(String key) {
        boolean surname = key.contains("прізвищ") || key.contains("surname") || key.contains("last name");
        boolean firstName = key.contains("імя") || key.contains("first name");
        boolean patronymic = key.contains("батькові") || key.contains("middle name") || key.contains("patronymic");
        if (key.contains("піб") || key.replace(" ", "").equals("піб") || key.contains("full name") || key.startsWith("студент")
                || key.startsWith("здобувач") || key.equals("name") || key.equals("student")) {
            return new HeaderHint(ColumnRole.FULL_NAME, NameOrder.LAST_FIRST_MIDDLE);
        }
        if (surname && (firstName || patronymic || key.contains("ініціал"))) {
            int surnameAt = Math.max(key.indexOf("прізвищ"), key.indexOf("surname"));
            int firstAt = Math.max(key.indexOf("імя"), key.indexOf("first name"));
            if (firstAt >= 0 && firstAt < surnameAt) {
                return new HeaderHint(ColumnRole.FULL_NAME,
                        patronymic ? NameOrder.FIRST_MIDDLE_LAST : NameOrder.FIRST_LAST);
            }
            return new HeaderHint(ColumnRole.FULL_NAME, NameOrder.LAST_FIRST_MIDDLE);
        }
        if (surname) {
            return hint(ColumnRole.LAST_NAME);
        }
        if (patronymic) {
            return hint(ColumnRole.MIDDLE_NAME);
        }
        if (firstName) {
            return hint(ColumnRole.FIRST_NAME);
        }
        return null;
    }

    private static HeaderHint hint(ColumnRole role) {
        return new HeaderHint(role, null);
    }
}
