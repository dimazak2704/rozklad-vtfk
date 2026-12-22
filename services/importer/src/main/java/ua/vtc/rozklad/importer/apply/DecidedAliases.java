package ua.vtc.rozklad.importer.apply;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import ua.vtc.rozklad.importer.normalize.EntityType;
import ua.vtc.rozklad.importer.normalize.MappingDecision;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine.NormalizationResult;
import ua.vtc.rozklad.importer.normalize.Resolution;
import ua.vtc.rozklad.importer.text.TextNormalizer;

/** File spellings the admin asked to remember ({@code addAlias}) as aliases of the catalog entries he mapped them to. */
public final class DecidedAliases {

    private DecidedAliases() {
    }

    /** @param taken keys ({@link #key}) of the aliases the request already has; the new ones are added */
    public static List<CoreImportPayloads.Alias> of(NormalizationResult normalization, CatalogKeys keys, Set<String> taken) {
        List<CoreImportPayloads.Alias> aliases = new ArrayList<>();
        for (MappingDecision decision : normalization.resolutions().stream().map(Resolution::decision)
                .filter(Objects::nonNull).toList()) {
            if (decision.addAlias() && decision.mapsToExisting() && decision.type().supportsAliases()) {
                String target = keys.key(decision.type(), decision.raw(), "shortName");
                String key = key(decision.type(), decision.raw());
                // псевдонім, що збігається з короткою назвою, нічого не дає
                if (!key.equals(key(decision.type(), target)) && taken.add(key)) {
                    aliases.add(new CoreImportPayloads.Alias(decision.type().name(), decision.raw(), target));
                }
            }
        }
        return aliases;
    }

    /** Spellings with one key are one alias; teachers and disciplines never clash. */
    public static String key(EntityType type, String alias) {
        return type == EntityType.TEACHER ? "T:" + TextNormalizer.key(alias) : "D:" + TextNormalizer.abbreviationKey(alias);
    }
}
