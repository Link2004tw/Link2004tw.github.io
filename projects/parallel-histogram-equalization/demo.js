/* Parallel histogram equalization demo.
   - Live equalization: same (R+G+B)/3 grayscale + integer LUT as the C/C++ project, in JS.
   - Benchmarks: static tables copied from report/report.tex (measured, not re-run).
   - Prefix stepper: real block/Exscan arithmetic on the loaded image's histogram. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------------
  // Real benchmark data from report/report.tex (compute time, ms)
  // ---------------------------------------------------------------------
  const WORKERS = [1, 2, 4, 8, 16];
  const BENCH = {
    moon: {
      size: '512×512', pixels: 262144, seq: 0.2371,
      omp: [0.2116, 0.2072, 0.2118, 0.2107, 0.2049],
      mpi: [0.2226, 0.1391, 0.1179, 0.2461, 0.6521],
    },
    clock_motion: {
      size: '400×300', pixels: 120000, seq: 0.1043,
      omp: [0.0939, 0.0914, 0.0963, 0.0973, 0.0961],
      mpi: [0.1354, 0.0659, 0.0669, 0.0984, 0.1669],
    },
    camera: {
      size: '512×512', pixels: 262144, seq: 0.2515,
      omp: [0.2277, 0.3076, 0.2130, 0.2184, 0.2521],
      mpi: [0.2141, 0.1530, 0.1332, 0.1256, 0.2937],
    },
    coins: {
      size: '384×303', pixels: 116352, seq: 0.0913,
      omp: [0.0812, 0.0779, 0.0758, 0.0766, 0.0801],
      mpi: [0.0881, 0.0593, 0.0559, 0.0806, 0.1392],
    },
    page: {
      size: '384×191', pixels: 73344, seq: 0.0614,
      omp: [0.0539, 0.0534, 0.0535, 0.0533, 0.0557],
      mpi: [0.0554, 0.0471, 0.0540, 0.0593, 0.9808],
    },
    test: {
      size: '2000×1956', pixels: 3912000, seq: 3.3918,
      omp: [4.1982, 4.0105, 4.1531, 4.2517, 4.0394],
      mpi: [3.6607, 2.2449, 1.6457, 1.2894, 2.1792],
    },
  };

  // ---------------------------------------------------------------------
  // Element refs
  // ---------------------------------------------------------------------
  const beforeCanvas = $('beforeCanvas');
  const afterCanvas = $('afterCanvas');
  const compare = $('compare');
  const wipe = $('wipe');
  const eqStats = $('eqStats');
  const sampleButtons = Array.from(document.querySelectorAll('[data-sample]'));
  const fileInput = $('fileInput');
  const histCanvas = $('histChart');
  const lutCanvas = $('lutChart');
  const benchCanvas = $('benchChart');
  const benchTip = $('benchTip');
  const benchStats = $('benchStats');
  const benchTableBody = document.querySelector('#benchTable tbody');
  const benchImageButtons = Array.from(document.querySelectorAll('[data-bench-image]'));
  const benchMetricButtons = Array.from(document.querySelectorAll('[data-metric]'));
  const prefixWorkerButtons = Array.from(document.querySelectorAll('[data-workers]'));
  const prefixViz = $('prefixViz');
  const prefixText = $('prefixText');
  const prefixStepCount = $('prefixStepCount');
  const prefixPrev = $('prefixPrev');
  const prefixNext = $('prefixNext');

  const SPLIT_STEPS = 4;
  const state = {
    name: '', width: 0, height: 0, n: 0,
    gray: null, hist: null, histAfter: null, lut: null,
  };
  let benchImage = 'moon';
  let benchMetric = 'time';
  let benchGeom = null;
  let prefixP = 2;
  let prefixStep = 0;

  // ---------------------------------------------------------------------
  // Live equalization
  // ---------------------------------------------------------------------
  function setEqStats(items) {
    eqStats.textContent = '';
    for (const text of items) {
      const li = document.createElement('li');
      li.className = 'chip';
      li.textContent = text;
      eqStats.append(li);
    }
  }

  function processImage(img, name) {
    const MAX_DIM = 1200;
    const scale = Math.min(1, MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const octx = off.getContext('2d', { willReadFrequently: true });
    octx.drawImage(img, 0, 0, w, h);

    let data;
    try {
      data = octx.getImageData(0, 0, w, h).data;
    } catch {
      setEqStats(['This browser blocked pixel access — serve the page over http(s) to use the demo.']);
      return;
    }

    const n = w * h;
    const gray = new Uint8ClampedArray(n);
    const hist = new Uint32Array(256);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const g = Math.floor((data[p] + data[p + 1] + data[p + 2]) / 3);
      gray[i] = g;
      hist[g] += 1;
    }

    // Same integer LUT as the C/C++ implementations: floor(255 * cum / N).
    const lut = new Uint8Array(256);
    let cum = 0;
    for (let v = 0; v < 256; v++) {
      cum += hist[v];
      lut[v] = Math.floor((255 * cum) / n);
    }

    beforeCanvas.width = w; beforeCanvas.height = h;
    afterCanvas.width = w; afterCanvas.height = h;
    const bctx = beforeCanvas.getContext('2d');
    const actx = afterCanvas.getContext('2d');
    const bimg = bctx.createImageData(w, h);
    const aimg = actx.createImageData(w, h);
    const histAfter = new Uint32Array(256);
    let sumBefore = 0, sumAfter = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const g = gray[i];
      const q = lut[g];
      bimg.data[p] = bimg.data[p + 1] = bimg.data[p + 2] = g; bimg.data[p + 3] = 255;
      aimg.data[p] = aimg.data[p + 1] = aimg.data[p + 2] = q; aimg.data[p + 3] = 255;
      histAfter[q] += 1;
      sumBefore += g; sumAfter += q;
    }
    bctx.putImageData(bimg, 0, 0);
    actx.putImageData(aimg, 0, 0);

    let levelsBefore = 0, levelsAfter = 0;
    for (let v = 0; v < 256; v++) {
      if (hist[v] > 0) levelsBefore += 1;
      if (histAfter[v] > 0) levelsAfter += 1;
    }

    state.name = name;
    state.width = w; state.height = h; state.n = n;
    state.gray = gray; state.hist = hist; state.histAfter = histAfter; state.lut = lut;

    setEqStats([
      name + ' · ' + w + '×' + h,
      'mean ' + (sumBefore / n).toFixed(1) + ' → ' + (sumAfter / n).toFixed(1),
      'gray levels ' + levelsBefore + ' → ' + levelsAfter,
    ]);

    prefixStep = 0;
    drawHist();
    drawLut();
    renderPrefix();
    renderThree();
    renderMpiSim();
  }

  function loadSample(id) {
    setEqStats(['Loading ' + id + '…']);
    const img = new Image();
    img.onload = () => processImage(img, id + '.png');
    img.onerror = () => setEqStats(['Could not load ' + id + ' — try serving the site over http(s).']);
    img.src = 'samples/' + id + '.png';
  }

  function loadUpload(file) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      processImage(img, file.name.length > 28 ? file.name.slice(0, 25) + '…' : file.name);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      setEqStats(['That file could not be decoded as an image.']);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  // ---------------------------------------------------------------------
  // Chart helpers
  // ---------------------------------------------------------------------
  const CHART_FONT = '10px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
  const COLORS = {
    omp: '#7C5CFF', mpi: '#3B82F6', before: 'rgba(139,151,184,.55)',
    after: 'rgba(124,92,255,.8)', grid: 'rgba(255,255,255,.07)', label: '#7B87A8',
  };

  function prep(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(200, Math.round(rect.width || 400));
    const h = Math.max(120, Math.round(rect.height || 190));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function compact(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 10000) return Math.round(n / 1000) + 'k';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(Math.round(n));
  }

  function drawHist() {
    if (!state.hist) return;
    const { ctx, w, h } = prep(histCanvas);
    const padL = 40, padR = 10, padT = 12, padB = 24;
    const pw = w - padL - padR, ph = h - padT - padB;
    const before = state.hist, after = state.histAfter;
    let max = 1;
    for (let v = 0; v < 256; v++) {
      if (before[v] > max) max = before[v];
      if (after[v] > max) max = after[v];
    }

    ctx.font = CHART_FONT;
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.grid;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let t = 0; t <= 4; t++) {
      const y = padT + ph - (t / 4) * ph;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      ctx.fillStyle = COLORS.label;
      ctx.fillText(compact((max * t) / 4), padL - 6, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of [0, 64, 128, 192, 255]) {
      const x = padL + (v / 255) * pw;
      ctx.fillStyle = COLORS.label;
      ctx.fillText(String(v), x, padT + ph + 6);
    }

    const bw = pw / 256;
    ctx.fillStyle = COLORS.before;
    for (let v = 0; v < 256; v++) {
      if (!before[v]) continue;
      const bh = (before[v] / max) * ph;
      ctx.fillRect(padL + v * bw, padT + ph - bh, Math.max(bw * 0.86, 1), bh);
    }
    ctx.fillStyle = COLORS.after;
    for (let v = 0; v < 256; v++) {
      if (!after[v]) continue;
      const bh = (after[v] / max) * ph;
      ctx.fillRect(padL + v * bw + bw * 0.2, padT + ph - bh, Math.max(bw * 0.6, 1), bh);
    }
  }

  function drawLut() {
    if (!state.lut) return;
    const { ctx, w, h } = prep(lutCanvas);
    const padL = 34, padR = 12, padT = 12, padB = 24;
    const pw = w - padL - padR, ph = h - padT - padB;
    const xOf = (v) => padL + (v / 255) * pw;
    const yOf = (v) => padT + ph - (v / 255) * ph;

    ctx.font = CHART_FONT;
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.grid;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const v of [0, 64, 128, 192, 255]) {
      const y = yOf(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      ctx.fillStyle = COLORS.label;
      ctx.fillText(String(v), padL - 6, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of [0, 64, 128, 192, 255]) {
      ctx.fillStyle = COLORS.label;
      ctx.fillText(String(v), xOf(v), padT + ph + 6);
    }

    // identity reference
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = '#6F7B9C';
    ctx.beginPath();
    ctx.moveTo(xOf(0), yOf(0));
    ctx.lineTo(xOf(255), yOf(255));
    ctx.stroke();
    ctx.restore();

    // LUT line
    const grad = ctx.createLinearGradient(padL, 0, padL + pw, 0);
    grad.addColorStop(0, '#7C5CFF');
    grad.addColorStop(1, '#3B82F6');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let v = 0; v < 256; v++) {
      const x = xOf(v), y = yOf(state.lut[v]);
      if (v === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // ---------------------------------------------------------------------
  // Benchmark explorer
  // ---------------------------------------------------------------------
  function metricValues(image, metric) {
    const d = BENCH[image];
    const map = (arr) => arr.map((t, i) => {
      if (metric === 'time') return t;
      const s = arr[0] / t;
      return metric === 'speedup' ? s : s / WORKERS[i];
    });
    return { omp: map(d.omp), mpi: map(d.mpi) };
  }

  function niceMax(max) {
    const raw = max * 1.14;
    const pow = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const steps = [1, 2, 2.5, 5, 10];
    for (const s of steps) {
      if (raw <= s * pow) return s * pow;
    }
    return 10 * pow;
  }

  function fmtMetric(v, metric) {
    if (metric === 'time') return v.toFixed(4) + ' ms';
    if (metric === 'speedup') return v.toFixed(2) + '×';
    return v.toFixed(3);
  }

  function fmtAxis(v, metric) {
    if (metric === 'time') {
      if (v >= 1) return v.toFixed(2);
      return v.toFixed(v < 0.1 ? 3 : 2);
    }
    if (metric === 'speedup') return v.toFixed(1);
    return v.toFixed(2);
  }

  function drawBench() {
    const { ctx, w, h } = prep(benchCanvas);
    const padL = 48, padR = 18, padT = 16, padB = 32;
    const pw = w - padL - padR, ph = h - padT - padB;
    const { omp, mpi } = metricValues(benchImage, benchMetric);

    let dataMax = 0;
    for (const v of omp) dataMax = Math.max(dataMax, v);
    for (const v of mpi) dataMax = Math.max(dataMax, v);
    const yMax = niceMax(dataMax || 1);
    const n = WORKERS.length;
    const xs = WORKERS.map((_, i) => padL + (i / (n - 1)) * pw);
    const yOf = (v) => padT + ph - (v / yMax) * ph;

    ctx.font = CHART_FONT;
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.grid;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let t = 0; t <= 4; t++) {
      const v = (yMax * t) / 4;
      const y = yOf(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      ctx.fillStyle = COLORS.label;
      ctx.fillText(fmtAxis(v, benchMetric), padL - 7, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    WORKERS.forEach((wk, i) => {
      ctx.fillStyle = COLORS.label;
      ctx.fillText(String(wk), xs[i], padT + ph + 8);
    });
    ctx.fillStyle = '#6F7B9C';
    ctx.fillText('workers', padL + pw / 2, padT + ph + 20);

    function line(values, color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      values.forEach((v, i) => {
        const x = xs[i], y = yOf(v);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      values.forEach((v, i) => {
        ctx.beginPath();
        ctx.arc(xs[i], yOf(v), 4.2, 0, Math.PI * 2);
        ctx.fillStyle = '#0E142B';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      });
    }
    line(omp, COLORS.omp);
    line(mpi, COLORS.mpi);

    benchGeom = { xs, omp, mpi, padT, ph, w, h, right: padL + pw, left: padL };
  }

  function renderBenchTable() {
    const d = BENCH[benchImage];
    benchTableBody.textContent = '';
    WORKERS.forEach((wk, i) => {
      const tr = document.createElement('tr');
      const tdW = document.createElement('td');
      tdW.textContent = String(wk);
      const tdO = document.createElement('td');
      tdO.textContent = d.omp[i].toFixed(4);
      const tdM = document.createElement('td');
      tdM.textContent = d.mpi[i].toFixed(4);
      tr.append(tdW, tdO, tdM);
      benchTableBody.append(tr);
    });
  }

  function renderBenchStats() {
    const d = BENCH[benchImage];
    const ompIdx = d.omp.indexOf(Math.min(...d.omp));
    const mpiIdx = d.mpi.indexOf(Math.min(...d.mpi));
    const ompBest = d.omp[ompIdx];
    const mpiBest = d.mpi[mpiIdx];
    const cards = [
      {
        k: 'Sequential baseline',
        v: d.seq.toFixed(4) + ' ms',
        sub: d.size + ' · ' + d.pixels.toLocaleString('en-US') + ' px',
      },
      {
        k: 'OpenMP best',
        v: ompBest.toFixed(4) + ' ms',
        sub: WORKERS[ompIdx] + ' threads · ' + (d.omp[0] / ompBest).toFixed(2) + '× vs 1 thread',
      },
      {
        k: 'MPI best',
        v: mpiBest.toFixed(4) + ' ms',
        sub: WORKERS[mpiIdx] + ' processes · ' + (d.mpi[0] / mpiBest).toFixed(2) + '× vs 1 process',
      },
      {
        k: 'Sequential → MPI best',
        v: (d.seq / mpiBest).toFixed(2) + '×',
        sub: 'best MPI versus sequential',
      },
    ];
    benchStats.textContent = '';
    for (const c of cards) {
      const div = document.createElement('div');
      div.className = 'stat';
      const k = document.createElement('span'); k.className = 'k'; k.textContent = c.k;
      const v = document.createElement('span'); v.className = 'v'; v.textContent = c.v;
      const sub = document.createElement('span'); sub.className = 'sub'; sub.textContent = c.sub;
      div.append(k, v, sub);
      benchStats.append(div);
    }
  }

  function updateBench() {
    drawBench();
    renderBenchStats();
    renderBenchTable();
  }

  function showTip(evt) {
    if (!benchGeom) return;
    const rect = benchCanvas.getBoundingClientRect();
    const x = evt.clientX - rect.left;
    let idx = 0, best = Infinity;
    benchGeom.xs.forEach((px, i) => {
      const d = Math.abs(px - x);
      if (d < best) { best = d; idx = i; }
    });
    const omp = benchGeom.omp[idx], mpi = benchGeom.mpi[idx];
    benchTip.textContent = '';
    const head = document.createElement('b');
    head.textContent = WORKERS[idx] + (benchMetric === 'speedup' || benchMetric === 'efficiency' ? ' workers' : ' workers');
    benchTip.append(head);
    const row1 = document.createElement('div');
    const d1 = document.createElement('span'); d1.className = 'dot'; d1.style.background = COLORS.omp;
    row1.append(d1, 'OpenMP: ' + fmtMetric(omp, benchMetric));
    const row2 = document.createElement('div');
    const d2 = document.createElement('span'); d2.className = 'dot'; d2.style.background = COLORS.mpi;
    row2.append(d2, 'MPI: ' + fmtMetric(mpi, benchMetric));
    benchTip.append(row1, row2);
    benchTip.style.display = 'block';

    const wrapRect = benchCanvas.parentElement.getBoundingClientRect();
    const tipW = benchTip.offsetWidth;
    let left = rect.left - wrapRect.left + benchGeom.xs[idx] + 12;
    if (left + tipW > wrapRect.width - 6) {
      left = rect.left - wrapRect.left + benchGeom.xs[idx] - tipW - 12;
    }
    if (left < 6) left = 6;
    benchTip.style.left = left + 'px';
    benchTip.style.top = '14px';
  }

  function hideTip() { benchTip.style.display = 'none'; }

  // ---------------------------------------------------------------------
  // Prefix-sum stepper (real numbers from the loaded image)
  // ---------------------------------------------------------------------
  function splitCounts(total, p) {
    const base = Math.floor(total / p), rem = total % p;
    const counts = [], displs = [];
    let d = 0;
    for (let i = 0; i < p; i++) {
      const c = base + (i < rem ? 1 : 0);
      counts.push(c);
      displs.push(d);
      d += c;
    }
    return { counts, displs };
  }

  function renderPrefix() {
    const viz = prefixViz;
    viz.textContent = '';
    prefixStepCount.textContent = 'Step ' + (prefixStep + 1) + ' of ' + SPLIT_STEPS;
    prefixPrev.disabled = prefixStep === 0;
    prefixNext.disabled = prefixStep === SPLIT_STEPS - 1;

    if (!state.hist) {
      prefixText.textContent = 'Load an image above to drive this stepper.';
      return;
    }

    const n = state.n;
    const hist = state.hist;
    const pixelSplit = splitCounts(n, prefixP);
    const binSplit = splitCounts(256, prefixP);

    const blockTotal = [], blockOffset = [];
    let running = 0;
    for (let k = 0; k < prefixP; k++) {
      let total = 0;
      for (let b = 0; b < binSplit.counts[k]; b++) total += hist[binSplit.displs[k] + b];
      blockTotal.push(total);
      blockOffset.push(running);
      running += total;
    }

    const texts = [];
    for (let k = 0; k < prefixP; k++) {
      const card = document.createElement('div');
      card.className = 'worker' + (prefixStep === 2 ? ' worker-offset' : '');
      const title = document.createElement('div');
      title.className = 'wtitle';
      title.textContent = (prefixStep === 0 ? 'Worker ' : 'Rank ') + k;
      card.append(title);

      const row = (html) => {
        const div = document.createElement('div');
        div.className = 'wrow';
        div.innerHTML = html;
        card.append(div);
      };

      if (prefixStep === 0) {
        const c = pixelSplit.counts[k], d = pixelSplit.displs[k];
        row('pixels [' + d.toLocaleString('en-US') + '–' + (d + c - 1).toLocaleString('en-US') + ']');
        row('chunk: <b>' + c.toLocaleString('en-US') + ' px</b>');
      } else if (prefixStep === 1) {
        const c = binSplit.counts[k], d = binSplit.displs[k];
        row('bins [' + d + '–' + (d + c - 1) + ']');
        row('pixels in block: <b>' + blockTotal[k].toLocaleString('en-US') + '</b>');
      } else if (prefixStep === 2) {
        const c = binSplit.counts[k], d = binSplit.displs[k];
        const firstLocal = hist[d];
        const lutFirst = Math.floor((255 * (blockOffset[k] + firstLocal)) / n);
        const lutLast = Math.floor((255 * (blockOffset[k] + blockTotal[k])) / n);
        row('bins [' + d + '–' + (d + c - 1) + ']');
        row('local prefix ends at <b>' + blockTotal[k].toLocaleString('en-US') + '</b>');
        row('Exscan offset = <b>' + blockOffset[k].toLocaleString('en-US') + '</b>' + (k === 0 ? ' (rank 0)' : ''));
        row('LUT range: <b>' + lutFirst + ' → ' + lutLast + '</b>');
      } else {
        const c = pixelSplit.counts[k], d = pixelSplit.displs[k];
        row('owns pixels [' + d.toLocaleString('en-US') + '–' + (d + c - 1).toLocaleString('en-US') + ']');
        row('remaps <b>' + c.toLocaleString('en-US') + ' px</b> through the LUT');
      }
      viz.append(card);
    }

    texts[0] = 'Each worker gets a contiguous chunk of pixels. MPI_Scatterv sends exactly these counts ' +
      'and displacements; OpenMP splits the pixel loop across threads the same way (the last chunks differ by one pixel when N is not divisible by P).';
    texts[1] = 'Each worker counts its chunk into a private 256-bin histogram, and MPI_Allreduce(MPI_SUM) ' +
      'produces the global histogram on every rank. OpenMP does the equivalent with per-thread histograms merged under a critical section. ' +
      'Then the 256 bins are split into ' + prefixP + ' contiguous blocks — one per worker.';
    texts[2] = 'Each worker owns a block of bins and computes its local prefix. MPI_Exscan gives it the sum of ' +
      'all previous blocks as an offset (undefined on rank 0, set to 0); adding the offset and normalizing ' +
      'turns the local prefix into the final LUT values for that block. OpenMP threads add earlier thread totals after a barrier instead.';
    texts[3] = 'MPI_Allgatherv gathers the mapped blocks into the full 256-entry LUT on every rank; each rank remaps ' +
      'its pixels in place and MPI_Gatherv collects the output on rank 0. The outputs were verified byte-identical ' +
      'across sequential, OpenMP and MPI.';
    prefixText.textContent = texts[prefixStep];
  }

  // ---------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------
  function setPressed(buttons, attr, value) {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === value)));
  }

  sampleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      sampleButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');
      loadSample(btn.dataset.sample);
    });
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    sampleButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
    loadUpload(file);
  });

  function setSplit(pct) {
    const v = Math.max(0, Math.min(100, pct));
    compare.style.setProperty('--split', v + '%');
    wipe.value = String(Math.round(v));
  }
  wipe.addEventListener('input', () => setSplit(Number(wipe.value)));

  let dragging = false;
  function splitFromEvent(evt) {
    const rect = compare.getBoundingClientRect();
    setSplit(((evt.clientX - rect.left) / rect.width) * 100);
  }
  compare.addEventListener('pointerdown', (evt) => {
    dragging = true;
    compare.setPointerCapture(evt.pointerId);
    splitFromEvent(evt);
  });
  compare.addEventListener('pointermove', (evt) => {
    if (dragging) splitFromEvent(evt);
  });
  const endDrag = () => { dragging = false; };
  compare.addEventListener('pointerup', endDrag);
  compare.addEventListener('pointercancel', endDrag);

  benchImageButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      benchImage = btn.dataset.benchImage;
      setPressed(benchImageButtons, 'data-bench-image', benchImage);
      updateBench();
    });
  });
  benchMetricButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      benchMetric = btn.dataset.metric;
      setPressed(benchMetricButtons, 'data-metric', benchMetric);
      updateBench();
      hideTip();
    });
  });

  benchCanvas.addEventListener('pointermove', showTip);
  benchCanvas.addEventListener('pointerleave', hideTip);

  prefixWorkerButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      prefixP = Number(btn.dataset.workers);
      setPressed(prefixWorkerButtons, 'data-workers', String(prefixP));
      renderPrefix();
    });
  });
  prefixPrev.addEventListener('click', () => {
    if (prefixStep > 0) { prefixStep -= 1; renderPrefix(); }
  });
  prefixNext.addEventListener('click', () => {
    if (prefixStep < SPLIT_STEPS - 1) { prefixStep += 1; renderPrefix(); }
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      drawHist();
      drawLut();
      drawBench();
      hideTip();
    }, 120);
  });

  // Initial state
  sampleButtons[0].setAttribute('aria-pressed', 'true');
  updateBench();
  renderPrefix();
  loadSample('moon');

  // ---------------------------------------------------------------------
  // v2 · three implementations, crossover explorer, MPI rank simulation
  // ---------------------------------------------------------------------

  // ---- (c) same pixels, three implementations -------------------------
  const threeWorkersButtons = Array.from(document.querySelectorAll('[data-three-workers]'));
  const threeCards = $('threeCards');
  const threeVerdict = $('threeVerdict');
  let threeWorkers = 4;

  function fnv1a(bytes) {
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function lutFromHist(hist, n) {
    const lut = new Uint8Array(256);
    let cum = 0;
    for (let v = 0; v < 256; v++) {
      cum += hist[v];
      lut[v] = Math.floor((255 * cum) / n);
    }
    return lut;
  }

  // Sequential: one histogram, one LUT, one remap pass.
  function equalizeSequential(gray) {
    const n = gray.length;
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) hist[gray[i]] += 1;
    const lut = lutFromHist(hist, n);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = lut[gray[i]];
    return { out, lut };
  }

  // OpenMP-style: chunked pixel loop, per-thread private histograms merged
  // under a critical section, then each thread owns a bin block and adds
  // earlier block totals after a barrier.
  function equalizeOpenMP(gray, threads) {
    const n = gray.length;
    const px = splitCounts(n, threads);
    const locals = [];
    for (let t = 0; t < threads; t++) {
      const h = new Uint32Array(256);
      const start = px.displs[t], end = start + px.counts[t];
      for (let i = start; i < end; i++) h[gray[i]] += 1;
      locals.push(h);
    }
    const hist = new Uint32Array(256); // critical-section merge
    for (let t = 0; t < threads; t++) {
      const h = locals[t];
      for (let v = 0; v < 256; v++) hist[v] += h[v];
    }
    const binSplit = splitCounts(256, threads);
    const totals = [];
    for (let t = 0; t < threads; t++) {
      let total = 0;
      for (let b = 0; b < binSplit.counts[t]; b++) total += hist[binSplit.displs[t] + b];
      totals.push(total);
    }
    const lut = new Uint8Array(256);
    let running = 0; // earlier-thread totals, available after the barrier
    for (let t = 0; t < threads; t++) {
      let cum = running;
      for (let b = 0; b < binSplit.counts[t]; b++) {
        const v = binSplit.displs[t] + b;
        cum += hist[v];
        lut[v] = Math.floor((255 * cum) / n);
      }
      running += totals[t];
    }
    const out = new Uint8Array(n);
    for (let t = 0; t < threads; t++) {
      const start = px.displs[t], end = start + px.counts[t];
      for (let i = start; i < end; i++) out[i] = lut[gray[i]];
    }
    return { out, lut };
  }

  // MPI-style: Scatterv chunks, local histograms, Allreduce(SUM), bin blocks
  // with Exscan offsets, Allgatherv LUT, local remap, Gatherv on rank 0.
  function equalizeMPI(gray, procs) {
    const n = gray.length;
    const px = splitCounts(n, procs);
    const locals = [];
    for (let r = 0; r < procs; r++) {
      const h = new Uint32Array(256);
      const start = px.displs[r], end = start + px.counts[r];
      for (let i = start; i < end; i++) h[gray[i]] += 1;
      locals.push(h);
    }
    const hist = new Uint32Array(256); // Allreduce(MPI_SUM)
    for (let r = 0; r < procs; r++) {
      const h = locals[r];
      for (let v = 0; v < 256; v++) hist[v] += h[v];
    }
    const binSplit = splitCounts(256, procs);
    const totals = [];
    for (let r = 0; r < procs; r++) {
      let total = 0;
      for (let b = 0; b < binSplit.counts[r]; b++) total += hist[binSplit.displs[r] + b];
      totals.push(total);
    }
    const offsets = [];
    let acc = 0;
    for (let r = 0; r < procs; r++) { offsets.push(acc); acc += totals[r]; } // Exscan
    const blocks = [];
    for (let r = 0; r < procs; r++) {
      const block = new Uint8Array(binSplit.counts[r]);
      let cum = offsets[r];
      for (let b = 0; b < binSplit.counts[r]; b++) {
        const v = binSplit.displs[r] + b;
        cum += hist[v];
        block[b] = Math.floor((255 * cum) / n);
      }
      blocks.push(block);
    }
    const lut = new Uint8Array(256); // Allgatherv
    for (let r = 0; r < procs; r++) {
      for (let b = 0; b < binSplit.counts[r]; b++) {
        lut[binSplit.displs[r] + b] = blocks[r][b];
      }
    }
    const out = new Uint8Array(n); // local remap + Gatherv to rank 0
    for (let r = 0; r < procs; r++) {
      const start = px.displs[r], end = start + px.counts[r];
      for (let i = start; i < end; i++) out[i] = lut[gray[i]];
    }
    return { out, lut };
  }

  function arraysEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function benchKeyForLoaded() {
    if (!state.name) return null;
    const base = state.name.replace(/\.(png|jpg|jpeg|webp)$/i, '');
    return Object.prototype.hasOwnProperty.call(BENCH, base) ? base : null;
  }

  function renderThree() {
    if (!threeCards) return;
    threeCards.textContent = '';
    if (!state.gray) {
      threeVerdict.textContent = 'Load an image above to run the three implementations.';
      threeVerdict.className = 'three-verdict';
      return;
    }
    const seq = equalizeSequential(state.gray);
    const omp = equalizeOpenMP(state.gray, threeWorkers);
    const mpi = equalizeMPI(state.gray, threeWorkers);
    const csSeq = fnv1a(seq.out), csOmp = fnv1a(omp.out), csMpi = fnv1a(mpi.out);
    const sameOut = arraysEqual(seq.out, omp.out) && arraysEqual(seq.out, mpi.out);
    const sameLut = arraysEqual(seq.lut, omp.lut) && arraysEqual(seq.lut, mpi.lut);
    const sameAsPage = state.lut ? arraysEqual(seq.lut, state.lut) : true;
    const allEqual = sameOut && sameLut && sameAsPage;

    const key = benchKeyForLoaded();
    const data = key ? BENCH[key] : null;
    const idx = WORKERS.indexOf(threeWorkers);
    const cards = [
      {
        name: 'Sequential',
        path: 'one pass · single histogram · single LUT',
        cs: csSeq,
        time: data ? data.seq.toFixed(4) + ' ms' : null,
        tsub: data ? 'report sequential baseline' : 'not a benchmark image',
      },
      {
        name: 'OpenMP-style',
        path: threeWorkers + ' chunks · private histograms · critical merge · barrier prefix',
        cs: csOmp,
        time: data ? data.omp[idx].toFixed(4) + ' ms' : null,
        tsub: data ? 'report · ' + threeWorkers + ' threads' : 'not a benchmark image',
      },
      {
        name: 'MPI-style',
        path: 'Scatterv · local hists · Allreduce · Exscan · Allgatherv · Gatherv',
        cs: csMpi,
        time: data ? data.mpi[idx].toFixed(4) + ' ms' : null,
        tsub: data ? 'report · ' + threeWorkers + ' processes' : 'not a benchmark image',
      },
    ];
    for (const c of cards) {
      const div = document.createElement('div');
      div.className = 'three-card';
      const h = document.createElement('div');
      h.className = 't-name';
      h.textContent = c.name;
      const path = document.createElement('div');
      path.className = 't-path';
      path.textContent = c.path;
      const cs = document.createElement('div');
      cs.className = 't-checksum';
      cs.textContent = 'checksum ' + c.cs;
      const st = document.createElement('div');
      st.className = 't-status ' + (allEqual ? 'ok' : 'bad');
      st.textContent = allEqual ? 'byte-identical to the other two ✓' : 'output differs ✗';
      const tm = document.createElement('div');
      tm.className = 't-time';
      tm.textContent = c.time ? c.time + ' · ' + c.tsub : c.tsub;
      div.append(h, path, cs, st, tm);
      threeCards.append(div);
    }
    if (allEqual) {
      threeVerdict.className = 'three-verdict ok';
      threeVerdict.textContent = 'All three implementations produced byte-identical pixels on ' +
        state.name + ' (' + state.width + '×' + state.height + '): same checksum ' + csSeq +
        ' and same 256-entry LUT (matching the live demo above).' +
        (data ? ' Their measured report times at ' + threeWorkers + ' workers are shown on the cards — these are not browser timings.' : '');
    } else {
      threeVerdict.className = 'three-verdict bad';
      threeVerdict.textContent = 'Mismatch between implementations on ' + state.name +
        ' — outputs or LUTs differ (seq ' + csSeq + ', omp ' + csOmp + ', mpi ' + csMpi + ').';
    }
  }

  threeWorkersButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      threeWorkers = Number(btn.dataset.threeWorkers);
      threeWorkersButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderThree();
    });
  });

  // ---- (a) crossover explorer -----------------------------------------
  const CROSS_ORDER = ['page', 'coins', 'clock_motion', 'moon', 'camera', 'test'];
  const crossSize = $('crossSize');
  const crossSizeOut = $('crossSizeOut');
  const crossWorkers = $('crossWorkers');
  const crossWorkersOut = $('crossWorkersOut');
  const crossChart = $('crossChart');
  const crossTip = $('crossTip');
  const crossStats = $('crossStats');
  const crossStrip = $('crossStrip');
  const crossNote = $('crossNote');
  let crossGeom = null;

  function crossSpeedup(image, series, wi) {
    const arr = BENCH[image][series];
    return arr[0] / arr[wi];
  }

  function crossValues() {
    const image = CROSS_ORDER[Number(crossSize.value)];
    const wi = Number(crossWorkers.value);
    return { image, wi };
  }

  function drawCross() {
    if (!crossChart) return;
    const { ctx, w, h } = prep(crossChart);
    const padL = 48, padR = 36, padT = 18, padB = 44;
    const pw = w - padL - padR, ph = h - padT - padB;
    const { wi } = crossValues();
    const p = WORKERS[wi];

    let dataMax = 1;
    for (const img of CROSS_ORDER) {
      dataMax = Math.max(dataMax, crossSpeedup(img, 'omp', wi), crossSpeedup(img, 'mpi', wi));
    }
    const yMax = Math.max(1.2, niceMax(dataMax));
    const n = CROSS_ORDER.length;
    const xs = CROSS_ORDER.map((_, i) => padL + (n === 1 ? pw / 2 : (i / (n - 1)) * pw));
    const yOf = (v) => padT + ph - (Math.min(v, yMax) / yMax) * ph;

    // shade the "parallel pays" region above 1x
    const yOne = yOf(1);
    ctx.fillStyle = 'rgba(52, 211, 153, .05)';
    ctx.fillRect(padL, padT, pw, yOne - padT);

    ctx.font = CHART_FONT;
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.grid;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    const yTicks = 4;
    for (let t = 0; t <= yTicks; t++) {
      const v = (yMax * t) / yTicks;
      const y = yOf(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      ctx.fillStyle = COLORS.label;
      ctx.fillText(v.toFixed(2) + '×', padL - 7, y);
    }
    // break-even line at 1x
    ctx.strokeStyle = 'rgba(52, 211, 153, .65)';
    ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(padL, yOne); ctx.lineTo(padL + pw, yOne); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#A7F3D0';
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('1× — parallel pays above this line', padL + pw - 4, yOne - 4);

    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    CROSS_ORDER.forEach((img, i) => {
      const d = BENCH[img];
      ctx.fillStyle = COLORS.label;
      ctx.fillText(compact(d.pixels) + ' px', xs[i], padT + ph + 8);
      ctx.fillStyle = '#6F7B9C';
      ctx.fillText(img, xs[i], padT + ph + 21);
    });

    function series(key, color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      CROSS_ORDER.forEach((img, i) => {
        const y = yOf(crossSpeedup(img, key, wi));
        if (i === 0) ctx.moveTo(xs[i], y); else ctx.lineTo(xs[i], y);
      });
      ctx.stroke();
      CROSS_ORDER.forEach((img, i) => {
        const v = crossSpeedup(img, key, wi);
        const x = xs[i], y = yOf(v);
        const pays = v > 1.0000001;
        ctx.beginPath();
        ctx.arc(x, y, 4.4, 0, Math.PI * 2);
        ctx.fillStyle = pays ? color : '#0E142B';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      });
    }
    series('omp', COLORS.omp);
    series('mpi', COLORS.mpi);

    // highlight the slider-selected image
    const sel = CROSS_ORDER.indexOf(crossValues().image);
    if (sel >= 0) {
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(xs[sel], padT); ctx.lineTo(xs[sel], padT + ph);
      ctx.stroke();
      ctx.setLineDash([]);
      ['omp', 'mpi'].forEach((key) => {
        const v = crossSpeedup(CROSS_ORDER[sel], key, wi);
        const x = xs[sel], y = yOf(v);
        ctx.beginPath();
        ctx.arc(x, y, 7.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,.75)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      });
    }

    crossGeom = { xs, wi, padT, ph, left: padL, right: padL + pw, w, h };
  }

  function renderCrossStats() {
    if (!crossStats) return;
    const { image, wi } = crossValues();
    const d = BENCH[image];
    const p = WORKERS[wi];
    const sOmp = crossSpeedup(image, 'omp', wi);
    const sMpi = crossSpeedup(image, 'mpi', wi);
    const seqToMpi = d.seq / d.mpi[wi];
    let ompPay = 0, mpiPay = 0;
    for (const img of CROSS_ORDER) {
      if (crossSpeedup(img, 'omp', wi) > 1.0000001) ompPay += 1;
      if (crossSpeedup(img, 'mpi', wi) > 1.0000001) mpiPay += 1;
    }
    const cards = [
      { k: 'Selected image', v: image, sub: d.size + ' · ' + d.pixels.toLocaleString('en-US') + ' px · sequential ' + d.seq.toFixed(4) + ' ms' },
      { k: 'OpenMP · ' + p + ' thread' + (p === 1 ? '' : 's'), v: sOmp.toFixed(2) + '×', sub: d.omp[wi].toFixed(4) + ' ms · ' + (sOmp > 1.0000001 ? 'pays' : 'does not pay') + ' (' + sOmp.toFixed(2) + '× vs 1 thread)' },
      { k: 'MPI · ' + p + ' process' + (p === 1 ? '' : 'es'), v: sMpi.toFixed(2) + '×', sub: d.mpi[wi].toFixed(4) + ' ms · ' + (sMpi > 1.0000001 ? 'pays' : 'does not pay') + ' (' + sMpi.toFixed(2) + '× vs 1 process)' },
      { k: 'Sequential → MPI', v: seqToMpi.toFixed(2) + '×', sub: 'cross-implementation at ' + p + ' process' + (p === 1 ? '' : 'es') + ' · pays on ' + mpiPay + '/6 sizes' },
    ];
    crossStats.textContent = '';
    for (const c of cards) {
      const div = document.createElement('div');
      div.className = 'stat';
      const k = document.createElement('span'); k.className = 'k'; k.textContent = c.k;
      const v = document.createElement('span'); v.className = 'v'; v.textContent = c.v;
      const sub = document.createElement('span'); sub.className = 'sub'; sub.textContent = c.sub;
      div.append(k, v, sub);
      crossStats.append(div);
    }
    // strip: all measured worker counts for the selected image
    crossStrip.textContent = '';
    ['omp', 'mpi'].forEach((key) => {
      const group = document.createElement('div');
      group.className = 'cross-group';
      const lab = document.createElement('span');
      lab.className = 'cross-group-label';
      lab.textContent = key === 'omp' ? 'OpenMP' : 'MPI';
      group.append(lab);
      WORKERS.forEach((wk, i) => {
        const s = crossSpeedup(image, key, i);
        const chip = document.createElement('span');
        chip.className = 'cross-chip' + (s > 1.0000001 ? ' pay' : ' nopay') + (i === wi ? ' sel' : '');
        chip.textContent = wk + 'w · ' + s.toFixed(2) + '×';
        group.append(chip);
      });
      crossStrip.append(group);
    });
    const ompPayText = ompPay + ' of 6';
    crossNote.textContent = 'At ' + p + ' worker' + (p === 1 ? '' : 's') + ', the measured speedup is above 1× on ' +
      mpiPay + ' of 6 sizes for MPI and ' + ompPayText + ' for OpenMP. Speedup = T(1)/T(p) per implementation from the report\'s ' +
      'measured compute times (OpenMP: 20-run mean; MPI: slowest rank\'s 200-run mean, communication included). ' +
      'Filled points are above 1× (parallel pays), hollow points are at or below 1×; only measured images are plotted — ' +
      'no interpolation between them.';
  }

  function updateCrossLabel() {
    const { image, wi } = crossValues();
    const d = BENCH[image];
    crossSizeOut.textContent = image + ' · ' + d.size + ' · ' + compact(d.pixels) + ' px';
    crossWorkersOut.textContent = WORKERS[wi] + ' worker' + (WORKERS[wi] === 1 ? '' : 's');
  }

  function updateCross() {
    if (!crossChart) return;
    updateCrossLabel();
    drawCross();
    renderCrossStats();
  }

  function showCrossTip(evt) {
    if (!crossGeom || !crossTip) return;
    const rect = crossChart.getBoundingClientRect();
    const x = evt.clientX - rect.left;
    let best = 0, bd = Infinity;
    crossGeom.xs.forEach((px, i) => {
      const dd = Math.abs(px - x);
      if (dd < bd) { bd = dd; best = i; }
    });
    const img = CROSS_ORDER[best];
    const d = BENCH[img];
    const wi = crossGeom.wi;
    const p = WORKERS[wi];
    const sO = crossSpeedup(img, 'omp', wi);
    const sM = crossSpeedup(img, 'mpi', wi);
    crossTip.innerHTML =
      '<b>' + img + '</b> · ' + d.size + ' · ' + d.pixels.toLocaleString('en-US') + ' px<br>' +
      '<span class="dot" style="background:' + COLORS.omp + '"></span>OpenMP ' + p + ' thr: ' +
      d.omp[wi].toFixed(4) + ' ms · ' + sO.toFixed(2) + '×<br>' +
      '<span class="dot" style="background:' + COLORS.mpi + '"></span>MPI ' + p + ' proc: ' +
      d.mpi[wi].toFixed(4) + ' ms · ' + sM.toFixed(2) + '×';
    crossTip.style.display = 'block';
    const otw = crossTip.offsetWidth || 220;
    crossTip.style.left = Math.min(crossGeom.w - otw - 8, Math.max(8, x + 14)) + 'px';
    crossTip.style.top = '18px';
  }

  function hideCrossTip() {
    if (crossTip) crossTip.style.display = 'none';
  }

  if (crossSize && crossWorkers) {
    crossSize.addEventListener('input', () => { updateCross(); hideCrossTip(); });
    crossWorkers.addEventListener('input', () => { updateCross(); hideCrossTip(); });
    crossChart.addEventListener('pointermove', showCrossTip);
    crossChart.addEventListener('pointerleave', hideCrossTip);
    updateCross();
  }

  // ---- (b) MPI launch simulation: 16 ranks, P active, rest asleep ------
  const mpiRanks = $('mpiRanks');
  const mpiText = $('mpiText');
  const mpiStepCount = $('mpiStepCount');
  const mpiPrev = $('mpiPrev');
  const mpiNext = $('mpiNext');
  const mpiPlay = $('mpiPlay');
  const mpiProcessButtons = Array.from(document.querySelectorAll('[data-mpi-p]'));
  const MPI_TOTAL_RANKS = 16;
  const MPI_STEPS = 5;
  let mpiP = 4;
  let mpiStep = 0;
  let mpiTimer = null;

  function stopMpiPlay() {
    if (mpiTimer !== null) {
      clearInterval(mpiTimer);
      mpiTimer = null;
    }
    if (mpiPlay) {
      mpiPlay.textContent = 'Play';
      mpiPlay.setAttribute('aria-pressed', 'false');
    }
  }

  function startMpiPlay() {
    if (mpiStep >= MPI_STEPS - 1) mpiStep = 0;
    renderMpiSim();
    mpiPlay.textContent = 'Pause';
    mpiPlay.setAttribute('aria-pressed', 'true');
    mpiTimer = setInterval(() => {
      if (mpiStep >= MPI_STEPS - 1) {
        stopMpiPlay();
        return;
      }
      mpiStep += 1;
      renderMpiSim();
      if (mpiStep >= MPI_STEPS - 1) stopMpiPlay();
    }, 1400);
  }

  function renderMpiSim() {
    if (!mpiRanks) return;
    mpiStepCount.textContent = 'Step ' + (mpiStep + 1) + ' of ' + MPI_STEPS;
    mpiPrev.disabled = mpiStep === 0;
    mpiNext.disabled = mpiStep === MPI_STEPS - 1;
    mpiRanks.textContent = '';

    if (!state.n || !state.hist) {
      mpiText.textContent = 'Load an image above to drive this simulation with its real histogram.';
      return;
    }

    const n = state.n;
    const hist = state.hist;
    const px = splitCounts(n, mpiP);
    const binSplit = splitCounts(256, mpiP);
    const totals = [];
    for (let r = 0; r < mpiP; r++) {
      let total = 0;
      for (let b = 0; b < binSplit.counts[r]; b++) total += hist[binSplit.displs[r] + b];
      totals.push(total);
    }
    const offsets = [];
    let running = 0;
    for (let r = 0; r < mpiP; r++) { offsets.push(running); running += totals[r]; }

    // local histograms for the active ranks (real counts from the loaded image)
    let localNonZero = null;
    if (mpiStep === 1) {
      localNonZero = [];
      for (let r = 0; r < mpiP; r++) {
        const h = new Uint32Array(256);
        const start = px.displs[r], end = start + px.counts[r];
        for (let i = start; i < end; i++) h[state.gray[i]] += 1;
        let nz = 0;
        for (let v = 0; v < 256; v++) if (h[v] > 0) nz += 1;
        localNonZero.push(nz);
      }
    }

    for (let r = 0; r < MPI_TOTAL_RANKS; r++) {
      const tile = document.createElement('div');
      const active = r < mpiP;
      tile.className = 'rank ' + (active ? 'active' : 'idle');
      const name = document.createElement('div');
      name.className = 'r-name';
      name.textContent = 'Rank ' + r;
      tile.append(name);
      const stateEl = document.createElement('div');
      stateEl.className = 'r-state';
      const detail = document.createElement('div');
      detail.className = 'r-detail';
      if (!active) {
        stateEl.textContent = 'sleeping';
        detail.textContent = 'MPI_Ibarrier';
      } else if (mpiStep === 0) {
        stateEl.textContent = 'Scatterv';
        detail.textContent = px.counts[r].toLocaleString('en-US') + ' px · [' +
          px.displs[r].toLocaleString('en-US') + '–' + (px.displs[r] + px.counts[r] - 1).toLocaleString('en-US') + ']';
      } else if (mpiStep === 1) {
        stateEl.textContent = 'local hist';
        detail.textContent = px.counts[r].toLocaleString('en-US') + ' px · ' + localNonZero[r] + ' bins used';
      } else if (mpiStep === 2) {
        stateEl.textContent = 'bin block';
        const d0 = binSplit.displs[r], c = binSplit.counts[r];
        detail.textContent = 'bins [' + d0 + '–' + (d0 + c - 1) + '] · Exscan ' + offsets[r].toLocaleString('en-US');
      } else if (mpiStep === 3) {
        stateEl.textContent = 'LUT block';
        const d0 = binSplit.displs[r], c = binSplit.counts[r];
        const firstLocal = hist[d0];
        const lutFirst = Math.floor((255 * (offsets[r] + firstLocal)) / n);
        const lutLast = Math.floor((255 * (offsets[r] + totals[r])) / n);
        detail.textContent = 'bins [' + d0 + '–' + (d0 + c - 1) + '] · LUT ' + lutFirst + ' → ' + lutLast;
      } else {
        stateEl.textContent = r === 0 ? 'Gatherv → rank 0' : 'remap';
        detail.textContent = bytesFmt(px.counts[r]) + ' px';
      }
      tile.append(stateEl, detail);
      if (!active) tile.classList.add('asleep');
      mpiRanks.append(tile);
    }

    const texts = [
      'MPI_Scatterv sends each active rank a contiguous chunk of pixels (1 byte per pixel; counts and displacements differ by at most one when N is not divisible by P). ' +
        (mpiP < MPI_TOTAL_RANKS
          ? 'Ranks ' + mpiP + '–15 are outside the ' + mpiP + '-process sub-communicator and stay asleep on an MPI_Ibarrier.'
          : 'All 16 ranks are active in this sub-communicator — none are asleep for this run.'),
      'Each active rank builds a private 256-bin histogram of its chunk; MPI_Allreduce(MPI_SUM) merges them into the global histogram on every active rank — the whole image\'s ' + n.toLocaleString('en-US') + ' pixels are now counted everywhere. The 256 bins are split into ' + mpiP + ' contiguous blocks, one per rank.',
      'Each rank owns its block of bins, computes the local prefix, and MPI_Exscan gives it the sum of all previous blocks as its offset (undefined on rank 0, set to 0). Idle ranks are still sleeping on the Ibarrier — they never pollute the timing.',
      'Each rank adds its Exscan offset, normalizes its bin block to LUT values with floor(255 × cumulative / N), and MPI_Allgatherv assembles the full 256-entry LUT on every active rank.',
      'Every rank remaps its local pixels through the LUT; MPI_Gatherv collects the mapped output on rank 0. In the real repo this is repeated one warm-up plus 200 timed runs per process count, reporting the slowest rank\'s mean time.',
    ];
    mpiText.textContent = texts[mpiStep];
  }

  function bytesFmt(c) {
    return c.toLocaleString('en-US');
  }

  mpiProcessButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      stopMpiPlay();
      mpiP = Number(btn.dataset.mpiP);
      mpiStep = 0;
      mpiProcessButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderMpiSim();
    });
  });
  if (mpiPrev) {
    mpiPrev.addEventListener('click', () => {
      stopMpiPlay();
      if (mpiStep > 0) { mpiStep -= 1; renderMpiSim(); }
    });
  }
  if (mpiNext) {
    mpiNext.addEventListener('click', () => {
      stopMpiPlay();
      if (mpiStep < MPI_STEPS - 1) { mpiStep += 1; renderMpiSim(); }
    });
  }
  if (mpiPlay) {
    mpiPlay.addEventListener('click', () => {
      if (mpiTimer !== null) stopMpiPlay();
      else startMpiPlay();
    });
  }

  let v2ResizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(v2ResizeTimer);
    v2ResizeTimer = setTimeout(() => {
      drawCross();
      hideCrossTip();
    }, 120);
  });

  renderMpiSim();

})();
