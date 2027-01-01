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
    fft: 'Gradient magnitude projected onto columns and rows, then 1-D FFT (image resampled to 256×256 so 2×2 / 4×4 / 8×8 grid spacings land on bins k = 2 / 4 / 8). Sharp tile boundaries show up as a harmonic comb at multiples of the grid size; the vote card scores each candidate grid by the mean height of its first four harmonics (k, 2k, 3k, 4k) against the dashed spectral floor.',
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
    } else if (state.stage === 'fft') {
      renderFftStage(ctx);
    } else if (state.stage === 'input') {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(state.sampleCanvas, 0, 0, mainCanvas.width, mainCanvas.height);
    } else {
      const c = makeStageCanvas(state.stage);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(c, 0, 0, mainCanvas.width, mainCanvas.height);
    }
    if (!state.gridN && state.stage === 'input') {
      stageCaption.textContent = 'Uploaded image, resized to fit 224×224. The pipeline runs on it exactly as on the generated samples; the true grid size is unknown.';
    } else {
      stageCaption.textContent = CAPTIONS[state.stage].replace('{n}', String(state.gridN));
    }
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
      state.gridN ? 'Generated ' + state.gridN + '×' + state.gridN + ' sample' : 'Uploaded image (224×224)',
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

  // ---------------------------------------------------------------------
  // v2 · FFT piece sizing + grid-size vote + custom upload
  // ---------------------------------------------------------------------
  const FFT_N = 256; // 224 zero-padded to 256 for a radix-2 FFT
  const CANDIDATES = [2, 4, 8];

  function fft1d(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (inverse ? 2 : -2) * Math.PI / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const ur = re[i + k], ui = im[i + k];
          const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
          const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
          re[i + k] = ur + vr; im[i + k] = ui + vi;
          re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
          const ncr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }

  function fftProfiles() {
    // Resample the current image to 256x256 so the generated samples' tile
    // spacings (112/56/28 px -> 128/64/32 px) land on exact integer FFT bins
    // k = 2, 4, 8. Project the gradient magnitude onto columns and rows, then
    // FFT each 1-D projection: tile boundaries are periodic spikes, so the
    // spectrum shows a harmonic comb at multiples of the grid size.
    // This is a browser-side variant of the repo's frequency-domain sizing,
    // not a port of its exact code.
    const rc = document.createElement('canvas');
    rc.width = FFT_N; rc.height = FFT_N;
    const rctx = rc.getContext('2d', { willReadFrequently: true });
    rctx.imageSmoothingEnabled = true;
    rctx.drawImage(state.sampleCanvas, 0, 0, FFT_N, FFT_N);
    const data = rctx.getImageData(0, 0, FFT_N, FFT_N).data;
    const gray = new Uint8Array(FFT_N * FFT_N);
    for (let i = 0, p = 0; i < FFT_N * FFT_N; i++, p += 4) {
      gray[i] = Math.floor((data[p] + data[p + 1] + data[p + 2]) / 3);
    }
    const colE = new Float64Array(FFT_N), rowE = new Float64Array(FFT_N);
    for (let y = 1; y < FFT_N - 1; y++) {
      for (let x = 1; x < FFT_N - 1; x++) {
        const gx = Math.abs(gray[y * FFT_N + x + 1] - gray[y * FFT_N + x - 1]);
        const gy = Math.abs(gray[(y + 1) * FFT_N + x] - gray[(y - 1) * FFT_N + x]);
        const m = Math.hypot(gx, gy);
        colE[x] += m;
        rowE[y] += m;
      }
    }
    const re = new Float64Array(FFT_N), im = new Float64Array(FFT_N);
    const spectrum = (vec) => {
      re.set(vec); im.fill(0);
      fft1d(re, im, false);
      const prof = new Float64Array(FFT_N / 2);
      for (let k = 0; k < FFT_N / 2; k++) prof[k] = re[k] * re[k] + im[k] * im[k];
      return prof;
    };
    const profH = spectrum(colE); // horizontal periodicity (vertical tile lines)
    const profV = spectrum(rowE); // vertical periodicity (horizontal tile lines)
    const mean = (prof) => {
      let s = 0;
      for (let k = 2; k < 60; k++) s += prof[k];
      return s / 58 || 1;
    };
    // Mean height of the first four harmonics (g, 2g, 3g, 4g) relative to
    // the spectral floor. Fewer harmonics than a long comb keeps a coarse
    // candidate (e.g. 2x2 over a 4x4 image) from collecting unrelated peaks.
    const combScore = (prof, g) => {
      const m = mean(prof);
      let s = 0;
      for (let k = g; k <= 4 * g; k += g) s += prof[k] / m;
      return s / 4;
    };
    return { profH, profV, combScore, mean };
  }

  function nearestCandidate(v) {
    let best = CANDIDATES[0], bd = Infinity;
    for (const c of CANDIDATES) {
      const d = Math.abs(v - c);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // --- detector 1: dark-line projection (Hough-style line counting) ---
  function detectByLineProjection() {
    const gray = grayscaleOf(state.sampleCanvas);
    const dark = (v) => v < 90;
    const colSums = new Float64Array(S), rowSums = new Float64Array(S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (dark(gray[y * S + x])) { colSums[x]++; rowSums[y]++; }
      }
    }
    const strongLines = (sums) => {
      let count = 0;
      let inLine = false;
      for (let x = 0; x < S; x++) {
        const on = sums[x] > S * 0.55;
        if (on && !inLine) { count++; inLine = true; }
        if (!on) inLine = false;
      }
      return count;
    };
    const linesX = strongLines(colSums), linesY = strongLines(rowSums);
    return nearestCandidate((linesX + linesY) / 2 + 1);
  }

  // --- detector 2: dominant connected region (components idea) ---
  function detectByDominantRegion() {
    const gray = grayscaleOf(state.sampleCanvas);
    const seen = new Uint8Array(S * S);
    let best = 0;
    const stack = [];
    for (let i = 0; i < S * S; i++) {
      if (seen[i] || gray[i] < 90) continue;
      let area = 0;
      stack.push(i); seen[i] = 1;
      while (stack.length) {
        const p = stack.pop(); area++;
        const px = p % S, py = (p - px) / S;
        const push = (q) => { if (q >= 0 && q < S * S && !seen[q] && gray[q] >= 90) { seen[q] = 1; stack.push(q); } };
        if (px > 0) push(p - 1);
        if (px < S - 1) push(p + 1);
        if (py > 0) push(p - S);
        if (py < S - 1) push(p + S);
      }
      if (area > best) best = area;
    }
    return nearestCandidate(Math.round(S / Math.sqrt(best)));
  }

  // --- detector 3: FFT harmonic-comb score (the repo's spectrum method) ---
  function detectByFft() {
    const { profH, profV, combScore } = fftProfiles();
    let best = null, bestScore = 0;
    for (const g of CANDIDATES) {
      const score = (combScore(profH, g) + combScore(profV, g)) / 2;
      if (score > bestScore) { bestScore = score; best = g; }
    }
    // require the winning comb to stand clearly above the spectral floor
    return bestScore >= 1.8 ? best : null;
  }

  // --- detector 4: density survivor at the current threshold ---
  function detectByDensity() {
    const passX = state.dx.filter((d) => d.density >= state.threshold).map((d) => d.i);
    const passY = state.dy.filter((d) => d.density >= state.threshold).map((d) => d.i);
    let best = null;
    for (const g of CANDIDATES) {
      const need = [];
      for (let i = 1; i < g; i++) need.push((i * CELLS) / g);
      const okX = need.every((i) => passX.includes(i));
      const okY = need.every((i) => passY.includes(i));
      if (okX && okY) best = g; // largest grid whose every interior line survives
    }
    return best;
  }

  function renderVotes() {
    const host = document.getElementById('voteGrid');
    if (!host) return;
    const votes = [
      { name: 'line projection', est: detectByLineProjection(), note: 'dark-line counting' },
      { name: 'dominant region', est: detectByDominantRegion(), note: 'largest component' },
      { name: 'FFT harmonic comb', est: detectByFft(), note: 'first 4 harmonics' },
      { name: 'density survivor', est: detectByDensity(), note: 'lines ≥ threshold' },
    ];
    const counts = new Map();
    votes.forEach((v) => { if (v.est !== null) counts.set(v.est, (counts.get(v.est) || 0) + 1); });
    let majority = null, bestCount = 0;
    counts.forEach((c, g) => { if (c > bestCount) { bestCount = c; majority = g; } });
    host.textContent = '';
    votes.forEach((v) => {
      const card = document.createElement('div');
      card.className = 'vote-card ' + (v.est === majority ? 'agree' : (v.est === null ? 'dissent' : ''));
      const name = document.createElement('div');
      name.className = 'v-name';
      name.textContent = v.name + ' · ' + v.note;
      const est = document.createElement('div');
      est.className = 'v-est';
      est.innerHTML = v.est === null ? '—' : v.est + '×' + v.est + ' <small>grid</small>';
      card.append(name, est);
      host.append(card);
    });
    const verdict = document.createElement('p');
    verdict.className = 'vote-verdict';
    verdict.innerHTML = majority === null
      ? 'No majority — the detectors disagree on this image at this threshold.'
      : 'Majority vote: <strong>' + majority + '×' + majority + '</strong> (' + bestCount + ' of ' + votes.length +
        ' detectors' + (state.gridN === majority ? ' — matches the sample' : '') + ').';
    host.append(verdict);
    const note = document.getElementById('voteNote');
    if (note) {
      let msg;
      if (!state.gridN) {
        msg = majority === null
          ? 'Your uploaded image: the detectors disagree at this threshold — the true grid size is unknown.'
          : 'Your uploaded image votes ' + majority + '×' + majority + ' (' + bestCount + ' of ' + votes.length +
            ' detectors) — the true grid size is unknown, so this is an estimate, not a verified result.';
      } else {
        msg = state.gridN === majority
          ? 'The vote agrees with the generated sample (true grid ' + state.gridN + '×' + state.gridN + ').'
          : 'The vote says ' + majority + '×' + majority + ' while the sample was generated at ' + state.gridN +
            '×' + state.gridN + ' — try moving the density threshold, or upload your own image.';
      }
      note.textContent = msg + ' Estimates recompute on every sample, threshold and upload change.';
    }
  }

  function renderFftStage(ctx) {
    const { profH, profV, mean } = fftProfiles();
    const W = mainCanvas.width, H = mainCanvas.height;
    const pad = 34;
    const plotW = W - pad * 2, plotH = (H - pad * 3) / 2;
    ctx.fillStyle = '#0B0F1E';
    ctx.fillRect(0, 0, W, H);
    ctx.font = '11px ui-monospace, monospace';

    const drawProfile = (prof, y0, label) => {
      let max = 0;
      for (let k = 2; k < 60; k++) max = Math.max(max, prof[k]);
      const floor = mean(prof);
      const x0 = pad, x1 = W - pad;
      ctx.strokeStyle = 'rgba(255,255,255,.14)';
      ctx.beginPath();
      ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + plotH); ctx.lineTo(x0, y0 + plotH);
      ctx.stroke();
      // spectral floor line (mean power)
      const floorY = y0 + plotH - (Math.log10(1 + floor) / Math.log10(1 + max)) * plotH;
      ctx.strokeStyle = 'rgba(255,255,255,.22)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(x0, floorY); ctx.lineTo(x1, floorY); ctx.stroke();
      ctx.setLineDash([]);
      const grad = ctx.createLinearGradient(0, y0, 0, y0 + plotH);
      grad.addColorStop(0, '#A78BFA');
      grad.addColorStop(1, 'rgba(124,92,255,.25)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(x0, y0 + plotH);
      for (let k = 2; k < 60; k++) {
        const x = x0 + ((k - 2) / 58) * plotW;
        const y = y0 + plotH - (Math.log10(1 + prof[k]) / Math.log10(1 + max)) * plotH;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(x1, y0 + plotH);
      ctx.closePath();
      ctx.fill();
      // mark the candidate grid frequencies k = 2, 4, 8
      const names = { 2: '2×2', 4: '4×4', 8: '8×8' };
      for (const k of CANDIDATES) {
        const x = x0 + ((k - 2) / 58) * plotW;
        ctx.strokeStyle = 'rgba(52,211,153,.55)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + plotH); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#A7F3D0';
        ctx.fillText(names[k], x + 2, y0 + plotH - 4);
      }
      ctx.fillStyle = '#6F7B9C';
      ctx.fillText(label, x0, y0 - 6);
    };
    drawProfile(profH, pad + 12, 'column-projection FFT (vertical tile lines) — k bins 2..59');
    drawProfile(profV, pad * 2 + plotH + 24, 'row-projection FFT (horizontal tile lines) — k bins 2..59');
  }

  // --- custom upload through the same pipeline ---
  const customUpload = document.getElementById('customUpload');
  if (customUpload) {
    customUpload.addEventListener('change', async () => {
      const file = customUpload.files && customUpload.files[0];
      customUpload.value = '';
      const note = document.getElementById('uploadNote');
      if (!file) return;
      try {
        const img = await new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = () => rej(new Error('bad image'));
          i.src = URL.createObjectURL(file);
        });
        const c = document.createElement('canvas');
        c.width = S; c.height = S;
        const cx = c.getContext('2d', { willReadFrequently: true });
        cx.fillStyle = '#18233f';
        cx.fillRect(0, 0, S, S);
        const scale = Math.min(S / img.width, S / img.height);
        cx.drawImage(img, (S - img.width * scale) / 2, (S - img.height * scale) / 2,
          img.width * scale, img.height * scale);
        URL.revokeObjectURL(img.src);
        state.sampleCanvas = c;
        state.gridN = 0; // unknown for uploads
        state.selectedCrop = 0;
        runPipeline();
        state.stage = 'input';
        stageButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.stage === 'input')));
        updateAll();
        if (note) note.textContent = 'Loaded "' + file.name + '" — the pipeline ran on your image; results depend on the image, no accuracy is claimed.';
      } catch (e) {
        if (note) note.textContent = 'Could not load that image.';
      }
    });
  }

  const originalUpdateAll = updateAll;
  updateAll = function () {
    originalUpdateAll();
    renderVotes();
  };
  renderVotes(); // initial sample was loaded before the wrapper existed

})();
