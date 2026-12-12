package ua.vtc.rozklad.core.journal.internal.sheets;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.contingent.StudentRef;

/**
 * Matches the student rows of a Sheets journal to the gradebook's roster locally (no AI ever sees a name):
 * <ol>
 *     <li>{@link Level#EXACT}: «Прізвище Ім'я По батькові» or «Прізвище Ім'я» as stored;</li>
 *     <li>{@link Level#NORMALISED}: the same after case, apostrophes, dashes, Latin look-alike letters and extra
 *     spaces are evened out, also «Ім'я Прізвище» and initials («Прізвище І.П.»), when exactly one student fits;</li>
 *     <li>{@link Level#FUZZY}: a typo away (edit distance), one clear best student: applied only after the teacher
 *     confirms it;</li>
 *     <li>{@link Level#NONE}: no match, with up to three likely candidates.</li>
 * </ol>
 * Two rows that match the same student (a duplicated row, a student written twice in two subgroup blocks) are
 * merged: the first row keeps the student and the later ones point to it ({@link Match#mergedInto}).
 */
final class StudentMatcher {

    static final double FUZZY_MIN = 0.75;
    static final double FUZZY_MARGIN = 0.05;
    static final double CANDIDATE_MIN = 0.5;
    static final int MAX_CANDIDATES = 3;

    enum Level {
        EXACT, NORMALISED, FUZZY, NONE
    }

    /**
     * @param studentId   the matched student ({@code null} for NONE)
     * @param candidates  likely students for NONE and FUZZY, best first
     * @param similarity  0..1 of the best candidate
     * @param mergedInto  the earlier row that holds the same student ({@code null}: none)
     */
    record Match(int row, String name, Level level, UUID studentId, List<UUID> candidates, double similarity,
                 Integer mergedInto) {

        Match {
            candidates = List.copyOf(candidates);
        }

        Match merged(int into) {
            return new Match(row, name, level, studentId, candidates, similarity, into);
        }

        Match demoted() {
            return new Match(row, name, Level.NONE, null, studentId == null ? candidates : List.of(studentId),
                    similarity, null);
        }
    }

    private static final Map<Character, Character> LATIN = Map.ofEntries(
            Map.entry('a', 'а'), Map.entry('b', 'в'), Map.entry('c', 'с'), Map.entry('e', 'е'), Map.entry('h', 'н'),
            Map.entry('i', 'і'), Map.entry('k', 'к'), Map.entry('m', 'м'), Map.entry('o', 'о'), Map.entry('p', 'р'),
            Map.entry('t', 'т'), Map.entry('x', 'х'), Map.entry('y', 'у'));

    private StudentMatcher() {
    }

    static List<Match> match(List<SheetLayout.StudentRow> rows, List<StudentRef> roster) {
        List<Match> matches = new ArrayList<>(rows.size());
        for (SheetLayout.StudentRow row : rows) {
            matches.add(matchOne(row, roster));
        }
        return merge(matches);
    }

    static Match matchOne(SheetLayout.StudentRow row, List<StudentRef> roster) {
        String raw = row.name().strip().replaceAll("\\s+", " ");
        List<StudentRef> exact = roster.stream().filter(student -> raw.equals(full(student))).toList();
        if (exact.isEmpty()) {
            exact = roster.stream()
                    .filter(student -> raw.equals(student.lastName() + " " + student.firstName())).toList();
        }
        if (exact.size() == 1) {
            return new Match(row.row(), row.name(), Level.EXACT, exact.getFirst().id(), List.of(), 1.0, null);
        }
        List<String> tokens = tokens(raw);
        List<StudentRef> fits = roster.stream().filter(student -> fits(tokens, student)).toList();
        if (fits.size() == 1) {
            return new Match(row.row(), row.name(), Level.NORMALISED, fits.getFirst().id(), List.of(), 1.0, null);
        }
        List<Scored> scored = roster.stream().map(student -> new Scored(student.id(), similarity(tokens, student)))
                .sorted(Comparator.comparingDouble(Scored::score).reversed()).toList();
        List<UUID> candidates = (fits.size() > 1 ? fits.stream().map(StudentRef::id).toList()
                : scored.stream().filter(s -> s.score() >= CANDIDATE_MIN).map(Scored::id).toList())
                .stream().limit(MAX_CANDIDATES).toList();
        if (fits.isEmpty() && !scored.isEmpty()) {
            Scored best = scored.getFirst();
            double second = scored.size() > 1 ? scored.get(1).score() : 0;
            if (best.score() >= FUZZY_MIN && best.score() - second >= FUZZY_MARGIN) {
                return new Match(row.row(), row.name(), Level.FUZZY, best.id(), candidates, best.score(), null);
            }
        }
        double top = scored.isEmpty() ? 0 : scored.getFirst().score();
        return new Match(row.row(), row.name(), Level.NONE, null, candidates, top, null);
    }

