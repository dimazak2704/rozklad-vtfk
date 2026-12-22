package ua.vtc.rozklad.notification.text;

/**
 * The pairs of a change in words: one pair «3 пара», several in a row «3–4 пари» (as the order prints them). The last
 * pair is null, or not later than the first one, for a change of one pair.
 */
public final class Pairs {

    private Pairs() {
    }

    public static boolean several(int pair, Integer lastPair) {
        return lastPair != null && lastPair > pair;
    }

    /** «3» or «3–4». */
    public static String range(int pair, Integer lastPair) {
        return several(pair, lastPair) ? pair + "–" + lastPair : Integer.toString(pair);
    }

    /** «3 пара» or «3–4 пари». */
    public static String title(int pair, Integer lastPair) {
        return range(pair, lastPair) + " " + word(pair, lastPair);
    }

    /** What somebody takes: «3 пару» or «3–4 пари». */
    public static String accusative(int pair, Integer lastPair) {
        return range(pair, lastPair) + (several(pair, lastPair) ? " пари" : " пару");
    }

    /** The word under a big number: «пара» or «пари». */
    public static String word(int pair, Integer lastPair) {
        return several(pair, lastPair) ? "пари" : "пара";
    }
}
