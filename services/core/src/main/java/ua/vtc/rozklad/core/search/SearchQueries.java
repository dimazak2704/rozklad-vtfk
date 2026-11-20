package ua.vtc.rozklad.core.search;

/**
 * Read API of the search module. Search is a leaf module: nothing in core depends on it, so this interface serves the
 * module's own web layer and tests. Methods are added by the lanes that deliver them; implementations live in
 * {@code search.internal}.
 */
public interface SearchQueries {
}
