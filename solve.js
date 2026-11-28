// A faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly what makefun-diff's diffPatch returns for the same
// { old, new }: the same patch text, byte for byte. The semantics it reproduces
// (from the reference's own header): lines are cut after every "\n" only; the
// common prefix of lines is kept, then the common suffix of what is left; between
// them Myers's greedy search runs, keeping on each diagonal the path reaching
// furthest into the old text and preferring a deletion over an insertion when
// both reach the same point, following every run of equal lines as far as it
// goes, the first path to reach both ends winning; the patch then groups change
// runs into hunks with up to 3 kept lines of context and merges runs at most 6
// kept lines apart.
//
// Speed comes from representation, not from a different algorithm: lines are
// interned to small integers once (a Map from line string to id), so the search
// compares integers; the search itself is the same greedy Myers, but instead of
// building a linked list of path components for every diagonal at every depth
// (an object per step), it keeps one flat Int32Array of the furthest-reaching
// x per diagonal per depth -- entry (d, k) lives at index d*d + k + d and holds
// x + 1, so 0 means "no path" -- and rebuilds the one winning script by walking
// that table backwards. The walk-back recomputes each step's deletion/insertion
// choice from the same stored values and the same tie-break the forward search
// used, and takes the snake length straight from the stored endpoints, so the
// script it rebuilds is the forward search's script, not merely an equally
// short one. No heuristic, no pruning, no shortcut that could change the
// script: every diagonal at every depth is visited, in the same order.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(`${parts[i]}\n`);
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern every distinct line to a small integer id, shared across both texts
  // so equal lines get equal ids. All comparisons below are then integer ones.
  const ids = new Map();
  const ai = new Int32Array(n);
  const bi = new Int32Array(m);
  let nextId = 1;
  for (let i = 0; i < n; i++) {
    let v = ids.get(a[i]);
    if (v === undefined) { v = nextId++; ids.set(a[i], v); }
    ai[i] = v;
  }
  for (let i = 0; i < m; i++) {
    let v = ids.get(b[i]);
    if (v === undefined) { v = nextId++; ids.set(b[i], v); }
    bi[i] = v;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;
  const a0 = prefix;
  const a1 = n - suffix;
  const b0 = prefix;
  const b1 = m - suffix;
  const N = a1 - a0;
  const M = b1 - b0;

  // The edit script of the middle as runs [{kind, count}], in order, covering
  // only the middle; prefix and suffix are kept lines around it.
  let midRuns;
  if (N === 0 && M === 0) {
    midRuns = [];
  } else if (N === 0) {
    midRuns = [{ kind: INSERT, count: M }];
  } else if (M === 0) {
    midRuns = [{ kind: DELETE, count: N }];
  } else {
    midRuns = myersRuns(ai, bi, a0, b0, N, M);
  }
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (const r of midRuns) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept
  // lines, at old line o and new line p.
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

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * 3) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}

/**
 * The runs of the edit script of ai[a0 .. a0+N) into bi[b0 .. b0+M), as the
 * reference's greedy Myers search finds them: for d = 0, 1, 2, ... and each
 * diagonal k = x - y from -d to d in steps of 2, the furthest point a path of
 * d edits reaches on k is one old line past the (d-1)-point on k - 1 (a
 * deletion) or one new line past the (d-1)-point on k + 1 (an insertion),
 * whichever lies further into the old text, the deletion when both reach one
 * point; a move past the end of either text is no candidate; from that point
 * the path follows every run of equal lines as far as it goes; the first path
 * to reach both ends is the script.
 *
 * Coordinates here are consumed counts: x old lines and y = x - k new lines
 * consumed, both from 0. The table vs stores, for depth d and diagonal k, the
 * post-snake x + 1 at index d*d + k + d (0 = no path reached k at depth d),
 * so the whole forward pass is one flat array that the walk-back then reads.
 */
