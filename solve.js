// Fast drop-in for makefun-diff 1.0.0 (make.fun's own line diff).
//
// Kriteria menang: menang karena 100% identik dengan makefun-diff di semua
// case DAN lebih cepat dari baseline lewat optimasi yang tidak mengubah
// semantik (interning baris ke integer, typed array, fast path teks
// identik/prefix-suffix, join bukan concat).
//
// Semantics reproduced exactly (from the spec / reference header):
//  - Lines are cut after every '\n' only; a trailing line without '\n' is a
//    line too; two lines are equal only when their code units match,
//    newline (or its absence) included.
//  - Common line prefix is kept, then the common suffix of what is left.
//  - Between them, Myers's greedy search: on each diagonal the path
//    reaching furthest into the old text wins; when a deletion and an
//    insertion reach the same point the DELETION wins; no move past either
//    text's end; no edge-diagonal pruning; every run of equal lines is
//    followed as far as it goes; the first path to reach both ends is the
//    script.
//  - Patch: `makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`, then
//    per hunk `@ os ol ns nl` plus one line per covered line (`=` kept,
//    `-` deleted, `+` inserted); deletions before insertions in each change
//    run; up to 3 kept lines before/after each run; runs at most 6 kept
//    lines apart share a hunk. A line ending its text without a newline is
//    written with one and followed by a line `%`. Identical texts are the
//    first line alone.
//
// Speed comes only from representation, never from a different algorithm:
// lines are interned to integer ids (integer compares instead of string
// compares), the Myers V-vectors live in Int32Arrays (one per edit depth,
// kept for exact backtracking), and output is built as an array joined
// once. No caching across cases: every run() call builds its own tables.

const KEEP = 0;
const DEL = 1;
const INS = 2;
const CONTEXT = 3;

/** Number of lines in a text, without allocating. */
function countLines(t) {
  if (t === '') return 0;
  let c = 0;
  let i = -1;
  while ((i = t.indexOf('\n', i + 1)) !== -1) c++;
  return t.endsWith('\n') ? c : c + 1;
}

/**
 * Tokenize a text into lines (each with its '\n', except a bare last line)
 * and intern every line to a small integer id in `map`. Returns
 * { lines, ids } where ids is an Int32Array parallel to lines.
 */
function tokenize(text, map) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const n = last + (parts[last] !== '' ? 1 : 0);
  const lines = new Array(n);
  const ids = new Int32Array(n);
  for (let i = 0; i < last; i++) {
    const line = parts[i] + '\n';
    lines[i] = line;
    let id = map.get(line);
    if (id === undefined) {
      id = map.size;
      map.set(line, id);
    }
    ids[i] = id;
  }
  if (parts[last] !== '') {
    const line = parts[last];
    lines[last] = line;
    let id = map.get(line);
    if (id === undefined) {
      id = map.size;
      map.set(line, id);
    }
    ids[last] = id;
  }
  return { lines, ids };
}

/**
 * Myers's greedy search over integer line-id arrays A (old) and B (new),
 * returning the edit runs [{ kind, count }] in order, with kind KEEP/DEL/INS.
 * Exactly the reference search: furthest-into-old wins per diagonal,
 * deletion wins ties, no move past either end, snakes followed fully.
 * Backtracking re-derives each step's predecessor from the stored V-vectors
 * with the same validity and tie-break rules, so the script is identical.
 */
