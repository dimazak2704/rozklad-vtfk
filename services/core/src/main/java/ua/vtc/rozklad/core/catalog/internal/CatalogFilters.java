package ua.vtc.rozklad.core.catalog.internal;

import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.Expression;
import jakarta.persistence.criteria.From;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;
import jakarta.persistence.criteria.Subquery;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.springframework.data.jpa.domain.Specification;
import ua.vtc.rozklad.core.catalog.CatalogText;
import ua.vtc.rozklad.core.catalog.GroupCodes;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.catalog.TeacherAlias;
import ua.vtc.rozklad.core.shared.persistence.Specs;

/**
 * {@code ?q=} of the admin lists of groups and teachers: what their search fields promise beyond the row's own text.
 * Related rows are asked for with {@code exists}, so a match in several of them neither repeats the row nor changes
 * the count. There are no typos here: the fuzzy search is {@link SearchMatcher}.
 */
final class CatalogFilters {

    private CatalogFilters() {
    }

    /** «Група або куратор»: the code as typed or in Latin letters («4ki1» = «4КІ1»), or the curator's name. */
    static Specification<StudentGroup> groups(String q) {
        if (q == null || q.isBlank()) {
            return Specification.unrestricted();
        }
        return (root, query, cb) -> {
            Expression<String> code = root.get("code");
            List<Predicate> any = new ArrayList<>();
            any.add(Specs.containsText(cb, code, q));
            GroupCodes.variants(q).forEach(variant -> any.add(Specs.containsText(cb, code, variant)));
            Subquery<Integer> curator = query.subquery(Integer.class);
            Root<Teacher> teacher = curator.from(Teacher.class);
            any.add(cb.exists(curator.select(cb.literal(1)).where(
                    cb.equal(teacher.get("id"), root.get("curatorTeacherId")), named(cb, teacher, q))));
            return cb.or(any.toArray(Predicate[]::new));
        };
    }

    /** «Прізвище або псевдонім»: the name in any word order, or another spelling of it. */
    static Specification<Teacher> teachers(String q) {
        if (q == null || q.isBlank()) {
            return Specification.unrestricted();
        }
        return (root, query, cb) -> {
            Subquery<Integer> aliases = query.subquery(Integer.class);
            Root<TeacherAlias> alias = aliases.from(TeacherAlias.class);
            Predicate spelled = Specs.containsText(cb, alias.get("alias"), q);
            String key = CatalogText.key(q);
            if (!key.isEmpty()) {
                spelled = cb.or(spelled, Specs.containsText(cb, alias.get("normalized"), key));
            }
            return cb.or(named(cb, root, q), cb.exists(aliases.select(cb.literal(1)).where(
                    cb.equal(alias.get("teacherId"), root.get("id")), spelled)));
        };
    }

    /**
     * Every word of the query is in the teacher's names: «Кренцін Михайло» and «Михайло Кренцін» alike. The middle
     * name counts only next to another word, otherwise «Михайло» would also find every Михайлович.
     */
    private static Predicate named(CriteriaBuilder cb, From<?, Teacher> teacher, String q) {
        String[] words = q.strip().split("\\s+");
        Expression<String> names = teacher.get("lastName");
        for (String attribute : words.length == 1 ? List.of("firstName", "shortName", "displayName")
                : List.of("firstName", "middleName", "shortName", "displayName")) {
            names = cb.concat(cb.concat(names, " "), cb.coalesce(teacher.<String>get(attribute), ""));
        }
        Expression<String> all = names;
        return cb.and(Arrays.stream(words).distinct().map(word -> Specs.containsText(cb, all, word))
                .toArray(Predicate[]::new));
    }
}
