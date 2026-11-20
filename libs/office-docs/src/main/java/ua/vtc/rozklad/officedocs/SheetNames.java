package ua.vtc.rozklad.officedocs;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import org.apache.poi.ss.util.WorkbookUtil;

/**
 * Excel sheet names: at most 31 characters, none of {@code []:*?/\}, no apostrophe at either end, unique within
 * the workbook ignoring case. Clashes get « (2)», « (3)» … with the base cut so the whole name still fits.
 */
final class SheetNames {

    static final int MAX_LENGTH = 31;
    static final String FALLBACK = "Аркуш";

    private final Set<String> taken = new HashSet<>();

    String unique(String wanted) {
        String base = safe(wanted);
        String name = base;
        for (int n = 2; !taken.add(name.toLowerCase(Locale.ROOT)); n++) {
            String suffix = " (" + n + ")";
            name = stripEnds(base.substring(0, Math.min(base.length(), MAX_LENGTH - suffix.length()))) + suffix;
        }
        return name;
    }

    static String safe(String wanted) {
        if (wanted == null || wanted.isBlank()) {
            return FALLBACK;
        }
        String safe = stripEnds(WorkbookUtil.createSafeSheetName(wanted.replace('\n', ' '), ' '));
        if (safe.length() > MAX_LENGTH) {
            safe = stripEnds(safe.substring(0, MAX_LENGTH));
        }
        return safe.isEmpty() ? FALLBACK : safe;
    }

    private static String stripEnds(String name) {
        String stripped = name.strip();
        while (stripped.startsWith("'")) {
            stripped = stripped.substring(1).strip();
        }
        while (stripped.endsWith("'")) {
            stripped = stripped.substring(0, stripped.length() - 1).strip();
        }
        return stripped;
    }
}
