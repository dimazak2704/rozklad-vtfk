package ua.vtc.rozklad.notification.preference;

/** How one kind uses one channel, before the person's own choice. */
public enum ChannelRule {
    /** The kind never goes through this channel. */
    NONE(false, false, false),
    /** Always sent through this channel; the person cannot switch it off (security notices, operational pushes). */
    ALWAYS(true, true, false),
    /** On until the person switches it off. */
    ON(true, true, true),
    /** Off until the person switches it on. */
    OFF(true, false, true);

    private final boolean used;
    private final boolean defaultOn;
    private final boolean switchable;

    ChannelRule(boolean used, boolean defaultOn, boolean switchable) {
        this.used = used;
        this.defaultOn = defaultOn;
        this.switchable = switchable;
    }

    public static ChannelRule of(boolean defaultOn, boolean switchable) {
        if (!switchable) {
            return ALWAYS;
        }
        return defaultOn ? ON : OFF;
    }

    public boolean used() {
        return used;
    }

    public boolean defaultOn() {
        return defaultOn;
    }

    public boolean switchable() {
        return switchable;
    }
}
