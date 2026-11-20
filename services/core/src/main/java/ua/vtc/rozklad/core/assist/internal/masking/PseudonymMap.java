package ua.vtc.rozklad.core.assist.internal.masking;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.assist.RosterEntry;

/**
 * Pseudonyms of one AI request ({@code [S1]}, {@code [S2]}, … in the order students first appear). Lives in memory
 * for the request only; a stored suggestion keeps just token → student id. Not thread-safe (one request, one thread).
 */
public final class PseudonymMap {

    /** A pseudonym in any text: {@code [S<number>]}. */
    public static final Pattern TOKEN = Pattern.compile("\\[S(\\d{1,4})]");

    private final Map<UUID, String> tokens = new LinkedHashMap<>();
    private final Map<String, RosterEntry> students = new LinkedHashMap<>();

    /** The pseudonym of the student, assigned on first use. */
    public String tokenFor(RosterEntry student) {
        String existing = tokens.get(student.studentId());
        if (existing != null) {
            return existing;
        }
        String token = "[S" + (tokens.size() + 1) + "]";
        tokens.put(student.studentId(), token);
        students.put(token, student);
        return token;
    }

    public Optional<RosterEntry> studentFor(String token) {
        return Optional.ofNullable(students.get(token));
    }

    /** Token → student id, in assignment order: what a stored suggestion keeps (ids only, no names). */
    public Map<String, UUID> ids() {
        Map<String, UUID> ids = new LinkedHashMap<>();
        students.forEach((token, student) -> ids.put(token, student.studentId()));
        return Collections.unmodifiableMap(ids);
    }

    /** Every pseudonym handed out, in assignment order. */
    public Set<String> tokens() {
        return Collections.unmodifiableSet(students.keySet());
    }

    public boolean isEmpty() {
        return students.isEmpty();
    }

    /** Puts names back: each known {@code [S<n>]} becomes {@code render(student)}; unknown tokens stay. */
    public String unmask(String text, Function<RosterEntry, String> render) {
        if (text == null || text.indexOf("[S") < 0) {
            return text;
        }
        Matcher matcher = TOKEN.matcher(text);
        StringBuilder out = new StringBuilder(text.length());
        while (matcher.find()) {
            RosterEntry student = students.get(matcher.group());
            matcher.appendReplacement(out, Matcher.quoteReplacement(
                    student == null ? matcher.group() : render.apply(student)));
        }
        matcher.appendTail(out);
        return out.toString();
    }
}
