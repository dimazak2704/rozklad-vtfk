package ua.vtc.rozklad.core.search.internal;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.persistence.Tuple;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.identity.AvatarUrls;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.VisibleGradebook;
import ua.vtc.rozklad.core.search.SearchHit;
import ua.vtc.rozklad.core.search.SearchHitType;
import ua.vtc.rozklad.core.search.SearchQueries;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * The private search of the command palette (P-06). Scope comes from the journal's read API and the caller's role;
 * the names are matched in one SQL statement ({@link SearchSql}). Statements per staff call: the active semester,
 * the linked teacher, the visible gradebooks (teachers only) and the search itself; an administrator needs only the
 * search. Photos come from {@link AvatarUrls} (cached, no statement) and only for hits already in scope.
 */
@Service
@Transactional(readOnly = true)
class SearchService implements SearchQueries {

    /** A placeholder id for an empty {@code IN (…)} list: no gradebook or group has it. */
    private static final UUID NOBODY = new UUID(0, 0);

    private final EntityManager entityManager;
    private final CurrentUserService currentUser;
    private final CurrentStudent currentStudent;
    private final JournalQueries journal;
    private final AvatarUrls avatars;

    SearchService(EntityManager entityManager, CurrentUserService currentUser, CurrentStudent currentStudent,
                  JournalQueries journal, AvatarUrls avatars) {
        this.entityManager = entityManager;
        this.currentUser = currentUser;
        this.currentStudent = currentStudent;
        this.journal = journal;
        this.avatars = avatars;
    }

    @Override
    public List<SearchHit> staffSearch(String query, int limitPerType) {
        CurrentUser user = currentUser.require();
        Optional<SearchTerms> terms = SearchTerms.parse(query);
        if (terms.isEmpty()) {
            return List.of();
        }
        int limit = clamp(limitPerType);
        if (user.isAdmin()) {
            Query sql = entityManager.createNativeQuery(SearchSql.ADMIN_SEARCH, Tuple.class);
            bind(sql, terms.get(), SearchSql.GRADEBOOK_READINGS).setParameter("limit", limit);
            return withAvatars(hits(sql, Scope.ADMIN));
        }
        Scope scope = teacherScope();
        Query sql = entityManager.createNativeQuery(SearchSql.TEACHER_SEARCH, Tuple.class);
        bind(sql, terms.get(), SearchSql.GRADEBOOK_READINGS)
                .setParameter("limit", limit)
                .setParameter("gradebookIds", orNobody(scope.roles().keySet()))
                .setParameter("groupIds", orNobody(scope.studentGroups().keySet()))
                .setParameter("startsOn", scope.startsOn())
                .setParameter("endsOn", scope.endsOn());
        return withAvatars(hits(sql, scope));
    }

    @Override
    public List<SearchHit> studentSearch(String query, int limit) {
        UUID studentId = currentStudent.requireStudentId();
        Optional<SearchTerms> terms = SearchTerms.parse(query);
        if (terms.isEmpty()) {
            return List.of();
        }
        Query sql = entityManager.createNativeQuery(SearchSql.STUDENT_DISCIPLINES, Tuple.class);
        bind(sql, terms.get(), SearchSql.NAME_READINGS)
                .setParameter("studentId", studentId)
                .setParameter("limit", clamp(limit));
        List<SearchHit> hits = new ArrayList<>();
        for (Tuple row : rows(sql)) {
            UUID id = row.get("id", UUID.class);
            hits.add(new SearchHit(SearchHitType.DISCIPLINE, id, row.get("label", String.class),
                    row.get("detail", String.class), null, "/s/grades/" + id, null));
        }
        return hits;
    }

    /**
     * The teacher's gradebooks of the active semester with the role in each, and per group the gradebook a student
     * hit opens (curated groups open the curator's student card). Empty without a linked teacher or an active
     * semester.
     */
    private Scope teacherScope() {
        Optional<UUID> teacherId = currentUser.currentTeacher().map(TeacherRef::id);
        if (teacherId.isEmpty()) {
            return Scope.EMPTY;
        }
        List<Tuple> semester = rows(entityManager.createNativeQuery(SearchSql.ACTIVE_SEMESTER, Tuple.class));
        if (semester.isEmpty()) {
            return Scope.EMPTY;
        }
        Tuple active = semester.getFirst();
        List<VisibleGradebook> visible = new ArrayList<>(journal.gradebooksVisibleTo(teacherId.get(),
                active.get("id", UUID.class)));
        visible.sort(Comparator.comparing(v -> v.gradebook().id()));
        Map<UUID, GradebookRole> roles = new LinkedHashMap<>();
        Map<UUID, UUID> journalOfGroup = new LinkedHashMap<>();
        Set<UUID> curated = new HashSet<>();
        for (VisibleGradebook v : visible) {
            roles.put(v.gradebook().id(), v.role());
            if (v.role() == GradebookRole.CURATOR) {
                curated.add(v.gradebook().groupId());
            }
            if (v.role() == GradebookRole.OWNER || v.role() == GradebookRole.SUBSTITUTE) {
                journalOfGroup.putIfAbsent(v.gradebook().groupId(), v.gradebook().id());
            }
        }
        Map<UUID, String> studentGroups = new LinkedHashMap<>();
        for (VisibleGradebook v : visible) {
            UUID group = v.gradebook().groupId();
            studentGroups.computeIfAbsent(group, g -> curated.contains(g)
                    ? "/me/curator/" + g + "/students/%s"
                    : "/me/journal/" + journalOfGroup.get(g) + "?student=%s");
        }
        return new Scope(false, roles, studentGroups, toDate(active.get("starts_on")), toDate(active.get("ends_on")));
    }

