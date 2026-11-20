package ua.vtc.rozklad.core.journal.internal;

/**
 * What a column sync did, summed over the synced groups.
 *
 * @param groups            groups synced
 * @param gradebooksCreated gradebooks created for disciplines that had none
 * @param inserted          new LESSON columns
 * @param relinked          columns linked to another lesson or with a new snapshot (data kept)
 * @param moved             columns moved with their data to another slot (SWAP, a moved pair)
 * @param orphaned          columns whose pair is gone but which hold entries
 * @param deleted           columns whose pair is gone and which were empty
 */
public record SyncSummary(int groups, int gradebooksCreated, int inserted, int relinked, int moved, int orphaned,
                          int deleted) {

    public static final SyncSummary NONE = new SyncSummary(0, 0, 0, 0, 0, 0, 0);

    public SyncSummary plus(SyncSummary other) {
        return new SyncSummary(groups + other.groups, gradebooksCreated + other.gradebooksCreated,
                inserted + other.inserted, relinked + other.relinked, moved + other.moved,
                orphaned + other.orphaned, deleted + other.deleted);
    }
}
