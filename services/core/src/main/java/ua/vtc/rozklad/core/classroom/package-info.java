/**
 * Google Classroom module (diploma, I-01, DEC-44): one Classroom course per gradebook, created in one click by the
 * gradebook's owner, its code and link kept beside the journal, the group's curator added as a co-teacher, a list
 * for the curator (XLSX/PDF) and the codes for the group's bot chat.
 *
 * <p>Public API: {@link ua.vtc.rozklad.core.classroom.ClassroomQueries}, the entities and repositories (JPA keeps
 * them in the base package), the {@link ua.vtc.rozklad.core.classroom.ClassroomCodesSender} port and the records
 * and enums here; services, the Google gateway and controllers are internal. It reads gradebooks only through
 * {@code JournalQueries} and names of groups, disciplines, teachers and semesters by native SQL on the catalog and
 * calendar tables. Google is called only through {@code ClassroomGateway} (provider {@code app.classroom.provider}:
 * {@code fake} on the stand and in tests, {@code domain} with a Workspace service account, {@code teacher} with the
 * teacher's own grant from auth). The system never edits or deletes a Google course. Must not be used by any other
 * module: it is a leaf ({@code ArchitectureRulesTest}).
 */
@ApplicationModule(displayName = "Google Classroom", allowedDependencies = {
        "journal", "contingent", "catalog", "calendar", "identity", "settings", "shared"})
package ua.vtc.rozklad.core.classroom;

import org.springframework.modulith.ApplicationModule;
