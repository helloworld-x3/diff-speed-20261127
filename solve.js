// A faster line diff whose answers are exactly makefun-diff 1.0.0's.
//
// The rule it matches: two texts are cut into lines after every "\n" (a "\r" is
// part of its line, a last line with no "\n" is a line too), the common prefix
// and then the common suffix are kept, and between them Myers's greedy search
// picks, on each diagonal, the path furthest into the old text, taking the
// deletion when a deletion and an insertion reach the same point. The patch
// lists every change run with up to 3 kept lines around it, merging runs at
// most 6 kept lines apart into one hunk, deletions before insertions.
//
// Speed comes from two places. First, every line is numbered once — equal
// lines share one number — so the search compares small integers instead of
// re-reading forty-character strings at every step. Second, the search keeps
// only one number per cell: the furthest old line reached on that diagonal
// at that depth, in a flat Int32Array per depth, and rebuilds the single
// winning script afterwards by walking those numbers back to the start. The
// reference keeps a linked list of edit components behind every path it
// tries, one fresh object per cell, so a few thousand edits mean millions of
// small objects for the collector to chase. Same search order, same
// tie-break, same script; just no strings and no objects in the hot loop.

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** How many kept lines a hunk shows around each change run. */
const CONTEXT = 3;

/** A text's lines, each carrying its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + 1);
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') {
    lines[last] = parts[last];
    return lines;
  }
  lines.length = last;
  return lines;
}

/** Number every distinct line once, in first-seen order, and return both texts' number arrays. */
function numberLines(a, b) {
  const ids = new Map();
  const aId = new Int32Array(a.length);
  const bId = new Int32Array(b.length);
  let next = 0;
  for (let i = 0; i < a.length; i++) {
    let id = ids.get(a[i]);
    if (id === undefined) {
      id = next++;
      ids.set(a[i], id);
    }
    aId[i] = id;
  }
  for (let i = 0; i < b.length; i++) {
    let id = ids.get(b[i]);
    if (id === undefined) {
      id = next++;
      ids.set(b[i], id);
    }
    bId[i] = id;
  }
  return [aId, bId];
}

/**
 * The edit script turning A into B as runs [{ kind, count }], kind one of
 * KEEP, DELETE, INSERT, in order. A and B hold line numbers, not lines.
 * Myers's greedy search on flat V rows: rows[d][k + d] is the old lines
 * consumed on diagonal k after d edits and the run of equal lines that
 * follows, or -1 where no path reaches. The script is rebuilt by walking
 * those rows back from the end.
 */
function myersRuns(A, B) {
  const N = A.length;
  const M = B.length;
  if (N === 0) return M === 0 ? [] : [{ kind: INSERT, count: M }];
  if (M === 0) return [{ kind: DELETE, count: N }];

  const rows = [];
  // Depth 0: the opening run of equal lines from (0, 0).
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[x] === B[y]) {
    x++;
    y++;
  }
  const first = new Int32Array(1);
  first[0] = x;
  rows.push(first);
  if (x === N && y === M) return [];

  let finalD = -1;
  let finalK = 0;
  const limit = N + M;
  for (let d = 1; d <= limit; d++) {
    const prev = rows[d - 1];
    const row = new Int32Array(2 * d + 1);
    row.fill(-1);
    let reached = false;
    // One cell per diagonal. The (d - 1) path on diagonal k - 1 is the
    // deletion's source, the one on k + 1 the insertion's; either may be
    // missing or out of its text. Further into the old text wins; a tie goes
    // to the deletion. The two edge diagonals take one candidate each, the
    // middle ones both, with running indexes into the previous row.
    let nx;
    let ny;
    // k = -d: only an insertion, from diagonal -d + 1 (prev index 0).
    {
      const add = prev[0];
      if (add >= 0 && add + d <= M) {
        nx = add;
        ny = nx + d;
        while (nx < N && ny < M && A[nx] === B[ny]) {
          nx++;
          ny++;
        }
        row[0] = nx;
        if (nx === N && ny === M) {
          finalD = d;
          finalK = -d;
          reached = true;
        }
      }
    }
    if (!reached) {
      let ri = 0;
      let ai = 2;
      let wi = 2;
      for (let k = -d + 2; k <= d - 2; k += 2) {
        const rem = prev[ri];
        const add = prev[ai];
        const canDelete = rem >= 0 && rem < N;
        const canInsert = add >= 0 && add - k <= M;
        if (canDelete || canInsert) {
          if (canDelete && (!canInsert || rem + 1 >= add)) nx = rem + 1;
          else nx = add;
          ny = nx - k;
          while (nx < N && ny < M && A[nx] === B[ny]) {
            nx++;
            ny++;
          }
          row[wi] = nx;
          if (nx === N && ny === M) {
            finalD = d;
            finalK = k;
            reached = true;
            break;
          }
        }
        ri += 2;
        ai += 2;
        wi += 2;
      }
    }
    if (!reached) {
      // k = d: only a deletion, from diagonal d - 1 (prev index 2d - 2).
      const rem = prev[2 * d - 2];
      if (rem >= 0 && rem < N) {
        nx = rem + 1;
        ny = nx - d;
        while (nx < N && ny < M && A[nx] === B[ny]) {
          nx++;
          ny++;
        }
        row[2 * d] = nx;
        if (nx === N && ny === M) {
          finalD = d;
          finalK = d;
          reached = true;
        }
      }
    }
    rows.push(row);
    if (reached) break;
  }
  if (finalD < 0) throw new Error('diff: the search ended without reaching both ends');

  // Walk back from the end. At each depth the stored row says which move
  // the search took there, and the move's own start point says how long the
  // run of equal lines after it was, so no line is compared twice.
  const rev = [];
  const addRun = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let d = finalD;
  let k = finalK;
  x = N;
  y = M;
  while (d > 0) {
    const prev = rows[d - 1];
    const rem = k > -d ? prev[k + d - 2] : -1;
    const add = k < d ? prev[k + d] : -1;
    const canDelete = rem >= 0 && rem < N;
    const canInsert = add >= 0 && add - k <= M;
    if (canDelete && (!canInsert || rem + 1 >= add)) {
      const x0 = rem + 1;
      addRun(KEEP, x - x0);
      addRun(DELETE, 1);
      x = rem;
      y = rem - (k - 1);
      k -= 1;
    } else {
      const x0 = add;
      addRun(KEEP, x - x0);
      addRun(INSERT, 1);
      x = add;
      y = add - (k + 1);
      k += 1;
    }
    d -= 1;
  }
  addRun(KEEP, x);
  rev.reverse();
  return rev;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** The patch of input.old into input.new, as one string. */
function patch(input) {
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  const [aId, bId] = numberLines(a, b);

  let prefix = 0;
  while (prefix < n && prefix < m && aId[prefix] === bId[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aId[n - 1 - suffix] === bId[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (const r of myersRuns(aId.subarray(prefix, n - suffix), bId.subarray(prefix, m - suffix))) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  return patch(input);
}
