package ua.vtc.rozklad.importer.ai;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Optional;

/** Prepared answers on the classpath: {@code <folder>/<PURPOSE>.json} (the enum name), UTF-8. */
final class ClasspathAnswers {

    private ClasspathAnswers() {
    }

    static String path(String folder, AiPurpose purpose) {
        return folder + "/" + purpose.name() + ".json";
    }

    static Optional<String> read(String folder, AiPurpose purpose) {
        String path = path(folder, purpose);
        ClassLoader loader = ClasspathAnswers.class.getClassLoader();
        try (InputStream in = loader.getResourceAsStream(path)) {
            if (in == null) {
                return Optional.empty();
            }
            return Optional.of(new String(in.readAllBytes(), StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot read " + path, e);
        }
    }
}
