/**
 * ONE record per match id, for the hot path's scans of cached match records:
 * in `statusline.ts`, the live list (`scanLive`, which the statusline, the
 * hook, `vibe` and `ambient --json` read) and the fixtures behind the countdown
 * and the syncing line (`sealFixtures`, and an extra team's `teamSchedule`); in
 * `ambient.ts`, the record of play's finished list (`finishedFromCache`). The
 * refresher never makes two records of one id (the provider's parser omits a
 * second, the live slice is replaced whole, the record of play keeps one entry
 * an id); a cache file written by hand, or damaged, can hold two (a writer that
 * carries its lists asks this rule of them, {@link onePerId}), and a reader that kept
 * every copy (or the first, or the last) let one file say two things of one
 * match: two records of one match, reordered between two readings, played its
 * goal moment again and again.
 *
 * The rule. A scan offers every record it EXAMINES that names an id
 * ({@link namedId}) to {@link IdCopies.repeats}, before it skips, tests or
 * seals it. The first record of an id is the scan's to read as before; a later
 * one is compared with the first ({@link sameRecord}: as values, never by
 * whether either seals) and read no further: never sealed, no place among the
 * sealed. After the scan, an id whose records are not all the same record is
 * SPLIT: none of its records is listed ({@link IdCopies.isSplit}), and a list
 * that says whether it is whole is not ({@link IdCopies.splitRead}) unless
 * every record of it was one the scan skipped unread (an extra team's reader,
 * another club's match).
 * The record kept stands where its first copy stood, so the answer does not
 * depend on the records' order.
 *
 * The cost. A scan with no repeat pays one map entry a record and no
 * comparison. A comparison runs only on a repeat, and no more for an id once
 * it is split: a comparison stops at the first difference, and while the
 * copies of an id compare equal each is as large as the first, so the work is
 * bounded by the records examined, not by their square. A pair is compared once
 * a command ({@link compared}, the memo): a later scan of the same snapshot
 * (`ambient --json` makes three) asks the answer the first scan found. On a
 * snapshot with a repeated id the comparison reads every key of its copies (to
 * the first difference), `events` included, which the hot path's seal does
 * not read. With no repeat, a fixture scan reads the ids of all it examines (512
 * at most) and seals no more than its 64; the live and the finished scans read
 * no more than before. An extra team's reader still compares the copies of
 * another club's match, even though it reads none of them: bounded, like every
 * comparison, by the records examined.
 */

/** The id a cached record names: its `id` when that is a string (the seal reads no other id), else none. */
export function namedId(record: unknown): string | undefined {
  if (!record || typeof record !== 'object') return undefined;
  const id = (record as { id?: unknown }).id;
  return typeof id === 'string' ? id : undefined;
}

/**
 * How deep {@link sameRecord} reads: a record is level 1, an object or array
 * inside it level 2, and so on. A cached match is a few levels deep; a record
 * holding an object or array past this level is not the same as any record,
 * itself included, so a file nested to any depth costs a bounded walk and
 * never a stack overflow.
 */
export const MAX_SAME_DEPTH = 64;

/**
 * Whether two cached records of one match id are the same record, compared
 * as VALUES: a number, a string or a boolean by `===` (so `Infinity`, which a
 * cache file's `1e400` parses to, is not the `null` JSON would write for it);
 * `null` only as `null`; an array by its length and its elements in order; a
 * plain object (its prototype `Object.prototype`, or none) by the same set of
 * own keys, in any order, and the same value under each. Anything else
 * (`undefined`, a function, any other object) is the same as nothing, and so
 * is an object or array past {@link MAX_SAME_DEPTH}: the id is then split.
 * Never throws. The plugin's `sameRow` (`packages/plugin/hooks/register.tsx`)
 * keeps its JSON-text form: it compares rows the CLI wrote as JSON, which hold
 * no number JSON cannot write.
 */
export function sameRecord(a: unknown, b: unknown): boolean {
  return sameAt(a, b, 1);
}

/** {@link sameRecord} for two values at `level` (the record's own being 1). */
function sameAt(a: unknown, b: unknown, level: number): boolean {
  if (a === null || b === null) return a === b;
  const kind = typeof a;
  if (kind === 'number' || kind === 'string' || kind === 'boolean') return a === b;
  if (kind !== 'object' || typeof b !== 'object' || level > MAX_SAME_DEPTH) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameAt(a[i], b[i], level + 1)) return false;
    return true;
  }
  if (Array.isArray(b) || !isPlain(a as object) || !isPlain(b as object)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const k of keys) {
    if (!Object.hasOwn(y, k) || !sameAt(x[k], y[k], level + 1)) return false;
  }
  return true;
}

