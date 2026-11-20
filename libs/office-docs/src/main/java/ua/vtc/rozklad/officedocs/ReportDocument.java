package ua.vtc.rozklad.officedocs;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * A report as a format-neutral model: document title (file metadata), A4 page setup, one or more sections of
 * blocks, an optional watermark and an optional legend. The same model goes to {@link DocxReportWriter} and
 * {@link XlsxReportWriter}.
 *
 * <pre>{@code
 * ReportDocument document = ReportDocument.builder("Список групи 4КІ1")
 *         .title(Title.of("СПИСОК СТУДЕНТІВ ГРУПИ 4КІ1", "станом на 01.09.2026"))
 *         .keyValues(KeyValueHeader.of("Куратор", "О. Петренко"))
 *         .table(Table.builder()
 *                 .column(Column.number("№", 10))
 *                 .column(Column.text("Прізвище, ім'я", 90))
 *                 .row(1, "Бондаренко Олена")
 *                 .build())
 *         .signatures(Signatures.of("Куратор групи", "О. Петренко"))
 *         .build();
 * }</pre>
 */
public record ReportDocument(String title, PageSetup page, List<Section> sections, Watermark watermark,
                             List<LegendEntry> legend) {

    public ReportDocument {
        title = Texts.required(title, "A document title");
        Objects.requireNonNull(page, "page");
        Objects.requireNonNull(sections, "sections");
        Objects.requireNonNull(legend, "legend");
        if (sections.isEmpty()) {
            throw new IllegalArgumentException("A document needs at least one section");
        }
        sections = List.copyOf(sections);
        legend = List.copyOf(legend);
    }

    /** A builder whose first section is named after the document title. */
    public static Builder builder(String title) {
        return new Builder(title);
    }

    public boolean hasWatermark() {
        return watermark != null;
    }

    /** Data rows of all tables of all sections. */
    public int rowCount() {
        return sections.stream().mapToInt(Section::rowCount).sum();
    }

    /** Adds blocks to the current section; {@link #section(String)} starts the next one. */
    public static final class Builder {

        private final String title;
        private PageSetup page = PageSetup.a4Portrait();
        private Watermark watermark;
        private final List<LegendEntry> legend = new ArrayList<>();
        private final List<Section> sections = new ArrayList<>();
        private String sectionName;
        private List<Block> blocks = new ArrayList<>();

        private Builder(String title) {
            this.title = Texts.required(title, "A document title");
            this.sectionName = this.title;
        }

        public Builder page(PageSetup setup) {
            this.page = Objects.requireNonNull(setup, "page");
            return this;
        }

        public Builder landscape() {
            return page(PageSetup.a4Landscape());
        }

        public Builder watermark(Watermark mark) {
            this.watermark = mark;
            return this;
        }

        /** Marks the document as a draft («ЧЕРНЕТКА»). */
        public Builder draft() {
            return watermark(Watermark.DRAFT);
        }

        public Builder legend(LegendEntry entry) {
            legend.add(Objects.requireNonNull(entry, "entry"));
            return this;
        }

        /**
         * Starts a new section (an XLSX sheet, a new DOCX page). When nothing was added yet the first section is
         * renamed instead.
         */
        public Builder section(String name) {
            if (sections.isEmpty() && blocks.isEmpty()) {
                sectionName = name;
                return this;
            }
            closeSection();
            sectionName = name;
            blocks = new ArrayList<>();
            return this;
        }

        public Builder block(Block block) {
            blocks.add(Objects.requireNonNull(block, "block"));
            return this;
        }

        public Builder title(Title block) {
            return block(block);
        }

        public Builder keyValues(KeyValueHeader block) {
            return block(block);
        }

        public Builder table(Table block) {
            return block(block);
        }

        public Builder paragraph(Paragraph block) {
            return block(block);
        }

        public Builder paragraph(String text) {
            return block(Paragraph.of(text));
        }

        public Builder signatures(Signatures block) {
            return block(block);
        }

        public Builder pageBreak() {
            return block(PageBreak.INSTANCE);
        }

        public ReportDocument build() {
            List<Section> all = new ArrayList<>(sections);
            all.add(new Section(sectionName, blocks));
            return new ReportDocument(title, page, all, watermark, legend);
        }

        private void closeSection() {
            sections.add(new Section(sectionName, blocks));
        }
    }
}
