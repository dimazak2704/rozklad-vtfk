package ua.vtc.rozklad.core.assist.internal.masking;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/**
 * Short forms of first names from {@code assist/internal/names-diminutives.txt} («олександр: саша, сашко, …»), keyed
 * by the {@link NameText} normal form of the full name. A teacher writes «Сашко не здав», so a student Олександр is
 * masked by his short forms too.
 */
public final class Diminutives {

    static final String RESOURCE = "/ua/vtc/rozklad/core/assist/internal/names-diminutives.txt";

    private static final Diminutives BUILT_IN = load();

    private final Map<String, Set<String>> byName;

    Diminutives(Map<String, Set<String>> byName) {
        this.byName = Map.copyOf(byName);
    }

    /** The dictionary shipped with core. */
    public static Diminutives builtIn() {
        return BUILT_IN;
    }

    /** Short forms of a first name in normal form; empty when the dictionary has none. */
    public Set<String> of(String normalizedFirstName) {
        return byName.getOrDefault(normalizedFirstName, Set.of());
    }

    int size() {
        return byName.size();
    }

    static Diminutives parse(BufferedReader reader) throws IOException {
        Map<String, Set<String>> byName = new HashMap<>();
        String line;
        int number = 0;
        while ((line = reader.readLine()) != null) {
            number++;
            String text = line.strip();
            if (text.isEmpty() || text.startsWith("#")) {
                continue;
            }
            int colon = text.indexOf(':');
            if (colon <= 0) {
                throw new IllegalStateException("names-diminutives.txt line " + number + ": expected «name: forms»");
            }
            String name = NameText.normalize(text.substring(0, colon).strip());
            Set<String> forms = byName.computeIfAbsent(name, key -> new LinkedHashSet<>());
            for (String form : text.substring(colon + 1).split(",")) {
                String normalized = NameText.normalize(form.strip());
                if (!normalized.isEmpty() && !normalized.equals(name)) {
                    forms.add(normalized);
                }
            }
        }
        Map<String, Set<String>> frozen = new HashMap<>();
        byName.forEach((name, forms) -> frozen.put(name, Set.copyOf(forms)));
        return new Diminutives(frozen);
    }

    private static Diminutives load() {
        try (InputStream in = Diminutives.class.getResourceAsStream(RESOURCE)) {
            if (in == null) {
                throw new IllegalStateException("missing classpath resource " + RESOURCE);
            }
            return parse(new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8)));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
