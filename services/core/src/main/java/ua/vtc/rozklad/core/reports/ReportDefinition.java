package ua.vtc.rozklad.core.reports;

import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * A catalogue entry: what a {@link ReportBuilder} makes and how it is asked for.
 *
 * @param kind        stable code ({@code group-roster})
 * @param title       Ukrainian name for lists and file names («Список групи»)
 * @param description one Ukrainian sentence for the catalogue card
 * @param scope       what one report is about (access rule)
 * @param formats     formats it can be downloaded in, in menu order
 * @param params      parameters in form order
 * @param channels    API families that list and build it
 * @param async       {@code true}: always a background job (202); {@code false}: built while the request waits
 *                    (200 with the file), small reports only
 * @param pdfSource   the office format the PDF is converted from ({@code DOCX} or {@code XLSX})
 */
public record ReportDefinition(ReportKind kind, String title, String description, ReportScope scope,
                               List<ReportFormat> formats, List<ReportParam> params, Set<ReportChannel> channels,
                               boolean async, ReportFormat pdfSource) {

    public ReportDefinition {
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(scope, "scope");
        Objects.requireNonNull(pdfSource, "pdfSource");
        if (title == null || title.isBlank() || description == null || description.isBlank()) {
            throw new IllegalArgumentException("A report needs a title and a description: " + kind);
        }
        formats = List.copyOf(formats);
        params = List.copyOf(params);
        channels = Set.copyOf(channels);
        if (formats.isEmpty() || new HashSet<>(formats).size() != formats.size()) {
            throw new IllegalArgumentException("A report needs distinct formats: " + kind);
        }
        if (channels.isEmpty()) {
            throw new IllegalArgumentException("A report needs at least one channel: " + kind);
        }
        if (params.stream().map(ReportParam::name).distinct().count() != params.size()) {
            throw new IllegalArgumentException("Parameter names repeat in " + kind);
        }
        if (pdfSource == ReportFormat.PDF) {
            throw new IllegalArgumentException("A PDF is converted from DOCX or XLSX: " + kind);
        }
        if (formats.contains(ReportFormat.PDF) && !formats.contains(pdfSource)) {
            throw new IllegalArgumentException("The PDF source format must be one of the formats: " + kind);
        }
        if (channels.contains(ReportChannel.STUDENT) && scope != ReportScope.STUDENT) {
            throw new IllegalArgumentException("Students get only documents about themselves: " + kind);
        }
    }

    /** Every channel. */
    public static Set<ReportChannel> allChannels() {
        return EnumSet.allOf(ReportChannel.class);
    }

    public boolean supports(ReportFormat format) {
        return formats.contains(format);
    }

    public boolean availableIn(ReportChannel channel) {
        return channels.contains(channel);
    }
}