function myersRuns(A, B) {
  const N = A.length;
  const M = B.length;
  if (N === 0) return M === 0 ? [] : [{ kind: INS, count: M }];
  if (M === 0) return [{ kind: DEL, count: N }];

  // Vs[d] is an Int32Array of length d+1: Vs[d][j] is the old-lines-consumed
  // count (x) reached on diagonal k = -d + 2j after d edits plus its snake,
  // or -1 when no path reaches that diagonal.
  const Vs = [];
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[x] === B[y]) {
    x++;
    y++;
  }
  const v0 = new Int32Array(1);
  v0[0] = x;
  Vs.push(v0);
  if (x === N && y === M) return [{ kind: KEEP, count: x }];

  let D = -1;
  let kEnd = 0;
  for (let d = 1; d <= N + M; d++) {
    const vd = new Int32Array(d + 1);
    const prev = Vs[d - 1];
    let done = false;
    // Iterate j (the compact index) directly: k = 2j - d, so the deletion
    // predecessor is prev[j-1] and the insertion predecessor is prev[j].
    // Forward only the reached position matters, so with -1 for an invalid
    // candidate the furthest-into-old choice is simply the max of the two
    // (a tie reaches the same point either way; backtracking below
    // re-derives which edit it was, with the deletion-wins rule).
    for (let j = 0; j <= d; j++) {
      const k = 2 * j - d;
      const xpD = j > 0 ? prev[j - 1] : -1;
      const xpI = j < d ? prev[j] : -1;
      const xDel = xpD >= 0 && xpD < N ? xpD + 1 : -1;
      const yn = xpI - k;
      const xIns = xpI >= 0 && yn >= 1 && yn <= M ? xpI : -1;
      let xx = xDel >= xIns ? xDel : xIns;
      if (xx < 0) {
        vd[j] = -1;
        continue;
      }
      let yy = xx - k;
      while (xx < N && yy < M && A[xx] === B[yy]) {
        xx++;
        yy++;
      }
      vd[j] = xx;
      if (xx === N && yy === M) {
        D = d;
        kEnd = k;
        done = true;
        break;
      }
    }
    Vs.push(vd);
    if (done) break;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (D, kEnd), re-deriving each predecessor with the same
  // rules. Collected in reverse execution order, then reversed.
  const rev = [];
  let d = D;
  let k = kEnd;
  let X = Vs[D][(kEnd + D) >> 1];
  while (d > 0) {
    const prev = Vs[d - 1];
    const jIns = (k + d) >> 1;
    const jDel = jIns - 1;
    let xDel = -1;
    let delOk = false;
    if (jDel >= 0) {
      const xp = prev[jDel];
      if (xp >= 0 && xp < N) {
        delOk = true;
        xDel = xp + 1;
      }
    }
    let xIns = -1;
    let insOk = false;
    if (jIns <= d - 1) {
      const xp = prev[jIns];
      if (xp >= 0) {
        const yn = xp - k;
        if (yn >= 1 && yn <= M) {
          insOk = true;
          xIns = xp;
        }
      }
    }
    let isDel;
    if (delOk && insOk) isDel = xDel >= xIns;
    else if (delOk) isDel = true;
    else if (insOk) isDel = false;
    else throw new Error('makefun-diff: backtrack found no predecessor');
    const xPre = isDel ? xDel : xIns;
    const snake = X - xPre;
    if (snake > 0) rev.push({ kind: KEEP, count: snake });
    rev.push({ kind: isDel ? DEL : INS, count: 1 });
    if (isDel) {
      X = xPre - 1;
      k = k - 1;
    } else {
      X = xPre;
      k = k + 1;
    }
    d--;
  }
  if (X > 0) rev.push({ kind: KEEP, count: X });

  // Reverse into execution order, merging adjacent runs of one kind.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun.kind === r.kind) lastRun.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** One covered line as the patch writes it, pushed as pieces (no concat). */
function pushWritten(out, op, line) {
  if (line.endsWith('\n')) {
    out.push(op, line);
  } else {
    out.push(op, line, '\n%\n');
  }
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;

  // Fast path: identical texts are the header line alone.
  if (oldText === newText) {
    const n = countLines(oldText);
    return `makefun-diff/1 old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }

  // Tokenize + intern (one map per case; nothing is shared across cases).
  const map = new Map();
  const a = tokenize(oldText, map);
  const b = tokenize(newText, map);
  const aLines = a.lines;
  const bLines = b.lines;
  const ai = a.ids;
  const bi = b.ids;
  const n = aLines.length;
  const m = bLines.length;

  // Common prefix, then common suffix of what is left (integer compares).
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;

  const midRuns = myersRuns(ai.subarray(prefix, n - suffix), bi.subarray(prefix, m - suffix));
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun.kind === kind) lastRun.count += count;
    else runs.push({ kind, count });
  };
  pushRun(KEEP, prefix);
  for (const r of midRuns) pushRun(r.kind, r.count);
  pushRun(KEEP, suffix);

  // Change runs: stretches of deletions/insertions between kept lines.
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
    if (r.kind === DEL) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // Hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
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
      for (; at < c.o; at++) pushWritten(out, '=', aLines[at]);
      for (let i = 0; i < c.dels; i++) pushWritten(out, '-', aLines[c.o + i]);
      for (let i = 0; i < c.ins; i++) pushWritten(out, '+', bLines[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushWritten(out, '=', aLines[at]);
  }
  return out.join('');
}
