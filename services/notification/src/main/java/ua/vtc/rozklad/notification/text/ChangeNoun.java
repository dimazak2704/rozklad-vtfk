package ua.vtc.rozklad.notification.text;

import ua.vtc.rozklad.contracts.ChangeKind;

/**
 * What a letter or a bot message calls a change, by its kind and in the cases the sentences need. An additional pair
 * and a block of pairs replace nobody's lesson, so «заміна» would send the teacher looking for whom he replaces; every
 * other kind, and a change whose kind is unknown (old events and stored letters), is a «заміна».
 */
public enum ChangeNoun {

    SUBSTITUTION("заміна", "заміну", "заміни", "нова заміна", "цю заміну", "вже", "а"),
    ADDITIONAL("додаткова пара", "додаткову пару", "додаткової пари", "нова додаткова пара", "цю додаткову пару",
            "вже", "а"),
    BLOCK("блок пар", "блок пар", "блоку пар", "новий блок пар", "цей блок пар", "уже", "ий");

    private final String nominative;
    private final String accusative;
    private final String genitive;
    private final String fresh;
    private final String thisOne;
    private final String already;
    private final String ending;

    ChangeNoun(String nominative, String accusative, String genitive, String fresh, String thisOne, String already,
               String ending) {
        this.nominative = nominative;
        this.accusative = accusative;
        this.genitive = genitive;
        this.fresh = fresh;
        this.thisOne = thisOne;
        this.already = already;
        this.ending = ending;
    }

    public static ChangeNoun of(ChangeKind kind) {
        return of(kind == null ? null : kind.name());
    }

    /** @param kind the name of a {@link ChangeKind}, as stored in a letter's model; may be null */
    public static ChangeNoun of(String kind) {
        if (ChangeKind.ADDITIONAL.name().equals(kind)) {
            return ADDITIONAL;
        }
        return ChangeKind.BLOCK.name().equals(kind) ? BLOCK : SUBSTITUTION;
    }

    /** «заміну», «додаткову пару», «блок пар». */
    public String accusative() {
        return accusative;
    }

    /** «Заміну»: the accusative at the start of a sentence. */
    public String accusativeTitle() {
        return UaDates.capitalize(accusative);
    }

    /** «заміни», «додаткової пари», «блоку пар». */
    public String genitive() {
        return genitive;
    }

    /** «нова заміна», «новий блок пар». */
    public String fresh() {
        return fresh;
    }

    /** «цю заміну», «цей блок пар» (accusative). */
    public String thisOne() {
        return thisOne;
    }

    /** «заміна вже», «блок пар уже». */
    public String already() {
        return nominative + " " + already;
    }

    /** The noun with «not published yet»: «заміна, ще не опублікована», «блок пар, ще не опублікований». */
    public String notPublishedYet() {
        return nominative + ", ще не опублікован" + ending;
    }

    /** «заміна вже підтверджена», «блок пар уже підтверджений». */
    public String alreadyConfirmed() {
        return already() + " підтверджен" + ending;
    }
}
