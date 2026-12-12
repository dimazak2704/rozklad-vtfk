/** Офлайн-відмітка присутності: черга дій, знімки пари, надсилання, власник даних (DEC-19). */
export {
  coalesce,
  intendedMarkCode,
  isDue,
  isExpired,
  opKey,
  OP_TTL_MS,
  retryLater,
  settle,
  SNAPSHOT_TTL_MS,
  type QueuedOp,
  type QueuedOpState,
  type RollCallChange,
} from './coalesce';
export { offlineDb, setOfflineDbForTests, createMemoryDb, createIndexedDb, type OfflineDb } from './db';
export { flushQueue, isFlushing, type FlushDeps, type FlushReport } from './flush';
export { dropOp, enqueue, listOps, purgeExpired, subscribeQueue, updateOp } from './queue';
export { bindOfflineOwner, watchSessionEnd, wipeOfflineData, wipeOfflineSnapshots } from './session';
export { loadSnapshot, purgeSnapshots, saveSnapshot, type Snapshot } from './snapshot';
