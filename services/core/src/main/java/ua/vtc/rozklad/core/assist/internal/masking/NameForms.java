package ua.vtc.rozklad.core.assist.internal.masking;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Case forms of one Ukrainian name word (surname, first name, patronymic or a short form), in {@link NameText} normal
 * form. Gender is not known, so masculine and feminine forms of a surname are both produced: an extra form only masks
 * more. Two results:
 * <ul>
 *   <li>{@link #forms}: exact forms («коваленко», «коваленка», «коваленкові», …); they also go to the importer's
 *       hashed deny-list;</li>
 *   <li>{@link #stems}: stems of at least {@value #MIN_STEM} letters for the fallback rule «stem + a short case
 *       ending» ({@link #ENDINGS}), which catches forms the rules here do not list (plural, rare endings).</li>
 * </ul>
 */
public final class NameForms {

    /** Shortest stem the fallback rule uses: shorter ones would hit ordinary words. */
    static final int MIN_STEM = 4;

    /** Case endings (up to three letters) the fallback rule accepts after a stem, the empty one included. */
    static final Set<String> ENDINGS = Set.of("", "а", "я", "у", "ю", "і", "ї", "е", "є", "о", "и", "й", "ь",
            "ом", "ем", "єм", "ою", "ею", "єю", "ові", "еві", "єві", "ого", "ому", "ього", "им", "ім", "ій", "ої",
            "ий", "ах", "ях", "ам", "ям", "ів", "ами", "ями", "ик", "ко");

    private static final String VOWELS = "аеєиіїоуюя";

    private final Set<String> forms;
    private final Set<String> stems;

    private NameForms(Set<String> forms, Set<String> stems) {
        this.forms = Set.copyOf(forms);
        this.stems = Set.copyOf(stems);
    }

    public Set<String> forms() {
        return forms;
    }

    public Set<String> stems() {
        return stems;
    }

    /** Forms of a word already in {@link NameText} normal form (letters and apostrophes, no hyphen). */
    public static NameForms of(String word) {
        Set<String> forms = new LinkedHashSet<>();
        Set<String> stems = new LinkedHashSet<>();
        String n = word;
        forms.add(n);
        if (n.length() < 2) {
            return new NameForms(forms, stems);
        }
        if (n.endsWith("ий")) {
            // прикметникові: Гладкий, Ковальський → Ковальського, Ковальська, Ковальської
            adjectival(cut(n, 2), forms, stems);
        } else if (n.endsWith("ська") || n.endsWith("цька") || n.endsWith("зька")) {
            adjectival(cut(n, 1), forms, stems);
        } else if (endsWithAny(n, "ова", "ева", "єва", "іна", "ина", "їна")) {
            // Петрова, Ільїна: жіночі форми і чоловіча основа Петров
            String masculine = cut(n, 1);
            add(forms, masculine, "", "а", "у", "ові", "им", "і");
            add(forms, masculine, "ої", "ій", "ою");
            stems.add(masculine);
        } else if (endsWithAny(n, "ов", "ев", "єв", "ін", "ин", "їн")) {
            add(forms, n, "", "а", "у", "ові", "им", "і", "ої", "ій", "ою");
            stems.add(n);
        } else if (n.endsWith("ець") && n.length() > 4) {
            // Кравець → Кравця, Кравцем: випадний голосний
            String stem = cut(n, 3) + "ц";
            add(forms, stem, "я", "ю", "ем", "еві", "і", "е");
            stems.add(stem);
            soft(cut(n, 1), forms, stems);
        } else if (n.endsWith("о")) {
            // Коваленко, Петро, Дмитро, Павло
            String stem = cut(n, 1);
            add(forms, stem, "о", "а", "у", "ові", "ом", "і", "е");
            stems.add(stem);
        } else if (n.endsWith("а")) {
            feminineA(cut(n, 1), forms, stems);
        } else if (n.endsWith("я")) {
            // Марія, Юлія, Оля, Ілля
            String stem = cut(n, 1);
            add(forms, stem, "я", "ї", "і", "ю", "єю", "ею", "є", "е");
            stems.add(stem);
        } else if (n.endsWith("ь")) {
            soft(cut(n, 1), forms, stems);
        } else if (n.endsWith("й")) {
            // Андрій, Сергій, Олексій → Андрія, Андрієві, Андрієм
            String stem = cut(n, 1);
            add(forms, stem, "й", "я", "ю", "єм", "єві", "ї", "є");
            stems.add(stem);
        } else if (VOWELS.indexOf(n.charAt(n.length() - 1)) < 0 && n.charAt(n.length() - 1) != '\'') {
            // приголосний: Мельник, Шевчук, Бондар, Іван, Олег, Петрович
            consonant(n, forms, stems);
            for (String alternated : alternations(n)) {
                consonant(alternated, forms, stems);
            }
        }
        // інші закінчення (-е, -і, -у, -ю, -и) не відмінюються: лише сама форма
        stems.removeIf(stem -> stem.length() < MIN_STEM);
        return new NameForms(forms, stems);
    }

    private static void adjectival(String stem, Set<String> forms, Set<String> stems) {
        add(forms, stem, "ий", "ого", "ому", "им", "ім", "а", "ої", "ій", "у", "ою", "і");
        stems.add(stem);
    }

    private static void feminineA(String stem, Set<String> forms, Set<String> stems) {
        // Олена, Ірина, Сирота, Петрівна → Олени, Олені, Олену, Оленою, Олено
        add(forms, stem, "а", "и", "і", "у", "ою", "о");
        char last = stem.isEmpty() ? ' ' : stem.charAt(stem.length() - 1);
        if ("жчшщ".indexOf(last) >= 0) {
            add(forms, stem, "ею", "е");
        }
        // чергування в давальному: Ольга → Ользі, Марічка → Марічці, Солоха → Солосі
        String alternated = switch (last) {
            case 'г' -> cut(stem, 1) + "з";
            case 'к' -> cut(stem, 1) + "ц";
            case 'х' -> cut(stem, 1) + "с";
            default -> null;
        };
        if (alternated != null) {
            forms.add(alternated + "і");
        }
        stems.add(stem);
    }

    private static void soft(String stem, Set<String> forms, Set<String> stems) {
        // Коваль → Коваля, Ковалю, Ковалем, Ковалеві
        add(forms, stem, "ь", "я", "ю", "ем", "еві", "і", "е");
        stems.add(stem);
        for (String alternated : alternations(stem)) {
            // Лебідь → Лебедя
            add(forms, alternated, "я", "ю", "ем", "еві", "і", "е");
            stems.add(alternated);
        }
    }

    private static void consonant(String stem, Set<String> forms, Set<String> stems) {
        add(forms, stem, "", "а", "я", "у", "ю", "ові", "еві", "ом", "ем", "е", "і");
        stems.add(stem);
    }

    /** «і» of the last syllable before one final consonant alternates with «о» and «е»: Сокіл → Сокола. */
    private static List<String> alternations(String stem) {
        int length = stem.length();
        if (length < 3 || stem.charAt(length - 2) != 'і' || VOWELS.indexOf(stem.charAt(length - 1)) >= 0) {
            return List.of();
        }
        String head = stem.substring(0, length - 2);
        char tail = stem.charAt(length - 1);
        return List.of(head + "о" + tail, head + "е" + tail);
    }

    private static boolean endsWithAny(String word, String... endings) {
        for (String ending : endings) {
            if (word.endsWith(ending) && word.length() > ending.length() + 1) {
                return true;
            }
        }
        return false;
    }

    private static void add(Set<String> forms, String stem, String... endings) {
        for (String ending : endings) {
            forms.add(stem + ending);
        }
    }

    private static String cut(String word, int letters) {
        return word.substring(0, word.length() - letters);
    }
}
