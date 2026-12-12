package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;

/**
 * Applies a {@link RosterLayout} to the real file: the student rows, split into groups. A row belongs to the group
 * of its {@link ColumnRole#GROUP} cell, otherwise to the group named in the last title row above it («Група 4КІ2»),
 * otherwise to the group the admin chose. Upper-case words are written normally («ПЕТРЕНКО» → «Петренко»).
 * Filled rows between the students that are not students (notes, signatures) are reported, not imported.
 */
final class RosterExtractor {

    private RosterExtractor() {
    }

    /** One student row with the raw values of the other imported columns (validated later by the paste rules). */
    record Student(int row, String lastName, String firstName, String middleName, String recordBook, String email,
                   String funding, String subgroup) {
    }

    /** The students of one group, in file order. */
    record Section(GroupInfo group, List<Student> students) {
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
        Map<UUID, List<Student>> byGroup = new LinkedHashMap<>();
        Map<UUID, GroupInfo> groups = new LinkedHashMap<>();
        List<Issue> issues = new ArrayList<>();
        Optional<Integer> groupColumn = layout.column(ColumnRole.GROUP);
        GroupInfo titled = null;
        for (int r = 1; r <= end; r++) {
            boolean inList = r >= layout.firstDataRow();
            if (!inList || !isStudentRow(sheet, r, layout)) {
                Optional<GroupInfo> named = sheet.rows().get(r - 1).stream().map(codes::mentioned)
                        .flatMap(Optional::stream).findFirst();
                if (named.isPresent()) {
                    titled = named.get();
                } else if (inList && !sheet.blank(r) && !LayoutDetector.isSectionRow(sheet, r, layout.headerRow(),
                        codes, layout)) {
                    issues.add(new Issue(r, "Рядок пропущено: у ньому немає ПІБ студента.", false));
                }
                continue;
            }
            GroupInfo group = titled != null ? titled : chosen;
            if (groupColumn.isPresent() && !sheet.cell(r, groupColumn.get()).isEmpty()) {
                String code = sheet.cell(r, groupColumn.get());
                Optional<GroupInfo> found = codes.group(code);
                if (found.isEmpty()) {
                    issues.add(new Issue(r, "Групу «%s» не знайдено серед діючих груп.".formatted(code), true));
                    continue;
                }
                group = found.get();
            }
            if (group == null) {
                issues.add(new Issue(r, "Не вказано групу: оберіть групу для імпорту.", true));
                continue;
            }
            Student student = student(sheet, r, layout);
            if (RosterText.isInitials(student.firstName())
                    || student.middleName() != null && RosterText.isInitials(student.middleName())) {
                issues.add(new Issue(r, "Замість імені — ініціали: впишіть ім'я та по батькові повністю.", true));
                continue;
            }
            groups.putIfAbsent(group.id(), group);
            byGroup.computeIfAbsent(group.id(), id -> new ArrayList<>()).add(student);
        }
        List<Section> sections = byGroup.entrySet().stream()
                .map(entry -> new Section(groups.get(entry.getKey()), List.copyOf(entry.getValue()))).toList();
        return new Extraction(sections, List.copyOf(issues));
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
