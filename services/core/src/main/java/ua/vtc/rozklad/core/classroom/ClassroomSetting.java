package ua.vtc.rozklad.core.classroom;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.domain.BaseEntity;

/**
 * The single row of {@code classroom_setting} (V2_901, DEC-31): the course name and section templates, whether the
 * group's curator becomes a co-teacher, and the admin's choice of provider ({@code null}: the configured one).
 * Changed only by the admin, versioned for optimistic locking.
 */
@Entity
@Table(name = "classroom_setting")
public class ClassroomSetting extends BaseEntity {

    /** The id of the only row (CHECK {@code ck_classroom_setting_single}). */
    public static final UUID ID = UUID.fromString("c9000000-0000-4000-8000-000000000001");
    public static final int TEMPLATE_MAX = 300;

    @Column(name = "name_template", nullable = false, length = TEMPLATE_MAX)
    private String nameTemplate;

    @Column(name = "section_template", nullable = false, length = TEMPLATE_MAX)
    private String sectionTemplate;

    @Column(name = "add_curator", nullable = false)
    private boolean addCurator;

    @Enumerated(EnumType.STRING)
    @Column(name = "provider", length = 16)
    private ClassroomProvider provider;

    @Column(name = "updated_by", length = 100)
    private String updatedBy;

    protected ClassroomSetting() {
    }

    /** Replaces every value (the caller validated the templates). */
    public void change(String nameTemplate, String sectionTemplate, boolean addCurator, ClassroomProvider provider,
                       String username) {
        this.nameTemplate = Objects.requireNonNull(nameTemplate, "nameTemplate");
        this.sectionTemplate = Objects.requireNonNull(sectionTemplate, "sectionTemplate");
        this.addCurator = addCurator;
        this.provider = provider;
        this.updatedBy = username;
    }

    public String getNameTemplate() {
        return nameTemplate;
    }

    public String getSectionTemplate() {
        return sectionTemplate;
    }

    public boolean isAddCurator() {
        return addCurator;
    }

    /** The admin's provider, {@code null} for the configured one. */
    public ClassroomProvider getProvider() {
        return provider;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }
}
