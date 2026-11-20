package ua.vtc.rozklad.core.assist;

/**
 * How an AI purpose answers right now ({@code GET /api/capabilities}, ROADMAP §5.7): {@code LIVE} through the real
 * provider, {@code DEMO} with the importer's deterministic sample answers (no key on the stand, labelled «Демо-ШІ»),
 * {@code OFF} when the purpose is switched off or the importer has no provider.
 */
public enum AssistMode {
    LIVE, DEMO, OFF
}