function myersRuns(ai, bi, a0, b0, N, M) {
  let vs = new Int32Array(1 << 20);
  let vsCap = 1 << 20;
  let D = -1;

  // Views of just the middle, so the search indexes from zero.
  const A = ai.subarray(a0, a0 + N);
  const B = bi.subarray(b0, b0 + M);

  // Depth 0: the snake from the start.
  let x = 0;
  while (x < N && x < M && A[x] === B[x]) x++;
  vs[0] = x + 1;
  if (x >= N && x >= M) {
    D = 0;
  } else {
    for (let d = 1; D < 0 && d <= N + M; d++) {
      const need = (d + 1) * (d + 1);
      if (need > vsCap) {
        let nc = vsCap;
        while (nc < need) nc *= 2;
        const nv = new Int32Array(nc);
        nv.set(vs.subarray(0, vsCap));
        vs = nv;
        vsCap = nc;
      }
      const base = d * d;
      const prevBase = (d - 1) * (d - 1);
      // Edge k = -d has only the insertion candidate; edge k = d only the
      // deletion candidate. Interior diagonals have both in range, so their
      // loop does no range checks of its own. (The step body is written out
      // in full in each place rather than shared through a closure, so the
      // hot loop stays a plain loop.)
      {
        const k = -d;
        const insX = vs[prevBase] - 1;
        if (insX >= 0 && insX - 1 - k < M) {
          let xx = insX;
          const xLim = N < M + k ? N : M + k;
          while (xx < xLim && A[xx] === B[xx - k]) xx++;
          vs[base] = xx + 1;
          if (xx >= N && xx - k >= M) { D = d; }
        }
      }
      if (D < 0) {
        let delIdx = prevBase; // diagonal k - 1 at depth d - 1, for k = -d + 2
        let insIdx = prevBase + 2; // diagonal k + 1 at depth d - 1
        let curIdx = base + 2; // diagonal k at depth d
        for (let k = -d + 2; k <= d - 2; k += 2, delIdx += 2, insIdx += 2, curIdx += 2) {
          const delX = vs[delIdx] - 1;
          const insX = vs[insIdx] - 1;
          const canDel = delX >= 0 && delX < N;
          const canIns = insX >= 0 && insX - 1 - k < M;
          if (!canDel && !canIns) continue;
          // The reference's tie-break, in consumed counts: the deletion's
          // candidate reaches delX old lines, the insertion's insX - 1, and
          // the deletion wins the tie.
          const delScore = canDel ? delX : -2;
          const insScore = canIns ? insX - 1 : -2;
          let xx = delScore >= insScore ? delX + 1 : insX;
          const xLim = N < M + k ? N : M + k;
          while (xx < xLim && A[xx] === B[xx - k]) xx++;
          vs[curIdx] = xx + 1;
          if (xx >= N && xx - k >= M) { D = d; break; }
        }
      }
      if (D < 0) {
        const k = d;
        const delX = vs[prevBase + 2 * d - 2] - 1;
        if (delX >= 0 && delX < N) {
          let xx = delX + 1;
          const xLim = N < M + k ? N : M + k;
          while (xx < xLim && A[xx] === B[xx - k]) xx++;
          vs[base + 2 * d] = xx + 1;
          if (xx >= N && xx - k >= M) D = d;
        }
      }
    }
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the table backwards from (N, M) at depth D to (0, 0). At each depth
  // the step's kind is recomputed from the stored predecessor values with the
  // same tie-break, and the kept run before it is the gap between the stored
  // post-snake point and the step's own endpoint -- the forward search's
  // snake, recovered exactly rather than re-matched.
  const ops = [];
  x = N;
  let y = M;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const prevBase = (d - 1) * (d - 1);
    const delStored = k > -d ? vs[prevBase + k + d - 2] : 0;
    const insStored = k < d ? vs[prevBase + k + d] : 0;
    const delX = delStored - 1;
    const insX = insStored - 1;
    const canDel = delStored !== 0 && delX < N;
    const canIns = insStored !== 0 && insX - 1 - k < M;
    const delScore = canDel ? delX : -2;
    const insScore = canIns ? insX - 1 : -2;
    let xp;
    let yp;
    let isDel;
    if (delScore >= insScore) {
      isDel = true;
      xp = delX;
      yp = delX - (k - 1);
    } else {
      isDel = false;
      xp = insX;
      yp = insX - (k + 1);
    }
    const xe = isDel ? xp + 1 : xp;
    const keeps = x - xe;
    if (keeps > 0) ops.push({ kind: KEEP, count: keeps });
    ops.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    x = xp;
    y = yp;
  }
  if (x > 0) ops.push({ kind: KEEP, count: x });
  ops.reverse();

  // Merge adjacent runs of one kind (the forward search's linked list merges
  // them the same way as it extends a path).
  const runs = [];
  for (const op of ops) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === op.kind) last.count += op.count;
    else runs.push({ kind: op.kind, count: op.count });
  }
  return runs;
}