/** Whether an object is plain: what `JSON.parse` makes (its prototype `Object.prototype`, or none). */
function isPlain(o: object): boolean {
  const proto = Object.getPrototypeOf(o);
  return proto === Object.prototype || proto === null;
}

/**
 * The answers {@link sameRecord} has given in this process, keyed by the first
 * record and then the later one. A parsed cache record is never written after
 * it is read, so an answer holds as long as both records live (weak keys: a
 * record nobody holds takes its answers with it). One CLI process is one
 * command, so a pair is compared once a command however many readers scan the
 * snapshot (`ambient --json` scans it three times: the line, the hook's block,
 * the view's list). A test that changes a record between two scans must build
 * a new object.
 */
const compared = new WeakMap<object, WeakMap<object, boolean>>();

/** {@link sameRecord} for a later record against the first, asked once a pair of objects ({@link compared}). */
function sameRecordOnce(first: unknown, later: unknown): boolean {
  if (first === null || typeof first !== 'object' || later === null || typeof later !== 'object') return sameRecord(first, later);
  let answers = compared.get(first);
  if (answers === undefined) {
    answers = new WeakMap<object, boolean>();
    compared.set(first, answers);
  }
  const known = answers.get(later);
  if (known !== undefined) return known;
  const same = sameRecord(first, later);
  answers.set(later, same);
  return same;
}

/**
 * A whole list by the rule, for a writer that carries it (`carry.ts`): the records in the file's order, equal records of an id one,
 * where the first stood, and none of an id whose records differ (`split`: there
 * was one). A record that names no id is kept as it is. Every record is read,
 * unlike a hot-path scan's: a list cut or filtered later must hold no record
 * whose other copy was never compared.
 */
export function onePerId(list: readonly unknown[], idOf: (record: unknown) => string | undefined = namedId): { records: unknown[]; split: boolean } {
  const copies = new IdCopies();
  const first = list.filter((rec) => {
    const id = idOf(rec);
    return id === undefined || !copies.repeats(id, rec, false);
  });
  if (!copies.anySplit) return { records: first, split: false };
  const kept = first.filter((rec) => {
    const id = idOf(rec);
    return id === undefined || !copies.isSplit(id);
  });
  return { records: kept, split: true };
}

/** What one scan has read of one id: its first record, and whether it is split. */
interface Copies {
  readonly first: unknown;
  /** Some record of the id was one the scan did not skip unread. */
  read: boolean;
  /** Its records are not all the same record. */
  split: boolean;
}

/** The ids one scan's examined records named, and which of them are split (see the module's header). */
export class IdCopies {
  /** Each id named, in the order named, with its first record. */
  private readonly ids = new Map<string, Copies>();
  /** The split ids' entries: none until an id is split. */
  private splitIds: Copies[] | undefined;

  /**
   * Offers an examined record that names `id`. The first record of an id
   * answers false: the scan reads it as before. A later one is compared with
   * the first and answers true: the scan reads it no further. `skipped`: the
   * scan skips this record unread (an extra team's reader, another club's
   * match).
   */
  repeats(id: string, record: unknown, skipped: boolean): boolean {
    const seen = this.ids.get(id);
    if (seen === undefined) {
      this.ids.set(id, { first: record, read: !skipped, split: false });
      return false;
    }
    if (!skipped) seen.read = true;
    if (!seen.split && !sameRecordOnce(seen.first, record)) {
      seen.split = true;
      if (this.splitIds === undefined) this.splitIds = [seen];
      else this.splitIds.push(seen);
    }
    return true;
  }

  /** Whether some id is split. */
  get anySplit(): boolean {
    return this.splitIds !== undefined;
  }

  /** Whether `id` is split: none of its records is listed. */
  isSplit(id: string): boolean {
    return this.ids.get(id)?.split === true;
  }

  /** Whether a split id makes the list not whole: some record of it was not skipped unread. */
  get splitRead(): boolean {
    return this.splitIds?.some((c) => c.read) === true;
  }
}
