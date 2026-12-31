(function () {
  'use strict';

  // ---------------------------------------------------------------------
  // Task tabs (WAI-ARIA tablist with roving tabindex)
  // ---------------------------------------------------------------------
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')));

  function activateTab(index) {
    tabs.forEach((tab, i) => {
      const active = i === index;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[i].hidden = !active;
    });
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => activateTab(i));
    tab.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next === null) return;
      e.preventDefault();
      tabs[next].focus();
      activateTab(next);
    });
  });

  // ---------------------------------------------------------------------
  // 1 · Classification — real report numbers on the 5,794-image test split
  // ---------------------------------------------------------------------
  const CLS_MODELS = [
    { label: 'Scratch CNN (20-epoch baseline)', group: 'scratch', top1: 7.06, top5: 24.20, f1: 5.23 },
    { label: 'Scratch CNN (SGD recipe)', group: 'scratch', top1: 49.65, top5: 78.24, f1: null },
    { label: 'Scratch CNN (regularised, final)', group: 'scratch', top1: 51.24, top5: 80.29, f1: null },
    { label: 'ResNet-18', group: 'pretrained', top1: 71.49, top5: 91.32, f1: 71.56 },
    { label: 'ResNet-50 (regularised)', group: 'pretrained', top1: 83.81, top5: 95.74, f1: 83.69 },
  ];

  const CLS_METRICS = {
    top1: {
      title: 'Test accuracy — top-1 (%)',
      key: 'top1',
      note: 'Held-out test split (5,794 images). The regularised ResNet-50 reaches 83.81% — 32.57 points above the best scratch CNN (51.24%), the measured price of not pretraining.',
    },
    top5: {
      title: 'Test accuracy — top-5 (%)',
      key: 'top5',
      note: 'Top-5 counts a hit when the true species is among the model’s five highest scores. The gap narrows to 15.45 points (95.74% vs 80.29%).',
    },
    f1: {
      title: 'Macro-F1 (%)',
      key: 'f1',
      note: 'Macro-F1 averages per-class F1 across the 200 species. The project report lists it only for the baseline, ResNet-18 and ResNet-50 — the SGD and regularised scratch runs are not reported.',
    },
  };

  const clsBars = document.getElementById('clsBars');
  const clsTitle = document.getElementById('clsChartTitle');
  const clsNote = document.getElementById('clsNote');
  const clsButtons = Array.from(document.querySelectorAll('#clsMetrics [data-metric]'));

  function renderClassification(metric) {
    const meta = CLS_METRICS[metric];
    if (!meta) return;
    clsTitle.textContent = meta.title;
    clsNote.textContent = meta.note;
    clsButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.metric === metric)));

    clsBars.textContent = '';
    CLS_MODELS.forEach((m) => {
      const value = m[meta.key];
      const li = document.createElement('li');
      li.className = 'bar-row ' + m.group + (value === null ? ' missing' : '') +
        (m.label.startsWith('ResNet-50') ? ' winner' : '');
      li.dataset.group = m.group;

      const top = document.createElement('div');
      top.className = 'bar-top';
      const label = document.createElement('span');
      label.className = 'bar-label';
      label.textContent = m.label;
      const val = document.createElement('span');
      val.className = 'bar-val';
      val.textContent = value === null ? 'not reported' : value.toFixed(2) + '%';
      top.append(label, val);

      const track = document.createElement('div');
      track.className = 'bar-track';
      if (value !== null) {
        const fill = document.createElement('i');
        fill.style.width = Math.max(0, Math.min(100, value)) + '%';
        track.append(fill);
      }

      li.append(top, track);
      clsBars.append(li);
    });
  }

  clsButtons.forEach((b) => {
    b.addEventListener('click', () => renderClassification(b.dataset.metric));
  });

  // ---------------------------------------------------------------------
  // 2 · Colorization — wipe between grayscale input and model output
  // ---------------------------------------------------------------------
  const wipe = document.getElementById('wipe');
  const wipeInput = document.getElementById('wipeInput');
  const wipeTarget = document.getElementById('wipeTarget');
  const wipeTargetTag = document.getElementById('wipeTargetTag');
  const wipeSlider = document.getElementById('wipeSlider');
  const wipeOut = document.getElementById('wipeOut');
  const colSampleButtons = Array.from(document.querySelectorAll('#colSamples [data-sample]'));
  const colTargetButtons = Array.from(document.querySelectorAll('#colTargets [data-target]'));
  const colState = { sample: 1, target: 'pred', wipe: 50 };

  function setWipe(pct) {
    pct = Math.max(0, Math.min(100, Number(pct)));
    if (!Number.isFinite(pct)) return;
    colState.wipe = pct;
    wipe.style.setProperty('--wipe', pct + '%');
    wipeSlider.value = String(Math.round(pct));
    wipeOut.textContent = Math.round(pct) + '%';
    wipeSlider.setAttribute('aria-valuetext', Math.round(pct) + '% grayscale on the left');
  }

  function updateColorizationImages() {
    const s = colState.sample;
    wipeInput.src = 'assets/colorize/s' + s + '_input.webp';
    wipeInput.alt = 'Grayscale input — test sample ' + s;
    wipeTarget.src = 'assets/colorize/s' + s + '_' + colState.target + '.webp';
    wipeTarget.alt = (colState.target === 'pred'
      ? 'Model colour prediction — test sample '
      : 'Ground-truth colour image — test sample ') + s;
    wipeTargetTag.textContent = colState.target === 'pred' ? 'Prediction' : 'Ground truth';
  }

  colSampleButtons.forEach((b) => {
    b.addEventListener('click', () => {
      colState.sample = Number(b.dataset.sample);
      colSampleButtons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      updateColorizationImages();
    });
  });

  colTargetButtons.forEach((b) => {
    b.addEventListener('click', () => {
      colState.target = b.dataset.target;
      colTargetButtons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      updateColorizationImages();
    });
  });

  wipeSlider.addEventListener('input', () => setWipe(wipeSlider.value));

  function pctFromPointer(e) {
    const r = wipe.getBoundingClientRect();
    if (!r.width) return colState.wipe;
    return ((e.clientX - r.left) / r.width) * 100;
  }

  let dragging = false;
  wipe.addEventListener('pointerdown', (e) => {
    dragging = true;
    if (wipe.setPointerCapture) {
      try { wipe.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    setWipe(pctFromPointer(e));
    e.preventDefault();
  });
  wipe.addEventListener('pointermove', (e) => {
    if (dragging) setWipe(pctFromPointer(e));
  });
  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    if (wipe.releasePointerCapture) {
      try { wipe.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  }
  wipe.addEventListener('pointerup', endDrag);
  wipe.addEventListener('pointercancel', endDrag);

  // ---------------------------------------------------------------------
  // 3 · Captioning — sample picker
  // ---------------------------------------------------------------------
  const captionImg = document.getElementById('captionImg');
  const captionNum = document.getElementById('captionNum');
  const capSampleButtons = Array.from(document.querySelectorAll('#capSamples [data-sample]'));

  capSampleButtons.forEach((b) => {
    b.addEventListener('click', () => {
      const n = Number(b.dataset.sample);
      captionImg.src = 'assets/captions/sample' + n + '.png';
      captionImg.alt = 'Test sample ' + n + ': input image, reference captions and generated captions';
      captionNum.textContent = String(n);
      capSampleButtons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
  });

  // ---------------------------------------------------------------------
  // 4 · Grad-CAM — case picker (values read from the project figure)
  // ---------------------------------------------------------------------
  const GC_CASES = {
    1: {
      name: 'Mangrove Cuckoo',
      desc: 'Scratch CNN predicts Yellow-billed Cuckoo (0.31); ResNet-50 gets Mangrove Cuckoo right (0.41). The ResNet-50 activation covers head and body, while the scratch encoder’s sits on the breast only.',
    },
    2: {
      name: 'Black footed Albatross',
      desc: 'Both models classify it correctly — scratch 0.77, ResNet-50 0.54 — with attention over the body and wing.',
    },
    3: {
      name: 'Shiny Cowbird',
      desc: 'Both models miss it: scratch predicts Gray crowned Rosy Finch (0.09) and ResNet-50 predicts American Crow (0.32). The heat shifts to coarse cues shared by the confused pair rather than species-specific detail.',
    },
    4: {
      name: 'Blue headed Vireo',
      desc: 'Both models classify it correctly — scratch 0.11, ResNet-50 0.42. The scratch heat map concentrates on a compact patch of the bird while the ResNet-50 heat sits low on the bird and branch.',
    },
  };

  const gradcamImg = document.getElementById('gradcamImg');
  const gcTitle = document.getElementById('gcTitle');
  const gcDesc = document.getElementById('gcDesc');
  const gcCaseButtons = Array.from(document.querySelectorAll('#gcCases [data-case]'));

  gcCaseButtons.forEach((b) => {
    b.addEventListener('click', () => {
      const c = GC_CASES[b.dataset.case];
      if (!c) return;
      gradcamImg.src = 'assets/gradcam/case' + b.dataset.case + '.webp';
      gradcamImg.alt = 'Grad-CAM comparison for ' + c.name +
        ': input image, scratch CNN heat map and ResNet-50 heat map';
      gcTitle.textContent = c.name;
      gcDesc.textContent = c.desc;
      gcCaseButtons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
  });

  // ---------------------------------------------------------------------
  // Initial state
  // ---------------------------------------------------------------------
  renderClassification('top1');
  setWipe(50);
  updateColorizationImages();
})();

(function () {
  'use strict';
  // ---------------------------------------------------------------------
  // v2 · 5 · Training dynamics — the scratch CNN regularisation climb
  // (report numbers only; the ResNet-50 ceiling is drawn as a dashed line)
  // ---------------------------------------------------------------------
  const TD_STAGES = [
    {
      stage: 1,
      title: '1 · Handoff baseline (20 epochs)',
      top1: 7.06,
      gap: null,
      note: 'Macro-F1 for this run is 5.23% — the only scratch macro-F1 the report lists.',
      sideTitle: 'Barely off the ground',
      sideDesc: 'Twenty epochs from a random init on 200 fine-grained bird species: the network beats the 0.5% chance floor (7.06% top-1) but learns nowhere near enough variation.',
      stats: [['Test top-1', '7.06%'], ['Macro-F1', '5.23%']],
    },
    {
      stage: 2,
      title: '2 · Longer training — the overfit wall',
      top1: 7.67,
      gap: 26.8,
      note: 'Train accuracy climbs while validation stalls — the train/val gap opens to 26.8 points.',
      sideTitle: 'Memorising, not generalising',
      sideDesc: 'With more training the network fits the training split tightly, but almost none of it transfers: the train/val gap reaches 26.8 points, the classic fine-grained overfit signature.',
      stats: [['Test top-1', '7.67%'], ['Train/val gap', '26.8 pp']],
    },
    {
      stage: 3,
      title: '3 · Tuned SGD recipe',
      top1: 49.65,
      gap: null,
      note: 'A better optimisation recipe takes test top-1 from 7.67% to 49.65% — the report does not list this run’s train/val gap.',
      sideTitle: 'Optimisation first, regularisation next',
      sideDesc: 'Fixing the training recipe alone multiplies what the network can express into weights: 49.65% top-1. But the recipe does not yet constrain memorisation — that is the next step.',
      stats: [['Test top-1', '49.65%'], ['Train/val gap', 'not stated']],
    },
    {
      stage: 4,
      title: '4 · + Regularisation recipe',
      top1: 51.24,
      gap: 6.9,
      note: 'Random erasing, label smoothing, mixup, dropout and a warmup schedule cut the train/val gap from 26.8 to 6.9 points. The scratch ceiling lands at 51.24% — still 32.57 pp under the pretrained ResNet-50 (83.81%).',
      sideTitle: 'Overfitting halved — and the ceiling revealed',
      sideDesc: 'The regularisation recipe nearly closes the train/val gap (26.8 → 6.9 points) and sets the from-scratch ceiling at 51.24% top-1. The pretrained ResNet-50 still clears it by 32.57 points — the measured price of not pretraining.',
      stats: [['Test top-1', '51.24%'], ['Train/val gap', '6.9 pp']],
    },
  ];
  const TD_CEILING = 83.81;

  const tdStages = Array.from(document.querySelectorAll('#tdStages [data-stage]'));
  const tdBars = document.getElementById('tdBars');
  const tdTitle = document.getElementById('tdTitle');
  const tdNote = document.getElementById('tdNote');
  const tdSideTitle = document.getElementById('tdSideTitle');
  const tdSideDesc = document.getElementById('tdSideDesc');
  const tdStats = document.getElementById('tdStats');

  function renderStage(i) {
    const s = TD_STAGES[i];
    if (!s) return;
    tdTitle.textContent = s.title;
    tdNote.textContent = s.note;
    tdSideTitle.textContent = s.sideTitle;
    tdSideDesc.textContent = s.sideDesc;
    tdStages.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.stage) === i)));

    tdStats.textContent = '';
    s.stats.forEach(([k, v]) => {
      const div = document.createElement('div');
      div.className = 'stat';
      const kk = document.createElement('span');
      kk.className = 'k';
      kk.textContent = k;
      const vv = document.createElement('span');
      vv.className = 'v';
      vv.textContent = v;
      div.append(kk, vv);
      tdStats.append(div);
    });

    tdBars.textContent = '';
    const li = document.createElement('li');
    li.className = 'bar-row scratch';
    const top = document.createElement('div');
    top.className = 'bar-top';
    const label = document.createElement('span');
    label.className = 'bar-label';
    label.textContent = 'Scratch CNN — test top-1';
    const val = document.createElement('span');
    val.className = 'bar-val';
    val.textContent = s.top1.toFixed(2) + '%';
    top.append(label, val);

    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('i');
    fill.style.width = s.top1 + '%';
    fill.className = 'td-fill';
    const ceiling = document.createElement('span');
    ceiling.className = 'ceiling';
    ceiling.style.left = TD_CEILING + '%';
    ceiling.title = 'ResNet-50: 83.81%';
    const flag = document.createElement('span');
    flag.className = 'ceiling-flag';
    flag.style.left = TD_CEILING + '%';
    flag.textContent = 'ResNet-50 · 83.81%';
    track.append(fill, ceiling, flag);
    li.append(top, track);
    tdBars.append(li);

    if (s.gap !== null) {
      const gapLi = document.createElement('li');
      gapLi.className = 'bar-row scratch td-stats-gap';
      const gTop = document.createElement('div');
      gTop.className = 'bar-top';
      const gLabel = document.createElement('span');
      gLabel.className = 'bar-label';
      gLabel.textContent = 'Train/val gap';
      const gVal = document.createElement('span');
      gVal.className = 'bar-val';
      gVal.textContent = s.gap.toFixed(1) + ' pp';
      gTop.append(gLabel, gVal);
      const gTrack = document.createElement('div');
      gTrack.className = 'bar-track';
      const gFill = document.createElement('i');
      gFill.style.width = (s.gap / 40 * 100) + '%';
      gFill.className = 'td-gap-fill';
      gTrack.append(gFill);
      gapLi.append(gTop, gTrack);
      tdBars.append(gapLi);
    }
  }

  tdStages.forEach((b) => {
    b.addEventListener('click', () => renderStage(Number(b.dataset.stage)));
  });
  renderStage(0);

  // ---------------------------------------------------------------------
  // v2 · 4b · Grad-CAM blend explorer — composite the real figure panels
  // ---------------------------------------------------------------------
  const blendImg = new Image();
  const GC_PANEL_W = 572; // 1716 / 3 panels in the figure
  const blendScratch = document.getElementById('blendScratch');
  const blendResnet = document.getElementById('blendResnet');
  const blendOpacity = document.getElementById('blendOpacity');
  const blendOut = document.getElementById('blendOut');
  let blendAlpha = 55;
  let blendReady = false;

  function renderBlend() {
    if (!blendReady || !blendScratch || !blendResnet) return;
    const a = blendAlpha / 100;
    [[blendScratch, GC_PANEL_W], [blendResnet, GC_PANEL_W * 2]].forEach(([canvas, sx]) => {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(blendImg, 0, 0, GC_PANEL_W, canvas.height, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = a;
      ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(blendImg, sx, 0, GC_PANEL_W, canvas.height, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    });
  }

  blendImg.onload = () => { blendReady = true; renderBlend(); };

  blendOpacity.addEventListener('input', () => {
    blendAlpha = Number(blendOpacity.value);
    blendOut.textContent = blendAlpha + '%';
    blendOpacity.setAttribute('aria-valuetext', blendAlpha + '% heat map');
    renderBlend();
  });

  // follow the Grad-CAM case picker (re-queried: the original IIFE is closed)
  const gcCaseBtns = Array.from(document.querySelectorAll('#gcCases [data-case]'));
  gcCaseBtns.forEach((b) => {
    b.addEventListener('click', () => {
      blendReady = false;
      blendImg.src = 'assets/gradcam/case' + b.dataset.case + '.webp';
    });
  });

  blendImg.src = 'assets/gradcam/case1.webp';

})();