    /** Later rows of an already matched student point to the first; a fuzzy row on a taken student is demoted. */
    private static List<Match> merge(List<Match> matches) {
        Map<UUID, Match> firstSure = new HashMap<>();
        for (Match match : matches) {
            if (match.studentId() != null && match.level() != Level.FUZZY) {
                firstSure.putIfAbsent(match.studentId(), match);
            }
        }
        Map<UUID, Integer> firstRow = new HashMap<>();
        List<Match> result = new ArrayList<>(matches.size());
        for (Match match : matches) {
            if (match.studentId() == null) {
                result.add(match);
                continue;
            }
            Match sure = firstSure.get(match.studentId());
            if (match.level() == Level.FUZZY && sure != null) {
                result.add(match.demoted());
                continue;
            }
            Integer earlier = firstRow.putIfAbsent(match.studentId(), match.row());
            result.add(earlier == null ? match : match.merged(earlier));
        }
        return result;
    }

    static String full(StudentRef student) {
        return student.middleName() == null || student.middleName().isBlank()
                ? student.lastName() + " " + student.firstName()
                : student.lastName() + " " + student.firstName() + " " + student.middleName();
    }

    /** Lower case, one apostrophe, one dash, Cyrillic for Latin look-alikes, dots as spaces, single spaces. */
    static String normalise(String text) {
        if (text == null) {
            return "";
        }
        StringBuilder out = new StringBuilder(text.length());
        for (char c : text.toLowerCase(Locale.ROOT).toCharArray()) {
            char mapped = LATIN.getOrDefault(c, c);
            if (mapped == '’' || mapped == 'ʼ' || mapped == '`' || mapped == '′' || mapped == '‘') {
                mapped = '\'';
            } else if (mapped == '–' || mapped == '—' || mapped == '‐') {
                mapped = '-';
            } else if (mapped == '.' || mapped == ',') {
                mapped = ' ';
            } else if (mapped == 'ё') {
                mapped = 'е';
            }
            out.append(mapped);
        }
        return out.toString().replaceAll("\\s*-\\s*", "-").replaceAll("\\s+", " ").strip();
    }

    static List<String> tokens(String text) {
        String normalised = normalise(text);
        return normalised.isEmpty() ? List.of() : List.of(normalised.split(" "));
    }

    /** The tokens name the student: surname and first name in either order, the rest full or initials. */
    static boolean fits(List<String> tokens, StudentRef student) {
        if (tokens.size() < 2) {
            return false;
        }
        String last = normalise(student.lastName());
        String first = normalise(student.firstName());
        String middle = normalise(student.middleName());
        if (tokens.getFirst().equals(last)) {
            return namePart(tokens.get(1), first) && (tokens.size() < 3 || namePart(tokens.get(2), middle))
                    && tokens.size() <= 3;
        }
        if (tokens.size() == 2 && tokens.get(1).equals(last)) {
            return tokens.getFirst().equals(first);
        }
        if (tokens.size() == 3 && tokens.get(2).equals(last)) {
            return tokens.getFirst().equals(first) && namePart(tokens.get(1), middle);
        }
        return false;
    }

    /** The full part or its initial. */
    private static boolean namePart(String token, String part) {
        if (part.isEmpty()) {
            return false;
        }
        return token.equals(part) || token.length() == 1 && part.charAt(0) == token.charAt(0);
    }

    /** 0..1: how close the row's surname and first name are to the student's (either order). */
    static double similarity(List<String> tokens, StudentRef student) {
        if (tokens.isEmpty()) {
            return 0;
        }
        String last = normalise(student.lastName());
        String first = normalise(student.firstName());
        String target = last + " " + first;
        String direct = tokens.size() >= 2 ? tokens.get(0) + " " + tokens.get(1) : tokens.getFirst();
        double best = ratio(direct, target);
        if (tokens.size() >= 2) {
            best = Math.max(best, ratio(tokens.get(1) + " " + tokens.get(0), target));
            if (tokens.get(1).length() == 1 && !first.isEmpty() && tokens.get(1).charAt(0) == first.charAt(0)) {
                best = Math.max(best, ratio(tokens.getFirst(), last) * 0.95);
            }
        }
        return best;
    }

    static double ratio(String a, String b) {
        int longest = Math.max(a.length(), b.length());
        return longest == 0 ? 1 : 1.0 - (double) levenshtein(a, b) / longest;
    }

    static int levenshtein(String a, String b) {
        int[] previous = new int[b.length() + 1];
        int[] current = new int[b.length() + 1];
        for (int j = 0; j <= b.length(); j++) {
            previous[j] = j;
        }
        for (int i = 1; i <= a.length(); i++) {
            current[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                int substitute = previous[j - 1] + (a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1);
                current[j] = Math.min(substitute, Math.min(previous[j] + 1, current[j - 1] + 1));
            }
            int[] swap = previous;
            previous = current;
            current = swap;
        }
        return previous[b.length()];
    }

    private record Scored(UUID id, double score) {
    }
}
