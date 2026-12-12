package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import ua.vtc.rozklad.core.catalog.CatalogText;
import ua.vtc.rozklad.core.catalog.GroupInfo;

/**
 * The college's active group codes, compared by their natural key ({@code «4-КІ-1»}, {@code «4 КІ1»} and
 * {@code «4KI1»} with Latin look-alikes are all {@code 4КІ1}). Group codes are not personal data: the masker keeps
 * them, and the rules use them to split one sheet into groups.
 */
final class GroupCodes {

    private static final Pattern TOKENS = Pattern.compile("[^\\p{L}\\p{N}]+");
    /** A group code has a digit and a letter; «1», «КІ» or a word alone are never one. */
    private static final Pattern CODE_SHAPE = Pattern.compile("(?=.*\\d)(?=.*\\p{L}).{2,12}");

    private final Map<String, GroupInfo> byKey = new HashMap<>();

    GroupCodes(Collection<GroupInfo> groups) {
        for (GroupInfo group : groups) {
            byKey.putIfAbsent(CatalogText.key(group.code()), group);
        }
    }

    static GroupCodes none() {
        return new GroupCodes(List.of());
    }

    /** The cell itself is a group code. */
    boolean isCode(String text) {
        return group(text).isPresent();
    }

    Optional<GroupInfo> group(String text) {
        if (text == null || !CODE_SHAPE.matcher(text.strip()).matches()) {
            return Optional.empty();
        }
        return Optional.ofNullable(byKey.get(CatalogText.key(text)));
    }

    /**
     * The group named somewhere inside the text («Список студентів групи 4КІ1», «Група: 4 КІ 1»): a token or two or
     * three neighbouring tokens that form a code. Empty when none or when two different groups are named.
     */
    Optional<GroupInfo> mentioned(String text) {
        if (text == null || text.isBlank() || byKey.isEmpty()) {
            return Optional.empty();
        }
        String[] tokens = TOKENS.split(text.strip());
        GroupInfo found = null;
        for (int i = 0; i < tokens.length; i++) {
            StringBuilder joined = new StringBuilder();
            for (int span = 0; span < 3 && i + span < tokens.length; span++) {
                joined.append(tokens[i + span]);
                Optional<GroupInfo> group = group(joined.toString());
                if (group.isPresent()) {
                    if (found != null && !found.id().equals(group.get().id())) {
                        return Optional.empty();
                    }
                    found = group.get();
                    break;
                }
            }
        }
        return Optional.ofNullable(found);
    }
}
