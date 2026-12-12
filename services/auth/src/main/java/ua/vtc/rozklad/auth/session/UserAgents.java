package ua.vtc.rozklad.auth.session;

/**
 * A coarse «browser · system» label of a {@code User-Agent} for the list of sessions. Only these two words are
 * kept (never the raw header, which together with the address fingerprints a person); an unknown agent gives
 * {@code null} and the SPA shows «Невідомий пристрій». Order matters: Edge, Opera and Samsung Internet also say
 * «Chrome», Chrome also says «Safari», Telegram's in-app browser says anything.
 */
public final class UserAgents {

    private UserAgents() {
    }

    /** @param browser e.g. {@code Chrome}, or {@code null} @param os e.g. {@code Android}, or {@code null} */
    public record Device(String browser, String os) {
    }

    public static Device parse(String userAgent) {
        if (userAgent == null || userAgent.isBlank()) {
            return new Device(null, null);
        }
        String ua = userAgent.length() > 512 ? userAgent.substring(0, 512) : userAgent;
        return new Device(browser(ua), os(ua));
    }

    static String browser(String ua) {
        if (ua.contains("Telegram")) {
            return "Telegram";
        }
        if (ua.contains("Edg/") || ua.contains("EdgA/") || ua.contains("EdgiOS/")) {
            return "Edge";
        }
        if (ua.contains("OPR/") || ua.contains("Opera")) {
            return "Opera";
        }
        if (ua.contains("SamsungBrowser/")) {
            return "Samsung Internet";
        }
        if (ua.contains("YaBrowser/")) {
            return "Yandex Browser";
        }
        if (ua.contains("Firefox/") || ua.contains("FxiOS/")) {
            return "Firefox";
        }
        if (ua.contains("Chrome/") || ua.contains("CriOS/") || ua.contains("Chromium/")) {
            return "Chrome";
        }
        if (ua.contains("Safari/") && ua.contains("Version/")) {
            return "Safari";
        }
        return null;
    }

    static String os(String ua) {
        if (ua.contains("Android")) {
            return "Android";
        }
        if (ua.contains("iPhone") || ua.contains("iPod")) {
            return "iOS";
        }
        if (ua.contains("iPad")) {
            return "iPadOS";
        }
        if (ua.contains("CrOS")) {
            return "ChromeOS";
        }
        if (ua.contains("Windows")) {
            return "Windows";
        }
        if (ua.contains("Mac OS X") || ua.contains("Macintosh")) {
            return "macOS";
        }
        if (ua.contains("Linux")) {
            return "Linux";
        }
        return null;
    }
}
