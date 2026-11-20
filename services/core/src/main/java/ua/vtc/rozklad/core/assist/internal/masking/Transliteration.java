package ua.vtc.rozklad.core.assist.internal.masking;

/**
 * Official Ukrainian → Latin transliteration (Cabinet of Ministers resolution No. 55 of 2010), lower case: how a
 * name appears in e-mails and documents in Latin («коваленко» → «kovalenko», «юлія» → «yuliia»).
 */
final class Transliteration {

    private static final String LETTERS = "абвгґдеєжзиіїйклмнопрстуфхцчшщьюя'";
    private static final String[] INSIDE = {"a", "b", "v", "h", "g", "d", "e", "ie", "zh", "z", "y", "i", "i", "i",
            "k", "l", "m", "n", "o", "p", "r", "s", "t", "u", "f", "kh", "ts", "ch", "sh", "shch", "", "iu", "ia", ""};

    private Transliteration() {
    }

    /** Transliteration of a word in {@link NameText} normal form; characters outside the alphabet are kept. */
    static String of(String word) {
        StringBuilder out = new StringBuilder(word.length() + 4);
        for (int i = 0; i < word.length(); i++) {
            char c = word.charAt(i);
            if (i == 0) {
                String initial = switch (c) {
                    case 'є' -> "ye";
                    case 'ї' -> "yi";
                    case 'й' -> "y";
                    case 'ю' -> "yu";
                    case 'я' -> "ya";
                    default -> null;
                };
                if (initial != null) {
                    out.append(initial);
                    continue;
                }
            }
            if (c == 'г' && i > 0 && word.charAt(i - 1) == 'з') {
                out.append("gh");
                continue;
            }
            int at = LETTERS.indexOf(c);
            out.append(at >= 0 ? INSIDE[at] : String.valueOf(c));
        }
        return out.toString();
    }
}
