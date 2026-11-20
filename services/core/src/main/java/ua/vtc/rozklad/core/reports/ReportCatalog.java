package ua.vtc.rozklad.core.reports;

/**
 * Catalogue of the report kinds the module can build and who may build them. The reports module is a leaf: nothing in
 * core depends on it. Methods are added by the lanes that deliver them; implementations live in
 * {@code reports.internal}.
 */
public interface ReportCatalog {
}
