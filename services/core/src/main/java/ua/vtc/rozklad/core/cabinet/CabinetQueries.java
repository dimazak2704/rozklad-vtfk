package ua.vtc.rozklad.core.cabinet;

/**
 * Read API of the student cabinet. The cabinet is a leaf module: nothing in core may depend on it, so this interface
 * serves the cabinet's own web layer and tests. Methods are added by the lanes that deliver them; implementations live
 * in {@code cabinet.internal}.
 */
public interface CabinetQueries {
}
