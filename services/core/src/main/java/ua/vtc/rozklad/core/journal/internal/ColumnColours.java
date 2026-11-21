package ua.vtc.rozklad.core.journal.internal;

import java.util.List;

/**
 * The palette tokens a column may be tinted with (OWNER-FEEDBACK §1.4): eight hues, as the colour row in Sheets.
 * The web maps each token to a tint with enough contrast in both themes ({@code column-colours.css}); the database
 * checks only the token's form ({@code V2_212}), so the list lives here.
 */
final class ColumnColours {

    static final List<String> TOKENS = List.of("red", "orange", "yellow", "green", "teal", "blue", "violet",
            "pink");

    static final int MEANING_MAX = 100;

    static final String UNKNOWN = "Такого кольору стовпця немає в палітрі.";

    private ColumnColours() {
    }

    static boolean known(String token) {
        return token == null || TOKENS.contains(token);
    }
}
