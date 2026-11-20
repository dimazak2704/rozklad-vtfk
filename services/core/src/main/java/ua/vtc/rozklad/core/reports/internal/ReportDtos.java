package ua.vtc.rozklad.core.reports.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.reports.ReportDefinition;
import ua.vtc.rozklad.core.reports.ReportFormat;
import ua.vtc.rozklad.core.reports.ReportJobStatus;
import ua.vtc.rozklad.core.reports.ReportJobView;
import ua.vtc.rozklad.core.reports.ReportKind;
import ua.vtc.rozklad.core.reports.ReportParamType;
import ua.vtc.rozklad.core.reports.ReportScope;
import ua.vtc.rozklad.core.reports.ReportSignatorySet;

/** JSON of the reports API (mirrored by web {@code api/reports.ts}). */
public final class ReportDtos {

    private ReportDtos() {
    }

    /** {@code GET …/catalog}: one report kind. */
    public record CatalogEntryDto(ReportKind kind, String title, String description, ReportScope scope,
                                  List<ReportFormat> formats, List<ParamDto> params, boolean async) {

        static CatalogEntryDto of(ReportDefinition definition) {
            return new CatalogEntryDto(definition.kind(), definition.title(), definition.description(),
                    definition.scope(), definition.formats(), definition.params().stream()
                    .map(param -> new ParamDto(param.name(), param.type(), param.required(), param.label()))
                    .toList(), definition.async());
        }
    }

    public record ParamDto(String name, ReportParamType type, boolean required, String label) {
    }

    /**
     * A document job. {@code error} is set for {@code FAILED}; {@code fileName}, {@code sizeBytes} for {@code DONE};
     * {@code pageCount} once a PDF was made or a preview page rendered.
     */
    public record JobDto(UUID id, ReportKind kind, String title, ReportFormat format, ReportJobStatus status,
                         String fileName, Integer sizeBytes, Integer pageCount, String dataRevision,
                         Instant createdAt, Instant finishedAt, Instant expiresAt, JobErrorDto error) {

        static JobDto of(ReportJobView job, String title) {
            JobErrorDto error = job.errorCode() == null ? null : new JobErrorDto(job.errorCode(), job.errorMessage());
            return new JobDto(job.id(), ReportKind.of(job.kind()), title, job.format(), job.status(), job.fileName(),
                    job.sizeBytes(), job.pageCount(), job.dataRevision(), job.createdAt(), job.finishedAt(),
                    job.expiresAt(), error);
        }
    }

    public record JobErrorDto(String code, String message) {
    }

    /** {@code GET/PUT /api/admin/reports/signatories/{kind}}; {@code version} is {@code null} until first saved. */
    public record SignatoriesDto(ReportKind kind, Long version, List<SignatoryDto> signatories) {
    }

    public record SignatoryDto(
            @NotBlank(message = "Вкажіть посаду підписанта.")
            @Size(max = ReportSignatorySet.MAX_TEXT, message = "Не довше за 200 символів.") String title,
            @Size(max = ReportSignatorySet.MAX_TEXT, message = "Не довше за 200 символів.") String fullName) {
    }

    /** The whole list; {@code version} from the last GET ({@code null} when there was no list yet). */
    public record SignatoriesRequest(
            Long version,
            @NotNull(message = "Передайте список підписантів (можна порожній).")
            @Size(max = ReportSignatorySet.MAX_SIGNATORIES, message = "Не більше 10 підписантів.")
            List<@Valid @NotNull SignatoryDto> signatories) {
    }
}