    /** The hits in type order (gradebooks, students, teachers) with the account of each person, if any. */
    private static List<Found> hits(Query sql, Scope scope) {
        List<Found> found = new ArrayList<>();
        for (Tuple row : rows(sql)) {
            SearchHitType type = SearchHitType.valueOf(row.get("kind", String.class));
            UUID id = row.get("id", UUID.class);
            String label = row.get("label", String.class);
            String detail = row.get("detail", String.class);
            UUID groupId = row.get("group_id", UUID.class);
            SearchHit hit = switch (type) {
                case GRADEBOOK -> scope.admin()
                        ? new SearchHit(type, id, label, detail, null, "/admin/journals/" + id, null)
                        : new SearchHit(type, id, label, detail, hint(scope.roles().get(id)), "/me/journal/" + id,
                        null);
                case STUDENT -> new SearchHit(type, id, label, detail, null, studentUrl(scope, id, groupId), null);
                case TEACHER -> new SearchHit(type, id, label, detail, null, "/t/" + id, null);
                case DISCIPLINE -> throw new IllegalStateException("staff search has no discipline hits");
            };
            found.add(new Found(hit, row.get("account_id", UUID.class)));
        }
        found.sort(Comparator.comparingInt(f -> f.hit().type().ordinal()));
        return found;
    }

    /** Adds the signed photo URLs; people without an account or a visible photo keep initials. */
    private List<SearchHit> withAvatars(List<Found> found) {
        return withAvatars(found, avatars);
    }

    static List<SearchHit> withAvatars(List<Found> found, AvatarUrls avatars) {
        List<UUID> accounts = found.stream().map(Found::accountId).filter(Objects::nonNull).toList();
        Map<UUID, String> urls = accounts.isEmpty() ? Map.of() : avatars.urlsFor(accounts);
        return found.stream().map(f -> {
            String url = f.accountId() == null ? null : urls.get(f.accountId());
            return url == null ? f.hit() : f.hit().withAvatar(url);
        }).toList();
    }

    record Found(SearchHit hit, UUID accountId) {
    }

    private static String studentUrl(Scope scope, UUID studentId, UUID groupId) {
        if (scope.admin()) {
            return groupId == null ? "/admin/students?student=" + studentId
                    : "/admin/students?group=" + groupId + "&student=" + studentId;
        }
        return Objects.requireNonNull(scope.studentGroups().get(groupId), "student outside the scope")
                .formatted(studentId);
    }

    /** The relation a teacher sees on the right of a gradebook hit; the owner's needs none. */
    private static String hint(GradebookRole role) {
        if (role == null) {
            return null;
        }
        return switch (role) {
            case SUBSTITUTE -> "заміна";
            case CURATOR -> "куратор";
            case VIEWER -> "перегляд";
            case OWNER, ADMIN -> null;
        };
    }

    /** Binds the prefix and word-start patterns of both words of every reading the statement uses. */
    private static Query bind(Query sql, SearchTerms terms, List<String> readings) {
        Map<String, SearchTerms.Reading> byName = Map.of("t", terms.typed(), "l", terms.layout(), "c", terms.code());
        for (String reading : readings) {
            SearchTerms.Reading words = byName.get(reading);
            for (int word = 1; word <= 2; word++) {
                sql.setParameter(reading + word + "p", words.prefix(word));
                sql.setParameter(reading + word + "w", words.wordStart(word));
            }
        }
        return sql;
    }

    private static int clamp(int limit) {
        return Math.max(1, Math.min(limit, MAX_LIMIT));
    }

    private static List<UUID> orNobody(Set<UUID> ids) {
        return ids.isEmpty() ? List.of(NOBODY) : List.copyOf(ids);
    }

    private static LocalDate toDate(Object value) {
        return value instanceof java.sql.Date date ? date.toLocalDate() : (LocalDate) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Tuple> rows(Query query) {
        return query.getResultList();
    }

    private record Scope(boolean admin, Map<UUID, GradebookRole> roles, Map<UUID, String> studentGroups,
                         LocalDate startsOn, LocalDate endsOn) {

        static final Scope ADMIN = new Scope(true, Map.of(), Map.of(), null, null);
        static final Scope EMPTY = new Scope(false, Map.of(), Map.of(), LocalDate.of(1970, 1, 1),
                LocalDate.of(1970, 1, 1));
    }
}
