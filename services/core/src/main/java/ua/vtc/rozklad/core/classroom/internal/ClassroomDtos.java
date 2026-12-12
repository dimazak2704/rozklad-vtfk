package ua.vtc.rozklad.core.classroom.internal;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.classroom.ClassroomProvider;
import ua.vtc.rozklad.core.classroom.CourseState;
import ua.vtc.rozklad.core.classroom.CuratorState;

/** Request and response bodies of {@code /api/me/classroom/**} and {@code /api/admin/classroom/**}. */
public final class ClassroomDtos {

    /** Gradebooks in one «Створити відсутні»: a teacher has far fewer; the cap bounds Google calls per request. */
    public static final int CREATE_MAX = 60;

    private ClassroomDtos() {
    }

    /** The caller's relation to a gradebook row: OWNER manages its class, the rest read. */
    public enum RowRole {
        OWNER,
        CURATOR,
        VIEWER,
        ADMIN
    }

    public record SemesterDto(UUID id, String name, String years) {
    }

    public record GroupDto(UUID id, String code) {
    }

    public record DisciplineDto(UUID id, String name, String shortName) {
    }

    public record TeacherDto(UUID id, String shortName) {
    }

    /**
     * The class of a gradebook. {@code enrollmentCode} is group-level (never personal); {@code demo} marks a class of
     * the fake provider («демо-Classroom»). {@code version} goes back in {@code If-Match} of the unlink.
     */
    public record LinkDto(String courseId, String name, String enrollmentCode, String alternateLink, CourseState state,
                          ClassroomProvider provider, boolean demo, boolean createdBySystem,
                          CuratorState curatorState, TeacherDto teacher, String createdBy, Instant createdAt,
                          long version) {
    }

    /**
     * One gradebook of the list. {@code plannedName} is the name «Створити відсутні» would give its class;
     * {@code canManage}: the caller owns the gradebook (create, link, unlink).
     */
    public record RowDto(UUID gradebookId, GroupDto group, DisciplineDto discipline, RowRole role, boolean canManage,
                         String plannedName, LinkDto link) {
    }

    /**
     * {@code GET /api/me/classroom}: the provider in use, whether the codes can go to the group's chat
     * ({@code canSend}, false until lane 4-4b), and the rows.
     */
    public record ClassroomListDto(SemesterDto semester, ClassroomProvider provider, boolean demo, boolean canSend,
                                   GroupDto group, List<RowDto> rows) {
    }

    public record CreateRequest(
            @NotEmpty(message = "Оберіть хоча б один журнал.")
            @Size(max = CREATE_MAX, message = "За раз можна створити щонайбільше 60 класів.")
            List<@NotNull UUID> gradebookIds,
            UUID semesterId) {
    }

    /** What happened to one gradebook of a create batch. */
    public enum CreateStatus {
        /** A new course was created. */
        CREATED,
        /** The course with the gradebook's alias already existed in Google and is linked again. */
        LINKED_EXISTING,
        /** The gradebook already had a class: nothing was done. */
        ALREADY_LINKED,
        /** Google refused this gradebook's course; {@code code} and {@code message} say why. */
        FAILED
    }

    public record CreateResult(UUID gradebookId, CreateStatus status, String code, String message, LinkDto link) {
    }

    public record CreateResponse(int created, int linked, int alreadyLinked, int failed, List<CreateResult> results) {
    }

    public record LinkRequest(
            @NotNull(message = "Оберіть журнал.") UUID gradebookId,
            @NotNull(message = "Оберіть клас.")
            @Pattern(regexp = "[0-9]{1,30}", message = "Ідентифікатор класу Google Classroom складається з цифр.")
            String courseId,
            UUID semesterId) {
    }

    /** One of the teacher's own Google courses; {@code linkedGradebookId} when a gradebook already uses it. */
    public record CourseDto(String courseId, String name, String enrollmentCode, String alternateLink,
                            CourseState state, UUID linkedGradebookId) {
    }

    public record CoursesDto(ClassroomProvider provider, boolean demo, List<CourseDto> courses) {
    }

    public record SendRequest(@NotNull(message = "Оберіть групу.") UUID groupId, UUID semesterId) {
    }

    /** {@code capability=false}: no sender yet (lane 4-4b), nothing was sent. */
    public record SendResponse(boolean capability, int codes, int chats) {
    }

    /** One class of the admin's overview. */
    public record AdminItemDto(UUID gradebookId, GroupDto group, DisciplineDto discipline, LinkDto link) {
    }

    public record AdminGroupDto(UUID id, String code, int linked) {
    }

    public record AdminOverviewDto(SemesterDto semester, ClassroomProvider provider, boolean demo,
                                   List<AdminGroupDto> groups, List<AdminItemDto> items) {
    }

    public record ProviderDto(ClassroomProvider provider, boolean ready) {
    }

    public record ExampleDto(String name, String section) {
    }

    /**
     * The settings with what the page needs around them: the provider in effect, the configured one, which
     * providers this server can run, the placeholders and an example rendered with sample values.
     */
    public record SettingsDto(long version, String nameTemplate, String sectionTemplate, boolean addCurator,
                              ClassroomProvider provider, ClassroomProvider providerOverride,
                              ClassroomProvider configuredProvider, List<ProviderDto> providers,
                              List<String> placeholders, ExampleDto example, String updatedBy, Instant updatedAt) {
    }

    public record SettingsUpdate(
            @PositiveOrZero long version,
            @NotNull(message = "Вкажіть шаблон назви.") @Size(max = 300, message = "Шаблон — до 300 символів.")
            String nameTemplate,
            @NotNull(message = "Вкажіть шаблон розділу (може бути порожнім).")
            @Size(max = 300, message = "Шаблон — до 300 символів.")
            String sectionTemplate,
            boolean addCurator,
            ClassroomProvider provider) {
    }
}
