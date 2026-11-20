package ua.vtc.rozklad.core.journal;

import java.util.Objects;
import java.util.UUID;

/** Which gradebooks {@link JournalQueries#fillStats} counts: all, one group's, one teacher's pairs, one gradebook. */
public sealed interface FillScope {

    static FillScope college() {
        return College.INSTANCE;
    }

    static FillScope group(UUID groupId) {
        return new Group(groupId);
    }

    /** Pairs the teacher teaches (scheduled or as a substitute), in any gradebook. */
    static FillScope teacher(UUID teacherId) {
        return new Teacher(teacherId);
    }

    static FillScope gradebook(UUID gradebookId) {
        return new Gradebook(gradebookId);
    }

    /** Every gradebook of the college. */
    enum College implements FillScope {
        INSTANCE
    }

    record Group(UUID groupId) implements FillScope {
        public Group {
            Objects.requireNonNull(groupId, "groupId");
        }
    }

    record Teacher(UUID teacherId) implements FillScope {
        public Teacher {
            Objects.requireNonNull(teacherId, "teacherId");
        }
    }

    record Gradebook(UUID gradebookId) implements FillScope {
        public Gradebook {
            Objects.requireNonNull(gradebookId, "gradebookId");
        }
    }
}
