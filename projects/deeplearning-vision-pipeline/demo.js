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
