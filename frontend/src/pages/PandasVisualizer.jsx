import React, { useState, useEffect, useRef, useCallback } from 'react';
import CodeEditor from '../components/CodeEditor.jsx';
import { fetchPandasModel } from '../services/api.js';
import { getC_, fmt, colorExpr } from '../utils/visualizer.jsx';

const CW = 960;
const CH = 560;

// ── Backend Model fetching is delegated to services/api.js ────────────────────

function labelOf(viz) {
  const t = viz.target;
  return t.statement || `${t.out} = ${t.expr}`;
}

function captionFor(viz) {
  const t = viz.target;
  if (t.before) return `${t.statement}  →  Store the result in the '${t.column}' column of ${t.source}.`;
  if (t.mode === 'align') {
    return `${t.out} = ${t.expr}  →  Index Alignment: matching keys combine values; missing keys result in NaN`;
  }
  if (t.mode === 'concat') {
    return `${t.out} = ${t.expr}  →  pd.concat: stacks rows in order and preserves index labels`;
  }
  if (t.mode === 'groupby' && t.groupby) {
    const keys = t.groupby.keys.join(', ');
    const agg = t.groupby.agg ? ` → ${t.groupby.agg}()` : '';
    const extra = t.groupby.total_groups > t.groupby.groups.length
      ? ` (showing ${t.groupby.groups.length}/${t.groupby.total_groups} groups)`
      : ` (${t.groupby.groups.length} groups)`;
    return `${t.out} = ${t.expr}  →  Group by '${keys}'${agg} → Combine${extra}`;
  }
  const srcDf = viz.dfs[t.source] || Object.values(viz.dfs)[0];
  const resDf = t.result || viz.dfs[t.out];
  return `${t.out} = ${t.expr}  →  [${srcDf.shape[0]}×${srcDf.shape[1]}] to [${resDf.shape[0]}×${resDf.shape[1]}] DataFrame`;
}

function noteFor(mode) {
  if (mode === 'align') return 'Index Alignment: + − × ÷ or merge align on index labels; matching labels operate, unmatched labels produce NaN.';
  if (mode === 'concat') return 'Concat stacks Series/DataFrame rows in order, keeping all index labels without alignment.';
  if (mode === 'groupby') return 'GroupBy splits data into groups by key column and applies aggregation (mean/sum) per group.';
  if (mode === 'filter') return 'Boolean mask filters rows matching condition, returning matching DataFrame rows.';
  if (mode === 'sort') return 'sort_values reorders DataFrame rows by target column values.';
  if (mode === 'fillna') return 'fillna replaces missing NaN cells with specified default values.';
  return 'DataFrame operation transforms input table columns/rows into output DataFrame.';
}

const MODE_LABEL = {
  align: 'Index Alignment (a + b)',
  concat: 'Concat (stack rows)',
  groupby: 'GroupBy & Aggregation',
  filter: 'Filter (mask)',
  transform: 'New Column / Op',
  sort: 'Sort & Rank',
  slice: 'Head / Slice',
  fillna: 'Missing Values (fillna)',
};

const EXAMPLES = [
  {
    name: 'Index Align (a + b)',
    code: `import pandas as pd

a = pd.Series([10, 25], index=['x', 'y'])
b = pd.Series([30, 45], index=['y', 'z'])

c = a + b`,
  },
  {
    name: 'Concat Series',
    code: `import pandas as pd

a = pd.Series([10, 25], index=['x', 'y'])
b = pd.Series([30, 45], index=['p', 'q'])

c = pd.concat([a, b])`,
  },
  {
    name: 'Select Column',
    code: `import pandas as pd

df = pd.DataFrame({
    'item': ['Laptop', 'Phone', 'Tablet', 'Monitor'],
    'price': [1200, 800, 450, 300],
    'stock': [15, 30, 8, 25]
})

top_items = df[['price']]`,
  },
  {
    name: 'Filter (Mask)',
    code: `import pandas as pd

df = pd.DataFrame({
    'item': ['Laptop', 'Phone', 'Tablet', 'Monitor'],
    'price': [1200, 800, 450, 300],
    'stock': [15, 30, 8, 25]
})

top = df[df['price'] >= 450]`,
  },
  {
    name: 'GroupBy & Mean',
    code: `import pandas as pd

df = pd.DataFrame({
    'dept': ['eng', 'eng', 'sales', 'sales'],
    'salary': [90, 60, 50, 55],
    'rating': [4.5, 3.8, 4.0, 4.2]
})

summary = df.groupby('dept').mean()`,
  },
  {
    name: 'New Column',
    code: `import pandas as pd

df = pd.DataFrame({
    'name': ['Ann', 'Bo', 'Cy', 'Di'],
    'salary': [90, 60, 50, 55],
})

df['bonus'] = df['salary'] * 0.10`,
  },
  {
    name: 'Sort & Rank',
    code: `import pandas as pd

df = pd.DataFrame({
    'employee': ['Alice', 'Bob', 'Charlie', 'Diana'],
    'score': [88, 95, 70, 91]
})

ranked = df.sort_values(by='score', ascending=False)`,
  },
  {
    name: 'Missing Values',
    code: `import pandas as pd
import numpy as np

df = pd.DataFrame({
    'score_a': [95, np.nan, 88, 70],
    'score_b': [80, 85, np.nan, 90]
})

filled = df.fillna(0)`,
  },
];

const LS_KEY = 'pandas_vis_code';
const DEFAULT_CODE = EXAMPLES[0].code;

