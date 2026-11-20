package ua.vtc.rozklad.officedocs;

import java.util.List;
import java.util.Objects;

/**
 * Signature lines at the end of a document: «Position ____________ Name» for each signatory, in order.
 */
public record Signatures(List<Signatory> signatories) implements Block {

    /** The line drawn for the handwritten signature. */
    public static final String LINE = "____________";

    public Signatures {
        Objects.requireNonNull(signatories, "signatories");
        if (signatories.isEmpty()) {
            throw new IllegalArgumentException("Signatures need at least one signatory");
        }
        signatories = List.copyOf(signatories);
    }

    public static Signatures of(String position, String name) {
        return new Signatures(List.of(new Signatory(position, name)));
    }

    /** A signatory: position («Куратор групи») and name («О. Петренко»); an empty name leaves a blank line. */
    public record Signatory(String position, String name) {

        public Signatory {
            position = Texts.required(position, "A signatory position");
            name = Texts.optional(name);
        }
    }
}
