package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import ua.vtc.rozklad.core.catalog.CatalogText;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;

/**
 * Applies a {@link RosterLayout} to the real file: the student rows, split into groups. A row belongs to the group
 * of its {@link ColumnRole#GROUP} cell, otherwise to the group named in the last title row above it («Група 4КІ2»),
 * otherwise to the group the sheet is named after («4КІ2»), otherwise to the group the admin chose. A code that is no active group, or no group at all, still makes a section
 * (without a group) so the admin sees which rows wait for it. Upper-case words are written normally («ПЕТРЕНКО» →
 * «Петренко»).
 * Filled rows between the students that are not students (notes, signatures) are reported, not imported.
 */
final class RosterExtractor {

    /** The message of a filled row inside the list without a student's name (not imported, not blocking). */
    static final String SKIPPED = "у ньому немає ПІБ студента";

    private RosterExtractor() {
    }

    /** One student row with the raw values of the other imported columns (validated later by the paste rules). */
    record Student(int row, String lastName, String firstName, String middleName, String recordBook, String email,
                   String funding, String subgroup) {
    }

    /**
     * The students of one group, in file order. {@code group == null}: the code from the file is no active group,
     * or ({@code code == null}) no group was named or chosen.
     */
    record Section(String code, GroupInfo group, List<Student> students) {

        String label() {
            return group != null ? group.code() : code != null ? code : "—";
        }
    }

    /** A row that was not imported; {@code blocking} rows stop the import until fixed. */
    record Issue(int row, String message, boolean blocking) {
    }

    record Extraction(List<Section> sections, List<Issue> issues) {

        boolean blocked() {
            return issues.stream().anyMatch(Issue::blocking);
        }

        int students() {
            return sections.stream().mapToInt(section -> section.students().size()).sum();
        }
    }

    /** The name cell(s) of the row look like a person's name. */
    static boolean isStudentRow(RosterWorkbook.Sheet sheet, int row, RosterLayout layout) {
        Optional<Integer> full = layout.column(ColumnRole.FULL_NAME);
        if (full.isPresent()) {
            return RosterText.nameWords(sheet.cell(row, full.get())) >= 2;
        }
        Optional<Integer> last = layout.column(ColumnRole.LAST_NAME);
        Optional<Integer> first = layout.column(ColumnRole.FIRST_NAME);
        if (last.isEmpty() || first.isEmpty()) {
            return false;
        }
        String firstName = sheet.cell(row, first.get());
        return RosterText.nameWords(sheet.cell(row, last.get())) >= 1
                && (RosterText.nameWords(firstName) >= 1 || RosterText.isInitials(firstName));
    }

    static Extraction extract(RosterWorkbook workbook, RosterLayout layout, GroupCodes codes, GroupInfo chosen) {
        RosterWorkbook.Sheet sheet = workbook.sheets().get(layout.sheet());
        int end = layout.lastDataRow() == null ? sheet.rows().size() : Math.min(layout.lastDataRow(),
                sheet.rows().size());
        Map<String, Section> sections = new LinkedHashMap<>();
        List<Issue> issues = new ArrayList<>();
        Optional<Integer> groupColumn = layout.column(ColumnRole.GROUP);
        // аркуш, названий кодом групи («4КІ2»), — заголовок для рядків без іншої групи
        GroupInfo titled = codes.group(sheet.name()).orElse(null);
        for (int r = 1; r <= end; r++) {
            boolean inList = r >= layout.firstDataRow();
            if (!inList || !isStudentRow(sheet, r, layout)) {
                Optional<GroupInfo> named = sheet.rows().get(r - 1).stream().map(codes::mentioned)
                        .flatMap(Optional::stream).findFirst();
                if (named.isPresent()) {
                    titled = named.get();
                } else if (inList && !sheet.blank(r) && !LayoutDetector.isSectionRow(sheet, r, layout.headerRow(),
                        codes, layout)) {
                    issues.add(new Issue(r, SKIPPED, false));
                }
                continue;
            }
            GroupInfo group = titled != null ? titled : chosen;
            String code = group == null ? null : group.code();
            if (groupColumn.isPresent() && !sheet.cell(r, groupColumn.get()).isEmpty()) {
                code = sheet.cell(r, groupColumn.get());
                group = codes.group(code).orElse(null);
            }
            Student student = student(sheet, r, layout);
            if (RosterText.isInitials(student.firstName())
                    || student.middleName() != null && RosterText.isInitials(student.middleName())) {
                issues.add(new Issue(r, "Рядок %d: замість імені — ініціали. Впишіть ім'я та по батькові повністю."
                        .formatted(r), true));
                continue;
            }
            String key = group != null ? group.id().toString() : code == null ? "" : "?" + CatalogText.key(code);
            GroupInfo sectionGroup = group;
            String sectionCode = code;
            sections.computeIfAbsent(key, k -> new Section(sectionCode, sectionGroup, new ArrayList<>()))
                    .students().add(student);
        }
        return new Extraction(sections.values().stream()
                .map(section -> new Section(section.code(), section.group(), List.copyOf(section.students())))
                .toList(), List.copyOf(issues));
    }

    private static Student student(RosterWorkbook.Sheet sheet, int row, RosterLayout layout) {
        String last;
        String first;
        String middle;
        Optional<Integer> full = layout.column(ColumnRole.FULL_NAME);
        if (full.isPresent()) {
            List<String> words = RosterText.words(sheet.cell(row, full.get())).stream().map(RosterText::fixCase)
                    .toList();
            NameOrder order = layout.nameOrder();
            if (order == NameOrder.FIRST_LAST || order == NameOrder.FIRST_MIDDLE_LAST) {
                first = words.getFirst();
                last = words.getLast();
                middle = words.size() > 2 ? String.join(" ", words.subList(1, words.size() - 1)) : null;
            } else {
                last = words.get(0);
                first = words.get(1);
                middle = words.size() > 2 ? String.join(" ", words.subList(2, words.size())) : null;
            }
        } else {
            last = join(sheet.cell(row, layout.column(ColumnRole.LAST_NAME).orElseThrow()));
            first = join(sheet.cell(row, layout.column(ColumnRole.FIRST_NAME).orElseThrow()));
            middle = layout.column(ColumnRole.MIDDLE_NAME).map(column -> join(sheet.cell(row, column)))
                    .filter(value -> !value.isEmpty()).orElse(null);
        }
        return new Student(row, last, first, middle, value(sheet, row, layout, ColumnRole.RECORD_BOOK),
                value(sheet, row, layout, ColumnRole.EMAIL), value(sheet, row, layout, ColumnRole.FUNDING),
                value(sheet, row, layout, ColumnRole.SUBGROUP));
    }

    private static String join(String cell) {
        return String.join(" ", RosterText.words(cell).stream().map(RosterText::fixCase).toList());
    }

    private static String value(RosterWorkbook.Sheet sheet, int row, RosterLayout layout, ColumnRole role) {
        return layout.column(role).map(column -> sheet.cell(row, column)).filter(value -> !value.isEmpty())
                .orElse(null);
    }
}