export default function PandasVisualizer({
  theme = 'light',
  layout = 'split',
  splitRatio = 33,
  isResizing = false,
  splitContainerRef,
  onMouseDown,
  onResetSplit,
}) {
  const [code, setCode] = useState(() => localStorage.getItem(LS_KEY) || DEFAULT_CODE);
  const [applied, setApplied] = useState(null);
  const [result, setResult] = useState({ viz: null, error: null });
  const [loading, setLoading] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [replayKey, setReplayKey] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isAutoReplay, setIsAutoReplay] = useState(true);
  const [stepIndex, setStepIndex] = useState(0);
  const animProgressRef = useRef(0);
  const isScrubbingRef = useRef(false);
  // Read inside the rAF loop via ref, not the dependency array — otherwise
  // every tick of the speed slider (or auto-replay toggle) tears down and
  // rebuilds the whole render effect (cancels the frame, re-creates every
  // draw closure) instead of just picking up the new value next frame.
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const isAutoReplayRef = useRef(isAutoReplay);
  isAutoReplayRef.current = isAutoReplay;
  const [isLaserActive, setIsLaserActive] = useState(false);
  // Position/visibility are written straight to the DOM node on every
  // mousemove instead of through React state — state would force a
  // reconciliation of the whole page on every pointer move.
  const laserRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const { viz, error } = result;
  const canvasRef = useRef(null);
  const runSeq = useRef(0);

  const run = useCallback(async (src) => {
    const next = typeof src === 'string' ? src : code;
    const seq = ++runSeq.current;
    setLoading(true);
    const answer = await fetchPandasModel(next);
    if (seq !== runSeq.current) return;

    setApplied(next);
    setLoading(false);
    localStorage.setItem(LS_KEY, next);
    if (answer.viz) {
      isScrubbingRef.current = false;
      animProgressRef.current = 0;
      setStepIndex(0);
      setIsPlaying(true);
      setResult(answer);
      setReplayKey((k) => k + 1);
    } else {
      setResult((prev) => ({ viz: prev.viz, error: answer.error }));
    }
  }, [code]);

  const loadExample = (src) => {
    setCode(src);
    run(src);
  };

  const handleEditorKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      run();
    }
  };

  // ── Canvas Render Loop ────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const C_ = getC_(theme);
    const isDark = theme === 'dark';
    // The sweep/reveal animation is the longest-running motion on this page —
    // CSS's own `prefers-reduced-motion` rule can't reach canvas drawing, so
    // it's handled here: jump straight to the end state instead of animating.
    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dpr = window.devicePixelRatio || 2;
    canvas.width = CW * dpr;
    canvas.height = CH * dpr;

    let anim = animProgressRef.current;
    let animationFrameId;

    const arrow = (x1, y1, x2, y2, prog, col, w, head) => {
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.15)' : '#e8e6dc';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      if (prog > 0) {
        const px = x1 + (x2 - x1) * prog;
        const py = y1 + (y2 - y1) * prog;
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(px, py);
        ctx.stroke();

        if (head && prog > 0.985) {
          const a = Math.atan2(y2 - y1, x2 - x1);
          const h = 8;
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - h * Math.cos(a - 0.4), y2 - h * Math.sin(a - 0.4));
          ctx.lineTo(x2 - h * Math.cos(a + 0.4), y2 - h * Math.sin(a + 0.4));
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    };

    const label = (x, y, s, col, sz) => {
      ctx.save();
      ctx.fillStyle = col || C_.mid;
      ctx.font = `${sz || 13}px var(--font-sans), sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(s, x, y);
      ctx.restore();
    };

    // ── Jupyter-style table painting ──────────────────────────────────
    // Tables read the way a notebook renders df / Series: no cell boxes or heat
    // colours, bold index and column labels, right-aligned values, a rule under
    // the header and zebra-striped rows. The only colour left is one soft wash
    // that marks which cells an expression selected.
    const TABLE_SANS = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
    const PAD = 10;
    const stripeFill = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)';
    const selectFill = isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(106, 155, 204, 0.20)';
    const ruleCol = isDark ? 'rgba(255, 255, 255, 0.28)' : 'rgba(0, 0, 0, 0.22)';

    const isMissing = (v) => v === 'NaN' || v === null || v === undefined || (typeof v === 'number' && isNaN(v));

    const tableText = (s, x, y, { bold = false, align = 'right', col = C_.dark, size = 13 } = {}) => {
      ctx.save();
      ctx.fillStyle = col;
      ctx.font = `${bold ? '700' : '400'} ${size}px ${TABLE_SANS}`;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(s, x, y);
      ctx.restore();
    };

    // One Series row: bold index on the left, value right-aligned.
    const drawSeriesCell = (x, y, w, h, idxLabel, txtVal, stripe) => {
      if (stripe) {
        ctx.save();
        ctx.fillStyle = stripeFill;
        ctx.fillRect(x, y, w, h);
        ctx.restore();
      }
      tableText(String(idxLabel), x + PAD, y + h / 2, { bold: true, align: 'left' });
      if (txtVal !== undefined && txtVal !== '') {
        tableText(isMissing(txtVal) ? 'NaN' : String(fmt(txtVal)), x + w - PAD, y + h / 2);
      }
    };

    // ── Single DataFrame Table Renderer ─────────────────────────────────
    const drawGridTable = (ox, oy, dfDict, title, titleColor, activeRows = null, activeCols = null, progress = 1.0) => {
      const cols = dfDict.columns;
      const rows = dfDict.data;
      const idxs = dfDict.index;

      const cellW = Math.min(80, (CW * 0.40) / (cols.length + 1));
      const cellH = Math.min(38, (CH - 160) / (rows.length + 2));
      const size = Math.min(13, cellH * 0.38);
      const totalW = (cols.length + 1) * cellW;

      label(ox, oy - 10, `${title}  (${rows.length}×${cols.length})`, titleColor || C_.mid);

      const rowSel = (i) => !activeRows || activeRows.length === 0 || activeRows.includes(i);
      const colSel = (j) => !activeCols || activeCols.length === 0 || activeCols.includes(j);
      const hasSel = Boolean((activeRows && activeRows.length) || (activeCols && activeCols.length));

      // Zebra stripes, then the selection wash on top.
      ctx.save();
      for (let i = 0; i < rows.length; i++) {
        if (i % 2 === 1) {
          ctx.fillStyle = stripeFill;
          ctx.fillRect(ox, oy + (i + 1) * cellH, totalW, cellH);
        }
      }
      if (hasSel) {
        ctx.fillStyle = selectFill;
        for (let j = 0; j < cols.length; j++) {
          if (colSel(j)) ctx.fillRect(ox + (j + 1) * cellW, oy, cellW, cellH);
        }
        for (let i = 0; i < rows.length; i++) {
          if (!rowSel(i)) continue;
          const ry = oy + (i + 1) * cellH;
          ctx.fillRect(ox, ry, cellW, cellH);
          for (let j = 0; j < cols.length; j++) {
            if (colSel(j)) ctx.fillRect(ox + (j + 1) * cellW, ry, cellW, cellH);
          }
        }
      }

      // Rule under the header row.
      ctx.strokeStyle = ruleCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ox, oy + cellH);
      ctx.lineTo(ox + totalW, oy + cellH);
      ctx.stroke();
      ctx.restore();

      // Column labels
      for (let j = 0; j < cols.length; j++) {
        const dim = hasSel && !colSel(j);
        tableText(String(cols[j]), ox + (j + 2) * cellW - PAD, oy + cellH / 2, {
          bold: true, col: dim ? C_.mid : C_.dark, size,
        });
      }

      const din = rows.length + cols.length;
      const front = progress * (din + 2);

      for (let i = 0; i < rows.length; i++) {
        const cy = oy + (i + 1) * cellH + cellH / 2;
        const rIn = rowSel(i);

        tableText(String(idxs[i] ?? i), ox + PAD, cy, {
          bold: true, align: 'left', col: hasSel && !rIn ? C_.mid : C_.dark, size,
        });

        for (let j = 0; j < cols.length; j++) {
          const val = rows[i][j];
          const on = i + j <= front;
          if (!on || val === '' || val === undefined) continue;
          const inSel = !hasSel || (rIn && colSel(j));
          tableText(isMissing(val) ? 'NaN' : String(fmt(val)), ox + (j + 2) * cellW - PAD, cy, {
            col: inSel ? C_.dark : C_.mid, size,
          });
        }
      }

      return {
        width: totalW,
        height: (rows.length + 1) * cellH,
        cellW,
        cellH,
      };
    };

    // ── Two Input Index Alignment Renderer (a + b) ─────────────────────
    const drawAlign = (nameA, dfA, nameB, dfB, resDf, progress) => {
      const cellW = 120;
      const cellH = 34;
      const colX_a = 54;
      const colX_b = 230;
      const colX_out = CW - 54 - cellW;

      const rowsA = dfA.data;
      const idxA = dfA.index;
      const rowsB = dfB.data;
      const idxB = dfB.index;

      const resRows = resDf.data;
      const resIdx = resDf.index;

      const topA = (CH - 100 - rowsA.length * cellH) / 2 + 40;
      const topB = (CH - 100 - rowsB.length * cellH) / 2 + 40;
      const topU = (CH - 100 - resRows.length * cellH) / 2 + 40;

      label(colX_a, topA - 14, nameA, C_.mid, 15);
      label(colX_b, topB - 14, nameB, C_.mid, 15);
      label(colX_out, topU - 14, `${viz.target.out} = ${viz.target.expr} (index union)`, C_.dark, 14);

      for (let i = 0; i < rowsA.length; i++) {
        drawSeriesCell(colX_a, topA + i * cellH, cellW, cellH, idxA[i], rowsA[i][0], i % 2 === 1);
      }

      for (let i = 0; i < rowsB.length; i++) {
        drawSeriesCell(colX_b, topB + i * cellH, cellW, cellH, idxB[i], rowsB[i][0], i % 2 === 1);
      }

      // Draw Output Rows and Index Match Arrows
      for (let k = 0; k < resRows.length; k++) {
        const lab = resIdx[k];
        const oy = topU + k * cellH + cellH / 2;
        const ai = idxA.indexOf(lab);
        const bi = idxB.indexOf(lab);
        const inA = ai !== -1;
        const inB = bi !== -1;
        const both = inA && inB;

        const t = Math.max(0, Math.min(1, progress * resRows.length - k));
        // Matched on both sides = blue; only one side has the label (result is NaN) = grey.
        const arrowCol = both ? C_.blue : C_.mid;

        if (inA) {
          const ay = topA + ai * cellH + cellH / 2;
          arrow(colX_a + cellW, ay, colX_out, oy, t, arrowCol, 1.8, true);
        }
        if (inB) {
          const by = topB + bi * cellH + cellH / 2;
          arrow(colX_b + cellW, by, colX_out, oy, t, arrowCol, 1.8, true);
        }

        drawSeriesCell(colX_out, topU + k * cellH, cellW, cellH, lab, t >= 1 ? resRows[k][0] : '', k % 2 === 1);
      }
    };

    // ── Two Input Concat Renderer (pd.concat([a, b])) ─────────────────
    const drawConcat = (nameA, dfA, nameB, dfB, resDf, progress) => {
      const cellW = 120;
      const cellH = 34;
      const colX_a = 54;
      const colX_b = 230;
      const colX_out = CW - 54 - cellW;

      const rowsA = dfA.data;
      const idxA = dfA.index;
      const rowsB = dfB.data;
      const idxB = dfB.index;

      const resRows = resDf.data;
      const resIdx = resDf.index;

      const topA = (CH - 100 - rowsA.length * cellH) / 2 + 40;
      const topB = (CH - 100 - rowsB.length * cellH) / 2 + 40;
      const topU = (CH - 100 - resRows.length * cellH) / 2 + 40;

      label(colX_a, topA - 14, nameA, C_.mid, 15);
      label(colX_b, topB - 14, nameB, C_.mid, 15);
      label(colX_out, topU - 14, `concat([${nameA}, ${nameB}]) (stacks rows)`, C_.dark, 14);

      for (let i = 0; i < rowsA.length; i++) {
        drawSeriesCell(colX_a, topA + i * cellH, cellW, cellH, idxA[i], rowsA[i][0], i % 2 === 1);
      }

      for (let i = 0; i < rowsB.length; i++) {
        drawSeriesCell(colX_b, topB + i * cellH, cellW, cellH, idxB[i], rowsB[i][0], i % 2 === 1);
      }

      // Draw Output Rows and Stack Arrows
      for (let k = 0; k < resRows.length; k++) {
        const t = Math.max(0, Math.min(1, progress * resRows.length - k));
        const oy = topU + k * cellH + cellH / 2;
        const isFromA = k < rowsA.length;

        let sx, sy;
        if (isFromA) {
          sx = colX_a + cellW;
          sy = topA + k * cellH + cellH / 2;
        } else {
          const bi = k - rowsA.length;
          sx = colX_b + cellW;
          sy = topB + bi * cellH + cellH / 2;
        }

        arrow(sx, sy, colX_out, oy, t, C_.blue, 1.8, true);

        drawSeriesCell(colX_out, topU + k * cellH, cellW, cellH, resIdx[k], t >= 1 ? resRows[k][0] : '', k % 2 === 1);
      }
    };

    // ── GroupBy (Group & Apply → Combine) Renderer ──────────────────────
    const drawGroupBy = (gb, progress) => {
      const cols = gb.columns;
      const groups = gb.groups;
      const inputRows = gb.input_rows;
      const aggLabel = gb.agg || 'agg';
      const G = groups.length;
      if (G === 0 || cols.length === 0) return;

      const clamp01 = (v) => Math.max(0, Math.min(1, v));
      const easeOut = (t) => 1 - Math.pow(1 - t, 3);
      const gbFmt = (v) => {
        if (isMissing(v)) return 'NaN';
        if (typeof v === 'number') {
          return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
        }
        return String(v);
      };

      const arrowCol = isDark ? '#f5f1ea' : '#1c1917';
      const titleCol = C_.dark;

      const topMargin = 44;
      const bottomMargin = 58;
      const availH = CH - topMargin - bottomMargin;
      const centerY = topMargin + availH / 2;
      const marginX = 48;
      const availW = CW - marginX * 2;
      const titleOffset = 10;
      const titleSpace = 26;

      // Input and the group tables keep the source row labels as their index;
      // Combine is indexed by the group key, the way pandas prints it.
      const nKeys = gb.keys.length;
      const srcIndex = viz.dfs[viz.target.source]?.index || [];
      const rowLabel = (pos) => String(srcIndex[pos] ?? pos);
      const inputData = inputRows.map((r, pos) => [rowLabel(pos), ...r]);
      const splitData = groups.map((g) => g.split.data.map((r, i) => [rowLabel(g.row_indices[i]), ...r]));
      const combineRows = groups.map((g) => g.apply.data[0]);

      const sourceSpec = { head: ['', ...cols], nIndex: 1, selected: (j) => j > nKeys };
      const resultSpec = { head: cols, nIndex: nKeys, selected: null };

      // Measure column widths so text never overflows
      let fontSize = cols.length >= 4 ? 12 : 13;
      const measureWidths = ({ head, nIndex }, rows) => {
        const minColW = cols.length <= 2 ? 58 : cols.length === 3 ? 50 : 42;
        ctx.save();
        const widths = head.map((c, j) => {
          ctx.font = `700 ${fontSize}px ${TABLE_SANS}`;
          let w = ctx.measureText(String(c)).width;
          ctx.font = `${j < nIndex ? 700 : 400} ${fontSize}px ${TABLE_SANS}`;
          for (const r of rows) w = Math.max(w, ctx.measureText(gbFmt(r[j])).width);
          return Math.max(c === '' ? 28 : minColW, Math.ceil(w + PAD * 2));
        });
        ctx.restore();
        return widths;
      };
      const sum = (widths) => widths.reduce((a, b) => a + b, 0);

      sourceSpec.widths = measureWidths(sourceSpec, [...inputData, ...splitData.flat()]);
      resultSpec.widths = measureWidths(resultSpec, combineRows);

      const minGapW = 42;
      const maxTableW = Math.min(220, Math.floor((availW - 2 * minGapW) / 3));
      let pad = PAD;
      if (sum(sourceSpec.widths) > maxTableW) {
        const scale = maxTableW / sum(sourceSpec.widths);
        fontSize = Math.max(10.5, fontSize * Math.max(0.82, scale));
        pad = Math.max(4, PAD * scale);
        sourceSpec.widths = sourceSpec.widths.map((w) => w * scale);
        resultSpec.widths = resultSpec.widths.map((w) => w * scale);
      }
      const sourceW = sum(sourceSpec.widths);
      const resultW = sum(resultSpec.widths);

      const gapW = Math.min(140, Math.max(minGapW, (availW - 2 * sourceW - resultW) / 2));
      const totalW = 2 * sourceW + resultW + 2 * gapW;
      const xInput = (CW - totalW) / 2;
      const xSplit = xInput + sourceW + gapW;
      const xCombine = xSplit + sourceW + gapW;

      // Compute row height & inter-group gap so every column fits vertically
      const totalSplitRows = groups.reduce((acc, g) => acc + g.split.data.length + 1, 0);
      const inputTotalRows = inputRows.length + 1;
      let groupGap = G <= 2 ? 36 : G === 3 ? 28 : G === 4 ? 20 : 14;
      const maxStackH = availH - titleSpace;

      const rowHFromSplit = (maxStackH - (G - 1) * groupGap) / totalSplitRows;
      const rowHFromInput = maxStackH / inputTotalRows;
      let rowH = Math.min(38, rowHFromSplit, rowHFromInput);
      if (rowH < 24 && G > 1) {
        groupGap = Math.max(8, groupGap * 0.55);
        rowH = Math.max(
          18,
          Math.min(
            38,
            (maxStackH - (G - 1) * groupGap) / totalSplitRows,
            rowHFromInput
          )
        );
      }
      fontSize = Math.min(fontSize, Math.max(10, rowH * 0.42));

      // Vertical layout of Input, the group stack, and Combine
      const inputH = inputTotalRows * rowH;
      const inputY = centerY - inputH / 2 + titleSpace / 4;

      const splitHeights = groups.map((g) => (g.split.data.length + 1) * rowH);
      const splitStackH = splitHeights.reduce((a, b) => a + b, 0) + (G - 1) * groupGap;
      let curSplitY = centerY - splitStackH / 2 + titleSpace / 4;
      const splitBoxes = groups.map((g, i) => {
        const y = curSplitY;
        const h = splitHeights[i];
        curSplitY += h + groupGap;
        return { y, h, cy: y + h / 2 };
      });

      const combineH = (G + 1) * rowH;
      const combineY = centerY - combineH / 2 + titleSpace / 4;

      // Same notebook look as drawGridTable: no cell borders, bold index and
      // column labels, right-aligned values, header rule, zebra rows, and the
      // selection wash over the columns being aggregated.
      const drawNotebookTable = (ox, oy, rows, { head, widths, nIndex, selected }, alpha = 1, scale = 1) => {
        if (alpha <= 0.01) return;
        const tw = sum(widths);
        const th = (rows.length + 1) * rowH;
        const cx = ox + tw / 2;
        const cy = oy + th / 2;
        const xs = widths.map((_, j) => ox + sum(widths.slice(0, j)));

        ctx.save();
        ctx.globalAlpha = alpha;
        if (scale !== 1) {
          ctx.translate(cx, cy);
          ctx.scale(scale, scale);
          ctx.translate(-cx, -cy);
        }

        ctx.fillStyle = stripeFill;
        for (let i = 1; i < rows.length; i += 2) {
          ctx.fillRect(ox, oy + (i + 1) * rowH, tw, rowH);
        }

        if (selected) {
          ctx.fillStyle = selectFill;
          widths.forEach((w, j) => {
            if (selected(j)) ctx.fillRect(xs[j], oy, w, th);
            else if (j < nIndex) ctx.fillRect(xs[j], oy + rowH, w, th - rowH);
          });
        }

        ctx.strokeStyle = ruleCol;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(ox, oy + rowH);
        ctx.lineTo(ox + tw, oy + rowH);
        ctx.stroke();

        [head, ...rows].forEach((cells, i) => {
          const y = oy + i * rowH + rowH / 2;
          widths.forEach((w, j) => {
            const isIndex = j < nIndex;
            tableText(i === 0 ? String(cells[j]) : gbFmt(cells[j]), isIndex ? xs[j] + pad : xs[j] + w - pad, y, {
              bold: i === 0 || isIndex,
              align: isIndex ? 'left' : 'right',
              size: fontSize,
            });
          });
        });

        ctx.restore();
      };

      const drawStageTitle = (cx, y, text, alpha = 1) => {
        if (alpha <= 0.01) return;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = titleCol;
        ctx.font = `700 15px ${TABLE_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(text, cx, y);
        ctx.restore();
      };

      const drawCrispArrow = (x1, y1, x2, y2, prog) => {
        if (prog <= 0.01) return;
        const px = x1 + (x2 - x1) * prog;
        const py = y1 + (y2 - y1) * prog;
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const headLen = 9;
        const headHalf = 3.8;

        ctx.save();
        ctx.strokeStyle = arrowCol;
        ctx.fillStyle = arrowCol;
        ctx.lineWidth = 1.35;
        ctx.lineCap = 'round';

        // Stop shaft slightly inside the arrowhead base
        const shaftEndX = prog > 0.12 ? px - (headLen - 2) * Math.cos(angle) : px;
        const shaftEndY = prog > 0.12 ? py - (headLen - 2) * Math.sin(angle) : py;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(shaftEndX, shaftEndY);
        ctx.stroke();

        if (prog > 0.12) {
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(
            px - headLen * Math.cos(angle) + headHalf * Math.sin(angle),
            py - headLen * Math.sin(angle) - headHalf * Math.cos(angle)
          );
          ctx.lineTo(
            px - headLen * Math.cos(angle) - headHalf * Math.sin(angle),
            py - headLen * Math.sin(angle) + headHalf * Math.cos(angle)
          );
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      };

      // Animation schedule aligned with scrubber checkpoints (0, 25, 50, 75, 100),
      // so every step button reveals something new:
      // Step 1 (0–25%): Input + fan-out arrows -> group tables appear
      // Step 2 (25–50%): group -> Combine arrows
      // Step 3 (50–75%): Combine table appears
      // Step 4 (75–100%): Hold complete diagram
      const pSplitArrow = easeOut(clamp01((progress - 0.03) / 0.13));
      const pSplitTable = easeOut(clamp01((progress - 0.14) / 0.10));
      const pCombineArrow = easeOut(clamp01((progress - 0.30) / 0.18));
      const pCombineTable = easeOut(clamp01((progress - 0.55) / 0.15));

      const arrowPad = Math.max(10, Math.min(18, gapW * 0.18));

      // 1. Input table (always visible)
      drawStageTitle(xInput + sourceW / 2, inputY - titleOffset, 'Input', 1);
      drawNotebookTable(xInput, inputY, inputData, sourceSpec);

      // Anchor points spread gently along Input right edge and Combine left edge
      const fanSpread = (boxY, boxH, idx, count) => {
        if (count === 1) return boxY + boxH / 2;
        const frac = (idx + 0.5) / count;
        return boxY + boxH * (0.16 + 0.68 * frac);
      };

      // 2. Input → group arrows & group mini-tables
      drawStageTitle(
        xSplit + sourceW / 2,
        splitBoxes[0].y - titleOffset,
        `Group & Apply (${aggLabel})`,
        pSplitTable
      );
      groups.forEach((g, i) => {
        const sb = splitBoxes[i];
        const yStart = fanSpread(inputY, inputH, i, G);
        const yEnd = sb.cy + (inputY + inputH / 2 - sb.cy) * 0.12;
        drawCrispArrow(xInput + sourceW + arrowPad, yStart, xSplit - arrowPad, yEnd, pSplitArrow);
        drawNotebookTable(xSplit, sb.y, splitData[i], sourceSpec, pSplitTable, 0.96 + 0.04 * pSplitTable);
      });

      // 3. Group → Combine arrows & Combine table
      splitBoxes.forEach((sb, i) => {
        const yStart = sb.cy + (combineY + combineH / 2 - sb.cy) * 0.12;
        const yEnd = fanSpread(combineY, combineH, i, G);
        drawCrispArrow(xSplit + sourceW + arrowPad, yStart, xCombine - arrowPad, yEnd, pCombineArrow);
      });
      drawStageTitle(xCombine + resultW / 2, combineY - titleOffset, 'Combine', pCombineTable);
      drawNotebookTable(xCombine, combineY, combineRows, resultSpec, pCombineTable, 0.96 + 0.04 * pCombineTable);
    };

    // ── Main Frame Dispatcher ─────────────────────────────────────────
    const renderFrame = () => {
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = C_.light;
      ctx.fillRect(0, 0, CW, CH);

      if (!viz) {
        ctx.restore();
        return;
      }

      if (isScrubbingRef.current) {
        anim = animProgressRef.current;
      } else if (prefersReducedMotion) {
        // Skip the sweep entirely — show the finished state, no auto-replay loop.
        anim = 1;
        animProgressRef.current = anim;
        setStepIndex(100);
      } else {
        anim = anim + 0.012 * speedRef.current;
        if (anim >= 1) {
          if (isAutoReplayRef.current) {
            anim = 0;
          } else {
            anim = 1;
          }
        }
        animProgressRef.current = anim;
        setStepIndex(Math.round(anim * 100));
      }

      const t = viz.target;

      const dfKeys = Object.keys(viz.dfs).filter((k) => k !== t.out);

      if (t.mode === 'groupby' && t.groupby && t.groupby.groups && t.groupby.groups.length > 0) {
        drawGroupBy(t.groupby, anim);
      } else if (t.before) {
        const column = t.result.columns.indexOf(t.column);
        const left = drawGridTable(52, 108, t.before, 'Before · ' + t.source, C_.mid);
        const width = Math.min(80 * (t.result.columns.length + 1), CW * 0.40);
        const right = CW - 52 - width;
        drawGridTable(right, 108, t.result, 'After · ' + t.source, C_.dark, null, column < 0 ? null : [column], anim);
        const y = 108 + left.height / 2;
        arrow(62 + left.width, y, right - 10, y, anim, C_.blue, 2, true);
      } else if ((t.mode === 'align' || t.mode === 'concat' || dfKeys.length >= 2) && dfKeys.length >= 2) {
        const nameA = dfKeys[0];
        const nameB = dfKeys[1];
        const dfA = viz.dfs[nameA];
        const dfB = viz.dfs[nameB];
        const resDf = t.result || viz.dfs[t.out];

        if (t.mode === 'concat') {
          drawConcat(nameA, dfA, nameB, dfB, resDf, anim);
        } else {
          drawAlign(nameA, dfA, nameB, dfB, resDf, anim);
        }
      } else {
        const srcDf = viz.dfs[t.source] || Object.values(viz.dfs)[0];
        const resDf = t.result || viz.dfs[t.out];

        const oy = 80;
        const ox = 54;

        const activeRows = t.active_rows || null;
        const activeCols = t.active_cols || null;
        const sBox = drawGridTable(ox, oy, srcDf, t.source, C_.mid, activeRows, activeCols, 1.0);
        const ox2 = CW - 54 - (resDf.columns.length + 1) * sBox.cellW;

        const rBox = drawGridTable(ox2, oy, resDf, `${t.out} = ${t.expr}`, C_.dark, null, null, anim);

        let c0 = 0;
        let c1 = srcDf.columns.length;
        if (activeCols && activeCols.length > 0) {
          c0 = Math.min(...activeCols);
          c1 = Math.max(...activeCols) + 1;
        }

        let r0 = 0;
        let r1 = srcDf.data.length;
        if (activeRows && activeRows.length > 0) {
          r0 = Math.min(...activeRows);
          r1 = Math.max(...activeRows) + 1;
        }

        const sx = ox + (c1 + 1) * sBox.cellW;
        const topY = oy + (r0 + 1) * sBox.cellH;
        const botY = oy + (r1 + 1) * sBox.cellH;

        arrow(sx, topY, ox2, oy + sBox.cellH, anim, C_.blue, 1.8, true);
        arrow(sx, botY, ox2, oy + rBox.height, anim, C_.blue, 1.8, true);
      }

      // Bottom caption overlay
      ctx.save();
      ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(250, 249, 245, 0.92)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(40, CH - 40, CW - 80, 26, 6);
      else ctx.rect(40, CH - 40, CW - 80, 26);
      ctx.fill();

      ctx.fillStyle = C_.dark;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '13px var(--font-sans), sans-serif';
      ctx.fillText(captionFor(viz), 52, CH - 27);
      ctx.restore();

      ctx.restore();

      if (isPlaying && !prefersReducedMotion && (anim < 1 || isAutoReplayRef.current) && !isScrubbingRef.current) {
        animationFrameId = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    return () => {
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
    };
  }, [viz, replayKey, loading, theme, isPlaying]);

  // ── Actions ────────────────────────────────────────────────────────────
  const handleReplay = () => {
    isScrubbingRef.current = false;
    animProgressRef.current = 0;
    setStepIndex(0);
    setIsPlaying(true);
    setReplayKey((k) => k + 1);
  };

  const togglePlay = () => {
    if (stepIndex >= 100) {
      handleReplay();
      return;
    }
    isScrubbingRef.current = false;
    setIsPlaying((p) => !p);
  };

  const handleJumpFirst = () => {
    setStepIndex(0);
    animProgressRef.current = 0;
    isScrubbingRef.current = true;
    setIsPlaying(false);
    setReplayKey((k) => k + 1);
  };

  const handleStepPrev = () => {
    setStepIndex((s) => {
      const next = Math.max(0, s - 25);
      animProgressRef.current = next / 100;
      return next;
    });
    isScrubbingRef.current = true;
    setIsPlaying(false);
    setReplayKey((k) => k + 1);
  };

  const handleStepNext = () => {
    setStepIndex((s) => {
      const next = Math.min(100, s + 25);
      animProgressRef.current = next / 100;
      return next;
    });
    isScrubbingRef.current = true;
    setIsPlaying(false);
    setReplayKey((k) => k + 1);
  };

  const handleJumpLast = () => {
    setStepIndex(100);
    animProgressRef.current = 1;
    isScrubbingRef.current = true;
    setIsPlaying(false);
    setReplayKey((k) => k + 1);
  };

  const handleScrubberChange = (e) => {
    const val = Number(e.target.value);
    setStepIndex(val);
    animProgressRef.current = val / 100;
    isScrubbingRef.current = true;
    setIsPlaying(false);
    setReplayKey((k) => k + 1);
  };

  const handleMouseMove = (e) => {
    if (!isLaserActive || !canvasRef.current || !laserRef.current) return;
    const rect = canvasRef.current.parentElement.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    laserRef.current.style.left = `${x}%`;
    laserRef.current.style.top = `${y}%`;
    laserRef.current.style.display = 'block';
  };

  const handleMouseLeave = () => {
    if (laserRef.current) laserRef.current.style.display = 'none';
  };

  const toggleFullscreen = () => {
    const container = canvasRef.current?.parentElement;
    if (!container) return;
    if (!document.fullscreenElement) {
      if (container.requestFullscreen) container.requestFullscreen();
      setIsFullscreen(true);
    } else {
      if (document.exitFullscreen) document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  const handleCopyImage = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        alert('Image copied to clipboard!');
      });
    } catch (e) {
      console.error(e);
    }
  };

  const handleCopySlidesUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      alert('URL copied to clipboard! In Google Slides: Insert → Image → By URL, then paste.');
    } catch (e) {
      console.error(e);
    }
  };

  const handleReset = () => {
    setCode(DEFAULT_CODE);
    setSpeed(1);
    run(DEFAULT_CODE);
  };

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `pandas-${viz ? viz.target.mode : 'df'}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const dirty = applied !== null && code !== applied;
  const shapes = viz && viz.dfs
    ? Object.entries(viz.dfs).map(([name, df]) => `${name}: ${df.shape[0]}×${df.shape[1]}`)
    : [];

  const isSplit = layout === 'split';

  return (
    <div
      ref={splitContainerRef}
      className={`numpy-vis-container ${isSplit ? 'layout-split' : ''} ${isResizing ? 'is-dragging' : ''}`}
      style={
        isSplit
          ? {
              display: 'grid',
              gridTemplateColumns: `${splitRatio}fr 8px ${100 - splitRatio}fr`,
              gap: '12px',
              alignItems: 'start',
              width: '100%',
            }
          : {
              display: 'flex',
              flexDirection: 'column',
              gap: '20px',
              width: '100%',
            }
      }
    >
      <div className="numpy-vis-sidebar">
        <div className="control-section">
          <h3>Code</h3>
          <div style={{ marginBottom: 12 }}>
            <CodeEditor
              value={code}
              onChange={setCode}
              filename="pandas_script.py"
              palette={theme}
              onKeyDown={handleEditorKeyDown}
            />
          </div>
          {error && <div className="error-box">{error}</div>}
          <button
            className={`numpy-action-btn ${dirty ? 'is-dirty' : ''}`}
            onClick={() => run()}
            disabled={loading}
          >
            {loading ? 'Running…' : <>▶ Run <span className="kbd">⌘↵</span></>}
          </button>
          <div className="note">
            Your snippet runs real Pandas on the server. Build DataFrames/Series, then end with an expression to animate — index alignment (<code>a + b</code>), concat (<code>pd.concat([a, b])</code>), column selection (<code>df[['price']]</code>), or mask (<code>df[df['price'] &gt;= 450]</code>).
          </div>
          {shapes.length > 0 && (
            <div className="shape-tags">
              {shapes.map((s) => (
                <span className="shape-tag" key={s}>
                  {s}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="control-section">
          <h3>Examples</h3>
          <div className="mode-grid">
            {EXAMPLES.map((ex) => (
              <button
                key={ex.name}
                className={`mode-btn ${code === ex.code ? 'active' : ''}`}
                onClick={() => loadExample(ex.code)}
              >
                {ex.name}
              </button>
            ))}
          </div>
        </div>

        <div className="control-section">
          <h3>Concept detected</h3>
          {viz ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span
                className="shape-tag"
                style={{
                  background: 'var(--brand-blue-bg)',
                  color: 'var(--brand-blue)',
                  border: '1px solid var(--brand-blue-border)',
                  fontWeight: 600,
                  fontSize: '12px',
                  alignSelf: 'flex-start',
                }}
              >
                {MODE_LABEL[viz.target.mode] || viz.target.mode}
              </span>
              <div className="expr">{colorExpr(labelOf(viz))}</div>
              <div className="note">{viz.target.before
                ? `Read the table from left to right. The highlighted column stores the result of ${viz.target.expr} for each row.`
                : noteFor(viz.target.mode)}</div>
            </div>
          ) : (
            <div className="note">Run some Pandas code to detect concept and animate data transformation.</div>
          )}
        </div>

        <div className="control-section">
          <h3>Playback</h3>
          <div className="control-group">
            <label>Animation speed</label>
            <div className="slider-container">
              <input
                type="range"
                min="0.2"
                max="3"
                step="0.1"
                value={speed}
                onChange={(e) => {
                  setSpeed(parseFloat(e.target.value));
                  setReplayKey((k) => k + 1);
                }}
              />
              <span className="value-display">{Number(speed).toFixed(1)}</span>
            </div>
          </div>
        </div>

        <div className="control-section">
          <h3>Actions</h3>
          <div className="button-row">
            <button className="numpy-action-btn secondary" onClick={handleReplay}>
              ↻ Replay
            </button>
            <button className="numpy-action-btn secondary" onClick={handleReset}>
              Reset
            </button>
          </div>
          <button className="numpy-action-btn tertiary" style={{ marginTop: '8px' }} onClick={handleDownload}>
            ⬇ Download PNG
          </button>
        </div>
      </div>

      {isSplit && (
        <div
          className="split-resizer"
          onMouseDown={onMouseDown}
          onDoubleClick={onResetSplit}
          title="Drag to resize columns • Double-click to reset (33/67)"
          role="separator"
          aria-orientation="vertical"
        >
          <div className="resizer-handle" />
        </div>
      )}

      <div className="numpy-vis-canvas-area">
        <div
          className={`numpy-vis-canvas-container ${isFullscreen ? 'is-fullscreen' : ''} ${isLaserActive ? 'laser-mode' : ''}`}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
        >
          <canvas ref={canvasRef} />
          {isLaserActive && (
            <div
              ref={laserRef}
              className="virtual-laser-pointer"
              style={{ left: '50%', top: '50%', display: 'none' }}
            />
          )}

          {isFullscreen && (
            <>
              <button
                type="button"
                className="fullscreen-exit-btn"
                onClick={toggleFullscreen}
                title="Exit Fullscreen (Esc)"
              >
                ✕
              </button>

              <div className="fullscreen-controls-bar">
                <div className="fs-controls-left">
                  <button
                    type="button"
                    className="player-btn fs-btn"
                    onClick={handleStepPrev}
                    disabled={stepIndex === 0}
                    title="Previous Step"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    className="player-btn fs-btn play-pause-btn"
                    onClick={togglePlay}
                    title={isPlaying ? "Pause" : "Play"}
                  >
                    {isPlaying ? (
                      <svg viewBox="0 0 24 24" fill="currentColor">
                        <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="currentColor">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    )}
                  </button>

                  <button
                    type="button"
                    className="player-btn fs-btn"
                    onClick={handleStepNext}
                    disabled={stepIndex === 100}
                    title="Next Step"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
                    </svg>
                  </button>

                  <span className="fs-step-indicator">
                    Step <strong>{Math.min(4, Math.floor(stepIndex / 25) + 1)}</strong> of 4
                  </span>
                </div>

                <div className="fs-controls-scrubber">
                  <input
                    type="range"
                    className="player-slider fs-slider"
                    min={0}
                    max={100}
                    value={stepIndex}
                    onChange={handleScrubberChange}
                  />
                </div>
              </div>
            </>
          )}
          {!viz && (
            <div className="vis-empty-state">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
              </svg>
              {loading ? (
                <>
                  <h4>Running your Pandas…</h4>
                  <p>DataFrame calculations are executing on the server.</p>
                </>
              ) : (
                <>
                  <h4>Nothing to visualize yet</h4>
                  <p>Pick an example or write your own, then press Run to animate it.</p>
                </>
              )}
            </div>
          )}
        </div>

        {/* Slide & Frame Stepper Controller — Same as Code Explainer */}
        <div className="slide-controller" style={{ marginTop: '16px' }}>
          <div className="player-toolbar">
            <button
              type="button"
              className="player-btn"
              onClick={handleJumpFirst}
              disabled={stepIndex === 0}
              title="First Step"
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" />
              </svg>
            </button>

            <button
              type="button"
              className="player-btn"
              onClick={handleStepPrev}
              disabled={stepIndex === 0}
              title="Previous Step"
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
              </svg>
            </button>

            <button
              type="button"
              className="player-btn play-pause-btn"
              onClick={togglePlay}
              title={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? (
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              className="player-btn"
              onClick={handleStepNext}
              disabled={stepIndex === 100}
              title="Next Step"
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
              </svg>
            </button>

            <button
              type="button"
              className="player-btn"
              onClick={handleJumpLast}
              disabled={stepIndex === 100}
              title="Last Step"
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" />
              </svg>
            </button>

            <button
              type="button"
              className={`player-btn ${isAutoReplay ? 'active' : ''}`}
              onClick={() => setIsAutoReplay((r) => !r)}
              title={isAutoReplay ? "Auto Replay ON (Looping)" : "Auto Replay OFF"}
              style={isAutoReplay ? { color: 'var(--accent)', borderColor: 'var(--accent)' } : {}}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          </div>

          <div className="player-scrubber">
            <span className="step-counter">
              Step <strong>{Math.min(4, Math.floor(stepIndex / 25) + 1)}</strong> of 4
            </span>
            <input
              type="range"
              className="player-slider"
              min={0}
              max={100}
              value={stepIndex}
              onChange={handleScrubberChange}
            />
          </div>
        </div>

        {/* Action Buttons Row — Exact same 5 buttons as Code Explainer */}
        <div className="actions-row">
          <button type="button" className="secondary" onClick={handleCopyImage} title="Copy Canvas Image to Clipboard">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
            Copy GIF
          </button>

          <button type="button" className="secondary" onClick={handleDownload} title="Download PNG Screenshot">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Download GIF
          </button>

          <button type="button" className="secondary" onClick={handleCopySlidesUrl} title="Copy URL for Google Slides">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
            </svg>
            Copy URL for Google Slides
          </button>

          <button
            type="button"
            className={`secondary ${isLaserActive ? 'active-laser' : ''}`}
            onClick={() => setIsLaserActive((prev) => !prev)}
            title="Toggle Virtual Laser Pointer for Presentations"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" fill="currentColor" />
              <circle cx="12" cy="12" r="8" strokeDasharray="3 3" />
            </svg>
            {isLaserActive ? 'Laser Pointer ON' : 'Laser Pointer'}
          </button>

          <button type="button" className="secondary" onClick={toggleFullscreen} title="Toggle Fullscreen">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              {isFullscreen ? (
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
              )}
            </svg>
            {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </button>
        </div>
      </div>
    </div>
  );
}
