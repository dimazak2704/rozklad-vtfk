package ua.vtc.rozklad.core.journal.internal;

import java.util.List;

/**
 * The palette tokens a column may be tinted with (OWNER-FEEDBACK §1.4): the design system's tones the journal's
 * marks and labels already use, plus {@code violet}, eight in all. The web maps each token to a tint with enough
 * contrast in both themes; the database checks only the token's form ({@code V2_212}), so the list lives here.
 */
final class ColumnColours {

    static final List<String> TOKENS = List.of("neutral", "accent", "change", "cancel", "add", "room", "danger",
            "violet");

    static final String UNKNOWN = "Такого кольору стовпця немає в палітрі.";

    private ColumnColours() {
    }

    static boolean known(String token) {
        return token == null || TOKENS.contains(token);
    }
}
