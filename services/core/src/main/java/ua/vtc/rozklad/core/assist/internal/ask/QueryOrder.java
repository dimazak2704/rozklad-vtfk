package ua.vtc.rozklad.core.assist.internal.ask;

/** Row order of a result by value (ties keep the roster order). */
public enum QueryOrder {

    DESC("спочатку найбільші"),
    ASC("спочатку найменші");

    private final String label;

    QueryOrder(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}
