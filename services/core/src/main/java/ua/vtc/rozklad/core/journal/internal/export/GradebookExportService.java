package ua.vtc.rozklad.core.journal.internal.export;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookSummaryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService.GradebookRead;
import ua.vtc.rozklad.core.journal.internal.JournalProblems;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * The gradebook exports (J-07): one gradebook as XLSX, archival DOCX or PDF, and every gradebook of a group the
 * caller may export as one XLSX (a sheet per discipline; the read-only «вивантажити у Sheets» path).
 * <ul>
 *   <li>One gradebook: whoever may read it ({@link GradebookReadService#read}: owner, substitute with its own
 *       columns, curator, viewer, admin) gets what that read shows. The ETag is the read's ({@code "r<revision>-…"}),
 *       so {@code If-None-Match} answers 304 before anything is rendered.</li>
 *   <li>A group: ADMIN and the group's curator get every gradebook of the semester; another teacher only the
 *       gradebooks they own (not the ones they substitute in or only view); with none of those 403
 *       {@code JOURNAL_NOT_OWNER}. An unknown group or semester is 404; a group without gradebooks 404
 *       {@code GRADEBOOKS_NOT_FOUND}. The ETag is a hash of the reads' ETags; a match skips the rendering.</li>
 * </ul>
 * Statements: the read's budget per gradebook plus the semester's title; a group adds its list and the group.
 * The data is gathered in one read-only transaction (one connection, shared lookups); the rendering and the PDF
 * conversion run after it, so no database connection waits while the converter works.
 */
@Service
public class GradebookExportService {

    private static final Pattern UNSAFE = Pattern.compile("[\\\\/:*?\"<>|\\p{Cntrl}]+");
    private static final Pattern SPACES = Pattern.compile("\\s+");

    private final GradebookReadService reads;
    private final CalendarQueries calendar;
    private final CatalogQueries catalog;
    private final CurrentUserService currentUser;
    private final GradebookPdfConverter pdf;
    private final Clock clock;
    private final TransactionTemplate readOnly;

    @SuppressWarnings("java:S107") // вивантаження збирає дані з журналу, календаря, каталогу й конвертера
    public GradebookExportService(GradebookReadService reads, CalendarQueries calendar, CatalogQueries catalog,
                                  CurrentUserService currentUser, GradebookPdfConverter pdf, Clock clock,
                                  PlatformTransactionManager transactions) {
        this.reads = reads;
        this.calendar = calendar;
        this.catalog = catalog;
        this.currentUser = currentUser;
        this.pdf = pdf;
        this.clock = clock;
        this.readOnly = new TransactionTemplate(transactions);
        this.readOnly.setReadOnly(true);
    }

    /** The formats of one gradebook. */
    public enum Format {
        XLSX("xlsx", GradebookXlsx.MEDIA_TYPE),
        DOCX("docx", GradebookPrintDocument.MEDIA_TYPE),
        PDF("pdf", "application/pdf");

        private final String extension;
        private final String mediaType;

        Format(String extension, String mediaType) {
            this.extension = extension;
            this.mediaType = mediaType;
        }

        public String extension() {
            return extension;
        }

        public String mediaType() {
            return mediaType;
        }
    }

    /**
     * A file to send, or only its ETag ({@code content} null: 304).
     *
     * @param fileName a name safe on every system, with the extension
     */
    public record ExportFile(String fileName, String mediaType, byte[] content, String etag) {

        public boolean notModified() {
            return content == null;
        }
    }

    /**
     * One gradebook in the format.
     *
     * @throws org.springframework.web.ErrorResponseException 403/404 as the gradebook read; for PDF 503
     *         {@code CONVERTER_UNAVAILABLE}, 502 {@code CONVERSION_FAILED}; 422 {@code EXPORT_TOO_LARGE}
     */
    public ExportFile gradebook(UUID gradebookId, Format format, String ifNoneMatch) {
        Gathered data = readOnly.execute(status -> {
            GradebookRead read = reads.read(gradebookId, ifNoneMatch, GradebookReadService.RANGE_ALL);
            return read.body() == null ? new Gathered(read.etag(), List.of(), null)
                    : new Gathered(read.etag(), List.of(read.body()),
                    semesterTitle(read.body().gradebook().semesterId()));
        });
        if (data.gradebooks().isEmpty()) {
            return new ExportFile(null, format.mediaType(), null, data.etag());
        }
        GradebookDto gradebook = data.gradebooks().getFirst();
        LocalDateTime now = now();
        GradebookSheet sheet = GradebookSheet.of(gradebook, data.semester(), now);
        byte[] content = switch (format) {
            case XLSX -> GradebookXlsx.render(List.of(sheet), GradebookSheet.DATE_TIME.format(now));
            case DOCX -> GradebookPrintDocument.docx(sheet);
            case PDF -> pdf.toPdf(requireSize(GradebookPrintDocument.docx(sheet)));
        };
        String name = gradebook.gradebook().group().code() + " " + GradebookSheet.sheetName(gradebook);
        return new ExportFile(fileName(name, format.extension()), format.mediaType(), requireSize(content),
                data.etag());
    }

    /**
     * Every gradebook of the group the caller may export, as one XLSX.
     *
     * @param semesterId null: the active semester
     */
    public ExportFile group(UUID groupId, UUID semesterId, String ifNoneMatch) {
        GroupData data = readOnly.execute(status -> gather(groupId, semesterId));
        String etag = data.gathered().etag();
        if (ifNoneMatch != null && matches(ifNoneMatch, etag)) {
            return new ExportFile(null, Format.XLSX.mediaType(), null, etag);
        }
        LocalDateTime now = now();
        String semesterTitle = data.gathered().semester();
        List<GradebookSheet> sheets = data.gathered().gradebooks().stream()
                .map(gradebook -> GradebookSheet.of(gradebook, semesterTitle, now)).toList();
        byte[] content = GradebookXlsx.render(sheets, GradebookSheet.DATE_TIME.format(now));
        String name = data.groupCode() + " журнали" + (semesterTitle == null ? "" : " " + semesterTitle);
        return new ExportFile(fileName(name, Format.XLSX.extension()), Format.XLSX.mediaType(),
                requireSize(content), etag);
    }

    /** The group's gradebooks the caller may export, read in the caller's transaction, with their ETag. */
    private GroupData gather(UUID groupId, UUID semesterId) {
        Optional<SemesterInfo> semester = semesterId == null ? calendar.activeSemester()
                : Optional.of(calendar.semester(semesterId)
                .orElseThrow(() -> NotFoundException.of("Семестр", semesterId)));
        GroupInfo group = catalog.group(groupId).orElseThrow(() -> NotFoundException.of("Група", groupId));
        // 403 JOURNAL_NOT_OWNER для викладача, який не викладає в групі й не курує її
        List<GradebookSummaryDto> listed = reads.ofGroup(groupId, semester.map(SemesterInfo::id).orElse(null));
        if (listed.isEmpty()) {
            throw ExportProblems.noGradebooks();
        }
        boolean admin = currentUser.require().isAdmin();
        Optional<UUID> teacher = currentUser.currentTeacher().map(TeacherRef::id);
        boolean curator = teacher.isPresent() && teacher.get().equals(group.curatorTeacherId());
        List<GradebookSummaryDto> selected = admin || curator ? listed
                : listed.stream().filter(found -> found.role() == GradebookRole.OWNER).toList();
        if (selected.isEmpty()) {
            throw JournalProblems.notOwner(ExportProblems.NOT_OWN_DETAIL);
        }

        List<GradebookDto> gradebooks = new ArrayList<>(selected.size());
        List<String> etags = new ArrayList<>(selected.size());
        for (GradebookSummaryDto summary : selected) {
            GradebookRead read = reads.read(summary.id(), null, GradebookReadService.RANGE_ALL);
            gradebooks.add(read.body());
            etags.add(read.etag());
        }
        String etag = "\"g-" + sha256(String.join("|", etags)).substring(0, 24) + "\"";
        return new GroupData(new Gathered(etag, gradebooks, semester.map(GradebookExportService::title)
                .orElse(null)), group.code());
    }

    /** What one transaction read: the ETag, the gradebooks (none: not modified) and the semester's title. */
    private record Gathered(String etag, List<GradebookDto> gradebooks, String semester) {
    }

    private record GroupData(Gathered gathered, String groupCode) {
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), TimeConfig.KYIV).withSecond(0).withNano(0);
    }

    private String semesterTitle(UUID semesterId) {
        return semesterId == null ? null : calendar.semester(semesterId).map(GradebookExportService::title)
                .orElse(null);
    }

    /** «1 семестр 2026/2027», or the semester's name when it has no academic year. */
    static String title(SemesterInfo semester) {
        if (semester.name() != null && !semester.name().isBlank()) {
            return semester.academicYear() == null || semester.name().contains(semester.academicYear())
                    ? semester.name().strip() : semester.name().strip() + " " + semester.academicYear();
        }
        return semester.number() + " семестр" + (semester.academicYear() == null ? "" : " "
                + semester.academicYear());
    }

    /** A download name safe on every system: no path or reserved characters, single spaces, ≤ 150 characters. */
    static String fileName(String base, String extension) {
        String safe = SPACES.matcher(UNSAFE.matcher(base).replaceAll(" ")).replaceAll(" ").strip();
        while (safe.startsWith(".")) {
            safe = safe.substring(1).strip();
        }
        if (safe.length() > 150) {
            safe = safe.substring(0, 150).strip();
        }
        return (safe.isEmpty() ? "journal" : safe) + "." + extension;
    }

    /** {@code If-None-Match}: a list of tags or {@code *}; a weak tag matches too. */
    static boolean matches(String ifNoneMatch, String etag) {
        return Stream.of(ifNoneMatch.split(",")).map(String::strip)
                .map(tag -> tag.startsWith("W/") ? tag.substring(2) : tag)
                .anyMatch(tag -> tag.equals("*") || tag.equals(etag));
    }

    private static byte[] requireSize(byte[] content) {
        if (content.length > ExportProblems.MAX_BYTES) {
            throw ExportProblems.tooLarge();
        }
        return content;
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
