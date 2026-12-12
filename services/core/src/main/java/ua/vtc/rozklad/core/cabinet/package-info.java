/**
 * Cabinet module (diploma): the student's own space — today, own grades with explanations, absences in hours, rating
 * and debts — served under {@code /api/student/**}; and the role homes (ROADMAP 3-6b): the teacher's and curator's
 * «Сьогодні» summary ({@code /api/me/home}), the student's ({@code /api/student/me/home}) and the admin «Журнали»
 * widget ({@code /api/admin/journal/overview}).
 *
 * <p>Public API: {@link ua.vtc.rozklad.core.cabinet.CabinetQueries} and the records, events and SPIs in this base
 * package; services and controllers belong in sub-packages (internal to the module). It reads the journal and the
 * contingent only through their read APIs ({@code JournalQueries}, {@code ContingentQueries}, {@code CurrentStudent},
 * records and events), never through their entities or repositories. Must not be used by any other module: it is a
 * leaf ({@code ArchitectureRulesTest}).
 */
@ApplicationModule(displayName = "Cabinet", allowedDependencies = {
        "journal", "contingent", "curator", "rating", "catalog", "calendar", "timetable", "substitution", "identity",
        "settings", "shared"})
package ua.vtc.rozklad.core.cabinet;

import org.springframework.modulith.ApplicationModule;
