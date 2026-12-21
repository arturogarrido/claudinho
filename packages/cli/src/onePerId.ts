/**
 * ONE record per match id, for the hot path's two scans of cached match
 * records: the live list (`liveRecordsFromCache`, `statusline.ts`, which the
 * statusline, the hook, `vibe` and `ambient --json` read) and the record of
 * play's finished list (`finishedFromCache`, `ambient.ts`). The refresher never
 * writes two records of one id (the provider's parser omits a second, the live
 * slice is replaced whole, the record of play keeps one entry an id); a cache
 * file written by hand, or damaged, can, and a reader that kept every copy (or
 * the first) let one file say two things of one match: two records of one
 * match, reordered between two readings, played its goal moment again and
 * again.
 *
 * The rule. A scan offers every record it EXAMINES that names an id
 * ({@link namedId}) to {@link IdCopies.repeats}, before it skips, tests or
 * seals it. The first record of an id is the scan's to read as before; a later
 * one is compared with the first ({@link sameRecord}) and read no further:
 * never sealed, no place among the sealed. After the scan, an id whose records
 * are not all the same record is SPLIT: none of its records is listed
 * ({@link IdCopies.isSplit}), and the list is not whole
 * ({@link IdCopies.splitRead}) unless every record of it was one the scan
 * skipped unread (an extra team's reader, another club's match). The record
 * kept stands where its first copy stood, so the answer does not depend on the
 * records' order.
 *
 * The cost. A scan with no repeat pays one map entry a record and no
 * comparison. A comparison runs only on a repeat, and no more for an id once
 * it is split: while the copies of an id compare equal, each is as long as the
 * first, so the work is bounded by the records examined, not by their square.
 */

/** The id a cached record names: its `id` when that is a string (the seal reads no other id), else none. */
export function namedId(record: unknown): string | undefined {
  if (!record || typeof record !== 'object') return undefined;
  const id = (record as { id?: unknown }).id;
  return typeof id === 'string' ? id : undefined;
}

/**
 * Whether two cached records of one match id are the same record: equal as
 * JSON values, the keys of every object compared in sorted order (key order
 * never matters; arrays keep their order; a key present on one and absent on
 * the other differs). A record JSON cannot write (one nested past the
 * runtime's depth) is not the same: the id is then split. The plugin's
 * `sameRow` (`packages/plugin/hooks/register.tsx`) is the same comparison.
 */
export function sameRecord(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a, sortedKeys) === JSON.stringify(b, sortedKeys);
  } catch {
    return false;
  }
}

/** {@link sameRecord}'s replacer: an object with its keys in sorted order; any other value (an array included) as it is. */
function sortedKeys(_key: string, v: unknown): unknown {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = v as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(o)
      .sort()
      .map((k) => [k, o[k]]),
  );
}

/** The ids one scan's examined records named, and which of them are split (see the module's header). */
export class IdCopies {
  /** The first record of each id named, in the order named. */
  private readonly first = new Map<string, unknown>();
  /** The ids whose records are not all the same record. */
  private readonly split = new Set<string>();
  /** The ids some record of which the scan did not skip unread. */
  private readonly unskipped = new Set<string>();

  /**
   * Offers an examined record that names `id`. The first record of an id
   * answers false: the scan reads it as before. A later one is compared with
   * the first and answers true: the scan reads it no further. `skipped`: the
   * scan skips this record unread (an extra team's reader, another club's
   * match).
   */
  repeats(id: string, record: unknown, skipped: boolean): boolean {
    if (!skipped) this.unskipped.add(id);
    if (!this.first.has(id)) {
      this.first.set(id, record);
      return false;
    }
    if (!this.split.has(id) && !sameRecord(this.first.get(id), record)) this.split.add(id);
    return true;
  }

  /** Whether some id is split. */
  get anySplit(): boolean {
    return this.split.size > 0;
  }

  /** Whether `id` is split: none of its records is listed. */
  isSplit(id: string): boolean {
    return this.split.has(id);
  }

  /** Whether a split id makes the list not whole: some record of it was not skipped unread. */
  get splitRead(): boolean {
    for (const id of this.split) if (this.unskipped.has(id)) return true;
    return false;
  }

  /** Every id an examined record named, kept or refused. */
  named(): ReadonlySet<string> {
    return new Set(this.first.keys());
  }
}
