/**
 * Reports module (diploma): cross-module documents (group roster, attendance reports, statements, rating lists,
 * scholarship register, timesheet) in DOCX, XLSX and PDF, built by {@code ReportBuilder} components and stored as
 * jobs.
 *
 * <p>Public API: {@link ua.vtc.rozklad.core.reports.ReportCatalog} and the records, events and SPIs in this base
 * package; services and controllers belong in sub-packages (internal to the module). It reads the journal and the
 * contingent only through their read APIs ({@code JournalQueries}, {@code ContingentQueries}, {@code CurrentStudent},
 * records and events), never through their entities or repositories. Must not be used by any other module: it is a
 * leaf ({@code ArchitectureRulesTest}).
 */
@ApplicationModule(displayName = "Reports", allowedDependencies = {
        "journal", "contingent", "curator", "rating", "assist", "catalog", "calendar", "load", "accounting",
        "timetable", "identity", "settings", "shared"})
package ua.vtc.rozklad.core.reports;

import org.springframework.modulith.ApplicationModule;
