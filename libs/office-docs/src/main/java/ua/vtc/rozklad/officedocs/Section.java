package ua.vtc.rozklad.officedocs;

import java.util.List;
import java.util.Objects;

/**
 * A part of a document. XLSX writes each section as its own sheet named after the section (made safe and cut to
 * 31 characters); DOCX starts each section after the first on a new page.
 */
public record Section(String name, List<Block> blocks) {

    public Section {
        name = Texts.required(name, "A section name");
        Objects.requireNonNull(blocks, "blocks");
        blocks = List.copyOf(blocks);
    }

    /** The first table of the section, if any (its header is frozen and repeated in XLSX). */
    public Table firstTable() {
        return blocks.stream().filter(Table.class::isInstance).map(Table.class::cast).findFirst().orElse(null);
    }

    /** Data rows of all tables of the section. */
    public int rowCount() {
        return blocks.stream().filter(Table.class::isInstance).mapToInt(block -> ((Table) block).rows().size()).sum();
    }
}
