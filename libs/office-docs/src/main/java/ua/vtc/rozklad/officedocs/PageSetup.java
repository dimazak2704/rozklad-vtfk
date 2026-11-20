package ua.vtc.rozklad.officedocs;

import java.util.Objects;

/**
 * A4 page: orientation and margins in millimetres. The defaults follow the usual Ukrainian office layout
 * (left 30 mm for binding, right 10 mm, top and bottom 20 mm); landscape keeps the binding margin small
 * because wide tables need the room.
 */
public record PageSetup(Orientation orientation, double marginTopMm, double marginRightMm, double marginBottomMm,
                        double marginLeftMm) {

    /** A4 width in millimetres (portrait). */
    public static final double A4_WIDTH_MM = 210;
    /** A4 height in millimetres (portrait). */
    public static final double A4_HEIGHT_MM = 297;
    private static final double MAX_MARGIN_MM = 60;

    public PageSetup {
        Objects.requireNonNull(orientation, "orientation");
        margin("top", marginTopMm);
        margin("right", marginRightMm);
        margin("bottom", marginBottomMm);
        margin("left", marginLeftMm);
    }

    public static PageSetup a4Portrait() {
        return new PageSetup(Orientation.PORTRAIT, 20, 10, 20, 30);
    }

    public static PageSetup a4Landscape() {
        return new PageSetup(Orientation.LANDSCAPE, 20, 10, 15, 20);
    }

    public boolean landscape() {
        return orientation == Orientation.LANDSCAPE;
    }

    /** Page width for the orientation, in millimetres. */
    public double pageWidthMm() {
        return landscape() ? A4_HEIGHT_MM : A4_WIDTH_MM;
    }

    /** Page height for the orientation, in millimetres. */
    public double pageHeightMm() {
        return landscape() ? A4_WIDTH_MM : A4_HEIGHT_MM;
    }

    /** Width between the left and right margins, in millimetres. */
    public double contentWidthMm() {
        return pageWidthMm() - marginLeftMm - marginRightMm;
    }

    private static void margin(String name, double value) {
        if (!(value >= 0 && value <= MAX_MARGIN_MM)) {
            throw new IllegalArgumentException("The " + name + " margin must be 0.." + MAX_MARGIN_MM + " mm: " + value);
        }
    }
}
