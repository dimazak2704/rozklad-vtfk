package ua.vtc.rozklad.officedocs;

import java.util.Locale;
import java.util.Objects;
import java.util.regex.Pattern;

/** Background colour of a cell as an RGB hex string without «#», for example {@code FFF2CC}. */
public record Fill(String rgb) {

    // before the constants: they are validated against it while the class initialises
    private static final Pattern HEX = Pattern.compile("[0-9A-Fa-f]{6}");

    public static final Fill LIGHT_GREY = new Fill("F2F2F2");
    public static final Fill GREY = new Fill("D9D9D9");
    public static final Fill YELLOW = new Fill("FFF2CC");
    public static final Fill RED = new Fill("FADBD8");
    public static final Fill GREEN = new Fill("E2EFDA");
    public static final Fill BLUE = new Fill("DDEBF7");


    public Fill {
        Objects.requireNonNull(rgb, "rgb");
        if (!HEX.matcher(rgb).matches()) {
            throw new IllegalArgumentException("A fill is six hex digits, for example FFF2CC: " + rgb);
        }
        rgb = rgb.toUpperCase(Locale.ROOT);
    }

    /** The three colour bytes (red, green, blue). */
    public byte[] bytes() {
        return new byte[] {
                (byte) Integer.parseInt(rgb.substring(0, 2), 16),
                (byte) Integer.parseInt(rgb.substring(2, 4), 16),
                (byte) Integer.parseInt(rgb.substring(4, 6), 16)};
    }
}
