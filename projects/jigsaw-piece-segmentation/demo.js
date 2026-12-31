/* Jigsaw piece segmentation demo.
   Browser re-implementation of the documented pipeline:
   grayscale -> invert-pad border -> Canny(50, 180) -> AND 8x8 candidate mask
   -> morphological close (1x5, 5x1) -> >= threshold density test -> crops.
   The 224x224 sample tiles are generated in the browser (dataset not redistributed). */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const S = 224;          // image size
  const N = S + 2;        // invert-padded size (1-px border)
  const CELLS = 8;        // finest candidate granularity: 8x8
  const SPACING = (N - 2) / CELLS; // 28 px
  const LOW = 50, HIGH = 180;

  // ---------------------------------------------------------------------
  // State / elements
  // ---------------------------------------------------------------------
  const mainCanvas = $('mainCanvas');
  const stageCaption = $('stageCaption');
  const sampleButtons = Array.from(document.querySelectorAll('[data-grid]'));
  const stageButtons = Array.from(document.querySelectorAll('[data-stage]'));
  const thresholdInput = $('threshold');
  const thresholdOut = $('thresholdOut');
  const densityX = $('densityX');
  const densityY = $('densityY');
  const resultChips = $('resultChips');
  const cropGrid = $('cropGrid');
  const focusColor = $('focusColor');
  const focusEdge = $('focusEdge');
  const focusTitle = $('focusTitle');

  const state = {
    gridN: 4,
    stage: 'input',
    threshold: 0.50,
    sampleCanvas: null,
    padded: null,
    edges: null,        // padded edge map (0/255)
    edgesInner: null,   // 224x224 edge map
    gridEdges: null,    // padded grid_edges after closing
    dx: [],             // vertical candidate densities (i=1..7)
    dy: [],             // horizontal candidate densities
    crops: [],
    selectedCrop: 0,
  };

  // ---------------------------------------------------------------------
  // Deterministic sample generator (generated tiles, not the dataset)
  // ---------------------------------------------------------------------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const PALETTE = [
    '#F4A261', '#2A9D8F', '#E76F51', '#E9C46A', '#7C5CFF', '#3B82F6',
    '#F472B6', '#34D399', '#FBBF24', '#FB7185', '#60A5FA', '#A78BFA',
    '#38BDF8', '#F97316', '#10B981', '#EC4899',
  ];

  function makeSample(gridN) {
    const canvas = document.createElement('canvas');
    canvas.width = S; canvas.height = S;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const rnd = mulberry32(9001 + gridN * 131);
    const cell = S / gridN;

    ctx.fillStyle = '#18233f';
    ctx.fillRect(0, 0, S, S);

    // Flat colour tiles with a couple of lighter blobs each.
    for (let r = 0; r < gridN; r++) {
      for (let c = 0; c < gridN; c++) {
        const x0 = c * cell, y0 = r * cell;
        const base = PALETTE[Math.floor(rnd() * PALETTE.length)];
        ctx.fillStyle = base;
        ctx.fillRect(x0, y0, cell, cell);
        ctx.save();
        ctx.beginPath(); ctx.rect(x0, y0, cell, cell); ctx.clip();
        for (let b = 0; b < 2; b++) {
          ctx.fillStyle = 'rgba(255,255,255,' + (0.08 + rnd() * 0.12) + ')';
          ctx.beginPath();
          ctx.ellipse(x0 + rnd() * cell, y0 + rnd() * cell, cell * (0.25 + rnd() * 0.3), cell * (0.16 + rnd() * 0.24), rnd() * Math.PI, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Cartoon-ish picture content inside each tile: eyes, branches, stars.
    const stroke = '#141826';
    for (let r = 0; r < gridN; r++) {
      for (let c = 0; c < gridN; c++) {
        const x0 = c * cell, y0 = r * cell;
        ctx.save();
        ctx.beginPath(); ctx.rect(x0, y0, cell, cell); ctx.clip();
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        const count = gridN === 2 ? 3 : 2;
        for (let n = 0; n < count; n++) {
          const cx = x0 + cell * (0.22 + rnd() * 0.56);
          const cy = y0 + cell * (0.22 + rnd() * 0.56);
          const R = cell * (gridN === 4 ? 0.075 + rnd() * 0.06 : 0.10 + rnd() * 0.09);
          const kind = Math.floor(rnd() * 3);
          ctx.strokeStyle = stroke;
          ctx.lineWidth = Math.max(1.5, cell * 0.045);
          if (kind === 0) {
            // eye
            ctx.fillStyle = '#F8FAFC';
            ctx.beginPath(); ctx.ellipse(cx, cy, R * 1.25, R * 0.8, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = stroke;
            ctx.beginPath(); ctx.arc(cx, cy, R * 0.38, 0, Math.PI * 2); ctx.fill();
          } else if (kind === 1) {
            // branch / zigzag
            ctx.beginPath();
            ctx.moveTo(cx - R, cy + R * 0.5);
            ctx.lineTo(cx - R * 0.3, cy - R * 0.6);
            ctx.lineTo(cx + R * 0.2, cy + R * 0.3);
            ctx.lineTo(cx + R, cy - R * 0.7);
            ctx.stroke();
          } else {
            // star / triangle
            ctx.fillStyle = 'rgba(255,255,255,.75)';
            ctx.beginPath();
            ctx.moveTo(cx, cy - R);
            ctx.lineTo(cx + R * 0.9, cy + R * 0.7);
            ctx.lineTo(cx - R * 0.9, cy + R * 0.7);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // True piece boundaries: dark 3-px lines at the tile grid.
    ctx.strokeStyle = '#0B0F1E';
    ctx.lineWidth = 3;
    for (let i = 1; i < gridN; i++) {
      const p = i * cell - 1;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(S, p); ctx.stroke();
    }
    return canvas;
  }

  // ---------------------------------------------------------------------
  // Pipeline steps
  // ---------------------------------------------------------------------
  function grayscaleOf(canvas) {
    const data = canvas.getContext('2d').getImageData(0, 0, S, S).data;
    const gray = new Uint8Array(S * S);
    for (let i = 0, p = 0; i < S * S; i++, p += 4) {
      gray[i] = Math.floor((data[p] + data[p + 1] + data[p + 2]) / 3);
    }
    return gray;
  }

  function padInverted(gray) {
    const out = new Uint8Array(N * N);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        out[(y + 1) * N + (x + 1)] = gray[y * S + x];
      }
    }
    for (let x = 0; x < S; x++) {
      out[0 * N + (x + 1)] = 255 - gray[0 * S + x];
      out[(N - 1) * N + (x + 1)] = 255 - gray[(S - 1) * S + x];
    }
    for (let y = 0; y < S; y++) {
      out[(y + 1) * N + 0] = 255 - gray[y * S + 0];
      out[(y + 1) * N + (N - 1)] = 255 - gray[y * S + (S - 1)];
    }
    out[0] = 255 - gray[0];
    out[N - 1] = 255 - gray[S - 1];
    out[(N - 1) * N] = 255 - gray[(S - 1) * S];
    out[(N - 1) * N + (N - 1)] = 255 - gray[S * S - 1];
    return out;
  }

  function canny(src) {
    const gx = new Float32Array(N * N), gy = new Float32Array(N * N);
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        const tl = src[(y - 1) * N + x - 1], tc = src[(y - 1) * N + x], tr = src[(y - 1) * N + x + 1];
        const ml = src[y * N + x - 1], mr = src[y * N + x + 1];
        const bl = src[(y + 1) * N + x - 1], bc = src[(y + 1) * N + x], br = src[(y + 1) * N + x + 1];
        gx[i] = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
        gy[i] = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      }
    }
    const mag = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) mag[i] = Math.abs(gx[i]) + Math.abs(gy[i]);

    // Non-maximum suppression along the quantised gradient direction.
    const nms = new Uint8Array(N * N);
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        const m = mag[i];
        if (m <= 0) continue;
        let ang = Math.atan2(gy[i], gx[i]) * 180 / Math.PI;
        if (ang < 0) ang += 180;
        let a, b;
        if (ang < 22.5 || ang >= 157.5) { a = mag[i - 1]; b = mag[i + 1]; }
        else if (ang < 67.5) { a = mag[i + N + 1]; b = mag[i - N - 1]; }
        else if (ang < 112.5) { a = mag[i - N]; b = mag[i + N]; }
        else { a = mag[i + N - 1]; b = mag[i - N + 1]; }
        if (m >= a && m >= b) nms[i] = 1;
      }
    }

    // Hysteresis: strong pixels seed, weak pixels connect.
    const edges = new Uint8Array(N * N);
    const stack = [];
    for (let i = 0; i < N * N; i++) {
      if (nms[i] && mag[i] >= HIGH) { edges[i] = 255; stack.push(i); }
    }
    while (stack.length) {
      const i = stack.pop();
      const y = Math.floor(i / N), x = i % N;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= N || ny < 0 || ny >= N) continue;
          const j = ny * N + nx;
          if (!edges[j] && nms[j] && mag[j] >= LOW) {
            edges[j] = 255;
            stack.push(j);
          }
        }
      }
    }
    return edges;
  }

  function candidatePos(i) { return Math.round(1 + i * SPACING); }

  function buildGridMask() {
    const mask = new Uint8Array(N * N);
    for (let i = 1; i <= CELLS; i++) {
      const p = candidatePos(i);
      for (let k = 0; k < N; k++) {
        mask[p * N + k] = 255; // horizontal line y = p
        mask[k * N + p] = 255; // vertical line x = p
      }
    }
    for (let k = 0; k < N; k++) {
      mask[0 * N + k] = 255; mask[(N - 1) * N + k] = 255;
      mask[k * N + 0] = 255; mask[k * N + (N - 1)] = 255;
    }
    return mask;
  }

  function morph1D(src, horizontal, dilate) {
    const out = new Uint8Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let best = dilate ? 0 : 255;
        for (let k = -2; k <= 2; k++) {
          let nx = x, ny = y;
          if (horizontal) nx = Math.min(N - 1, Math.max(0, x + k));
          else ny = Math.min(N - 1, Math.max(0, y + k));
          const v = src[ny * N + nx];
          if (dilate ? v > best : v < best) best = v;
        }
        out[y * N + x] = best;
      }
    }
    return out;
  }

  function closeGridEdges(bin) {
    let out = morph1D(bin, true, true);    // dilate 1x5
    out = morph1D(out, true, false);       // erode 1x5
    out = morph1D(out, false, true);       // dilate 5x1
    out = morph1D(out, false, false);      // erode 5x1
    return out;
  }

  function runPipeline() {
    const gray = grayscaleOf(state.sampleCanvas);
    state.padded = padInverted(gray);
    state.edges = canny(state.padded);

    // 224x224 inner edge map for display and edge crops.
    const inner = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        inner[y * S + x] = state.edges[(y + 1) * N + (x + 1)];
      }
    }
    state.edgesInner = inner;

    const mask = buildGridMask();
    const masked = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) masked[i] = state.edges[i] & mask[i];
    state.gridEdges = closeGridEdges(masked);

    // Measure density on the 7 interior candidate lines each way
    // (line index 1..7; the 8th coincides with the frame).
    state.dx = [];
    state.dy = [];
    for (let i = 1; i < CELLS; i++) {
      const p = candidatePos(i);
      let cx = 0, cy = 0;
      for (let k = 1; k < N - 1; k++) {
        if (state.gridEdges[k * N + p]) cx += 1;
        if (state.gridEdges[p * N + k]) cy += 1;
      }
      state.dx.push({ i, pos: p, density: cx / S });
      state.dy.push({ i, pos: p, density: cy / S });
    }
  }

  // ---------------------------------------------------------------------
  // ImageData helpers
  // ---------------------------------------------------------------------
  function edgeImageData(inner) {
    const img = new ImageData(S, S);
    for (let i = 0, p = 0; i < S * S; i++, p += 4) {
      const v = inner[i] ? 255 : 0;
      img.data[p] = v; img.data[p + 1] = v; img.data[p + 2] = v; img.data[p + 3] = 255;
    }
    return img;
  }

  function makeStageCanvas(kind) {
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    if (kind === 'edges') {
      ctx.putImageData(edgeImageData(state.edgesInner), 0, 0);
    } else if (kind === 'masked') {
      const inner = new Uint8Array(S * S);
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) inner[y * S + x] = state.gridEdges[(y + 1) * N + (x + 1)];
      }
      ctx.putImageData(edgeImageData(inner), 0, 0);
    }
    return c;
  }

  // ---------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------
  const CAPTIONS = {
    input: 'Generated {n}×{n} sample (224×224): flat cartoon-style tiles with picture content crossing candidate lines. The dataset itself is not redistributed.',
    edges: 'Canny (low 50, high 180) on the invert-padded image. Edges from the cartoon picture are everywhere — the real boundaries are buried among them.',
    masked: 'Edges ANDed with the candidate grid at the finest 8×8 spacing (lines every 28 px), then closed with 1×5 and 5×1 kernels.',
    density: 'Each candidate line is kept only if its edge density is at least the threshold. Green = kept, red = rejected; the image frame is always kept.',
  };

  function renderMain() {
    const ctx = mainCanvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, mainCanvas.width, mainCanvas.height);

    if (state.stage === 'density') {
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.42;
      ctx.drawImage(state.sampleCanvas, 0, 0, mainCanvas.width, mainCanvas.height);
      ctx.globalAlpha = 1;
      const scale = mainCanvas.width / S;
      for (const d of state.dx) {
        const pass = d.density >= state.threshold;
        const x = (d.pos - 1) * scale;
        ctx.strokeStyle = pass ? '#34D399' : '#F87171';
        ctx.globalAlpha = pass ? 0.95 : 0.65;
        ctx.lineWidth = pass ? 3 : 1.5;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, mainCanvas.height); ctx.stroke();
      }
      for (const d of state.dy) {
        const pass = d.density >= state.threshold;
        const y = (d.pos - 1) * scale;
        ctx.strokeStyle = pass ? '#34D399' : '#F87171';
        ctx.globalAlpha = pass ? 0.95 : 0.65;
        ctx.lineWidth = pass ? 3 : 1.5;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(mainCanvas.width, y); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else if (state.stage === 'input') {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(state.sampleCanvas, 0, 0, mainCanvas.width, mainCanvas.height);
    } else {
      const c = makeStageCanvas(state.stage);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(c, 0, 0, mainCanvas.width, mainCanvas.height);
    }
    stageCaption.textContent = CAPTIONS[state.stage].replace('{n}', String(state.gridN));
  }

  function densityItem(d, axis) {
    const pass = d.density >= state.threshold;
    const li = document.createElement('li');
    li.className = 'density-item ' + (pass ? 'pass' : 'fail');
    const head = document.createElement('div');
    head.className = 'd-head';
    const lab = document.createElement('span');
    lab.className = 'd-label';
    lab.textContent = axis + ' = ' + (d.pos - 1);
    const val = document.createElement('span');
    val.className = 'd-val';
    val.textContent = Math.round(d.density * 100) + '%';
    head.append(lab, val);
    const bar = document.createElement('div');
    bar.className = 'density-bar';
    const fill = document.createElement('i');
    fill.style.width = Math.min(100, Math.round(d.density * 100)) + '%';
    bar.append(fill);
    const flag = document.createElement('div');
    flag.className = 'd-flag';
    flag.textContent = pass ? 'kept' : 'rejected';
    li.append(head, bar, flag);
    return li;
  }

  function renderDensity() {
    densityX.textContent = '';
    densityY.textContent = '';
    for (const d of state.dx) densityX.append(densityItem(d, 'x'));
    for (const d of state.dy) densityY.append(densityItem(d, 'y'));
    renderChips();
  }

  function renderChips() {
    const accX = state.dx.filter((d) => d.density >= state.threshold).length;
    const accY = state.dy.filter((d) => d.density >= state.threshold).length;
    const cols = accX + 1, rows = accY + 1;
    const chips = [
      'Generated ' + state.gridN + '×' + state.gridN + ' sample',
      'threshold ' + Math.round(state.threshold * 100) + '%',
      'kept ' + cols + ' vertical · ' + rows + ' horizontal lines',
      cols * rows + ' pieces extracted',
    ];
    resultChips.textContent = '';
    for (const t of chips) {
      const li = document.createElement('li');
      li.className = 'chip';
      li.textContent = t;
      resultChips.append(li);
    }
  }

  // ---------------------------------------------------------------------
  // Crops
  // ---------------------------------------------------------------------
  function rebuildCrops() {
    const sampleCtx = state.sampleCanvas.getContext('2d');
    const acceptedX = state.dx.filter((d) => d.density >= state.threshold).map((d) => d.pos);
    const acceptedY = state.dy.filter((d) => d.density >= state.threshold).map((d) => d.pos);

    const xEdges = [1].concat(acceptedX, [N - 1]);
    const yEdges = [1].concat(acceptedY, [N - 1]);
    const xOj = [0].concat(acceptedX.map((v) => v - 1), [S]);
    const yOj = [0].concat(acceptedY.map((v) => v - 1), [S]);

    const crops = [];
    for (let r = 0; r < yOj.length - 1; r++) {
      for (let c = 0; c < xOj.length - 1; c++) {
        const x0 = xOj[c], x1 = xOj[c + 1];
        const y0 = yOj[r], y1 = yOj[r + 1];
        const w = x1 - x0, h = y1 - y0;
        if (w <= 0 || h <= 0) continue;

        const colorData = sampleCtx.getImageData(x0, y0, w, h);
        // Edge crop from the padded edge map: padded coordinate = original + 1.
        const edgeData = new ImageData(w, h);
        for (let yy = 0; yy < h; yy++) {
          for (let xx = 0; xx < w; xx++) {
            const v = state.edges[(y0 + yy + 1) * N + (x0 + xx + 1)] ? 255 : 0;
            const p = (yy * w + xx) * 4;
            edgeData.data[p] = v; edgeData.data[p + 1] = v; edgeData.data[p + 2] = v; edgeData.data[p + 3] = 255;
          }
        }
        crops.push({ w, h, colorData, edgeData });
      }
    }
    state.crops = crops;
    state.selectedCrop = Math.min(state.selectedCrop, Math.max(0, crops.length - 1));

    cropGrid.textContent = '';
    if (!crops.length) {
      const p = document.createElement('p');
      p.className = 'crop-empty';
      p.textContent = 'No pieces survived.';
      cropGrid.append(p);
      return;
    }
    crops.forEach((crop, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'crop-btn';
      btn.dataset.crop = String(idx);
      btn.setAttribute('aria-label', 'Select piece ' + idx);
      btn.setAttribute('aria-pressed', idx === state.selectedCrop ? 'true' : 'false');
      const c = document.createElement('canvas');
      c.width = crop.w; c.height = crop.h;
      c.getContext('2d').putImageData(crop.colorData, 0, 0);
      const label = document.createElement('span');
      label.textContent = '#' + idx;
      btn.append(c, label);
      btn.addEventListener('click', () => selectCrop(idx));
      cropGrid.append(btn);
    });
    renderFocus();
  }

  function selectCrop(idx) {
    if (idx < 0 || idx >= state.crops.length) return;
    state.selectedCrop = idx;
    cropGrid.querySelectorAll('.crop-btn').forEach((b) => {
      b.setAttribute('aria-pressed', String(Number(b.dataset.crop) === idx));
    });
    renderFocus();
  }

  function renderFocus() {
    const crop = state.crops[state.selectedCrop];
    if (!crop) {
      focusTitle.textContent = 'No piece selected';
      return;
    }
    focusTitle.textContent = 'Piece ' + state.selectedCrop + ' · ' + crop.w + '×' + crop.h + ' px';
    focusColor.width = crop.w; focusColor.height = crop.h;
    focusColor.getContext('2d').putImageData(crop.colorData, 0, 0);
    focusEdge.width = crop.w; focusEdge.height = crop.h;
    focusEdge.getContext('2d').putImageData(crop.edgeData, 0, 0);
    const caps = focusColor.parentElement.querySelector('figcaption');
    const capE = focusEdge.parentElement.querySelector('figcaption');
    if (caps) caps.textContent = 'piece_' + state.selectedCrop + '_orig.png';
    if (capE) capE.textContent = 'piece_' + state.selectedCrop + '_edge.png';
  }

  function updateAll() {
    renderMain();
    renderDensity();
    rebuildCrops();
  }

  function loadSample(gridN) {
    state.gridN = gridN;
    state.sampleCanvas = makeSample(gridN);
    state.selectedCrop = 0;
    runPipeline();
    updateAll();
  }

  // ---------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------
  sampleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      sampleButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');
      loadSample(Number(btn.dataset.grid));
    });
  });

  stageButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      stageButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');
      state.stage = btn.dataset.stage;
      renderMain();
    });
  });

  thresholdInput.addEventListener('input', () => {
    state.threshold = Number(thresholdInput.value) / 100;
    thresholdOut.textContent = thresholdInput.value + '%';
    updateAll();
  });

  loadSample(4);
})();
