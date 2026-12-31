/* Browser simulation of the FreeRTOS parking-system logic.
   Documented behaviour only — no FreeRTOS code runs here. */
(() => {
  'use strict';

  const TOTAL_SPOTS = 5;
  const OPEN_ANGLE = -80;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const GATE_DEG_PER_MS = reducedMotion ? 2 : 0.1; // full 80° swing in 800 ms

  const $ = (id) => document.getElementById(id);
  const statePill = $('statePill');
  const spotsCount = $('spotsCount');
  const liveStatus = $('liveStatus');
  const logEl = $('log');
  const arm = $('arm');
  const car = $('car');
  const slotsGroup = $('slots');
  const ledRed = $('ledRed');
  const ledGreen = $('ledGreen');
  const btnArrive = $('btn-arrive');
  const btnObstacle = $('btn-obstacle');
  const btnExit = $('btn-exit');
  const btnReset = $('btn-reset');
  const autoTraffic = $('autoTraffic');
  const autoSpeed = $('autoSpeed');
  const autoSpeedLabel = $('autoSpeedLabel');
  const fsmItems = Array.from(document.querySelectorAll('.fsm li'));

  // ---- state ------------------------------------------------------------
  let spots = TOTAL_SPOTS;
  let gateState = 'IDLE_CLOSED';
  let gateBusy = false;       // simulates the gate mutex held by one task
  let gateTask = null;         // 'ENTRY' | 'EXIT' — task owning the gate cycle
  let gateDir = null;         // 'opening' | 'closing' | null
  let gateResolve = null;
  let gatePaused = false;
  let gateAngle = 0;
  let runId = 0;
  let obstacleTimer = null;
  let autoTimer = null;
  let clockStart = performance.now();

  // ---- v2 state: trace timeline + priority lab ---------------------------
  const TRACE_WINDOW_S = 30;
  const tracePoints = [];   // {task, t}
  const traceSpans = [];    // {task, t0, t1|null}
  const spotsHistory = [];  // {t, count}
  const DOC_PRIO = ['SAFETY', 'ENTRY', 'EXIT', 'DISPLAY']; // documented order, highest first
  let priorities = DOC_PRIO.slice();
  let queuedObstacle = null; // t of an obstacle waiting behind a higher-prio gate task

  // ---- slots ------------------------------------------------------------
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const slotEls = [];
  for (let i = 0; i < TOTAL_SPOTS; i++) {
    const x = 498 + i * 60;
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'slot');

    const base = document.createElementNS(SVG_NS, 'rect');
    base.setAttribute('x', x); base.setAttribute('y', 156);
    base.setAttribute('width', 50); base.setAttribute('height', 64);
    base.setAttribute('rx', 8); base.setAttribute('class', 'slot-base');

    const fill = document.createElementNS(SVG_NS, 'rect');
    fill.setAttribute('x', x); fill.setAttribute('y', 156);
    fill.setAttribute('width', 50); fill.setAttribute('height', 64);
    fill.setAttribute('rx', 8); fill.setAttribute('class', 'slot-fill');

    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', x + 25); label.setAttribute('y', 192);
    label.setAttribute('class', 'slot-label');
    label.textContent = 'P' + (i + 1);

    g.append(base, fill, label);
    slotsGroup.append(g);
    slotEls.push(g);
  }

  function renderSpots() {
    const occupied = TOTAL_SPOTS - spots;
    slotEls.forEach((el, i) => el.classList.toggle('occupied', i < occupied));
    spotsCount.textContent = spots + ' / ' + TOTAL_SPOTS;
  }

  // ---- rendering --------------------------------------------------------
  function setGateState(state) {
    gateState = state;
    statePill.textContent = state;
    statePill.dataset.state = state;
    fsmItems.forEach((li) => li.classList.toggle('active', li.dataset.state === state));
    liveStatus.textContent = 'Gate state ' + state.replaceAll('_', ' ') + '. ' +
      spots + ' free spots.';
  }

  function flash(el, cls) {
    el.classList.remove(cls);
    void el.getBoundingClientRect();
    el.classList.add(cls);
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove(cls), 1500);
  }

  function announce(text) { liveStatus.textContent = text; }

  function carPlace(tx, opacity) {
    car.style.transition = 'none';
    car.style.transform = 'translate(' + tx + 'px, 244px)';
    car.style.opacity = String(opacity);
    void car.getBoundingClientRect();
  }

  function carTo(tx, opacity, ms) {
    car.style.transition = 'transform ' + ms + 'ms cubic-bezier(.4,0,.2,1), opacity ' +
      Math.min(ms, 300) + 'ms linear';
    car.style.transform = 'translate(' + tx + 'px, 244px)';
    car.style.opacity = String(opacity);
  }

  const TASK_CLASS = {
    ISR: 'task-isr',
    ENTRY: 'task-entry',
    EXIT: 'task-exit',
    SAFETY: 'task-safety',
    DISPLAY: 'task-display',
  };

  function log(task, message) {
    const li = document.createElement('li');
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = 't+' + ((performance.now() - clockStart) / 1000).toFixed(1) + 's';
    const tk = document.createElement('span');
    tk.className = 'task ' + (TASK_CLASS[task] || '');
    tk.textContent = task;
    const msg = document.createElement('span');
    msg.className = 'msg';
    msg.textContent = message;
    li.append(t, tk, msg);
    logEl.prepend(li);
    while (logEl.children.length > 60) logEl.lastElementChild.remove();
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---- v2 helpers: trace recording ----------------------------------------
  const nowS = () => (performance.now() - clockStart) / 1000;

  function tracePoint(task) {
    tracePoints.push({ task, t: nowS() });
    if (tracePoints.length > 400) tracePoints.splice(0, tracePoints.length - 400);
  }

  function traceSpanStart(task) {
    traceSpans.push({ task, t0: nowS(), t1: null });
  }

  function traceSpanEnd(task) {
    for (let i = traceSpans.length - 1; i >= 0; i--) {
      if (traceSpans[i].task === task && traceSpans[i].t1 === null) {
        traceSpans[i].t1 = nowS();
        return;
      }
    }
  }

  function traceSpots() {
    spotsHistory.push({ t: nowS(), count: spots });
    if (spotsHistory.length > 600) spotsHistory.shift();
  }

  function prioRank(task) { return priorities.indexOf(task); }

  function safetyCanPreempt() {
    if (gateTask === null) return true;
    return prioRank('SAFETY') < prioRank(gateTask);
  }

  function flushQueuedObstacle() {
    if (!queuedObstacle) return;
    const waited = (nowS() - queuedObstacle.t).toFixed(1);
    const owner = queuedObstacle.task || 'gate';
    queuedObstacle = null;
    traceSpanEnd('SAFETY');
    tracePoint('SAFETY');
    log('SAFETY', 'queued obstacle handled late — it waited ' + waited +
      's while the ' + owner + ' cycle finished (what-if)');
    log('DISPLAY', 'design lesson: with safety above the gate tasks, this stop is instant');
    announce('Obstacle handled late in the what-if order. Restore the documented priorities.');
  }

  // ---- gate animation ---------------------------------------------------
  function moveGate(direction) {
    return new Promise((resolve) => {
      gateDir = direction;
      gateResolve = resolve;
      gatePaused = false;
      setGateState(direction === 'opening' ? 'OPENING' : 'CLOSING');
    });
  }

  let lastTs = performance.now();
  function tick(now) {
    const dt = Math.min(now - lastTs, 100);
    lastTs = now;

    if (gateDir && !gatePaused) {
      const target = gateDir === 'opening' ? OPEN_ANGLE : 0;
      const step = GATE_DEG_PER_MS * dt;
      if (gateAngle < target) gateAngle = Math.min(target, gateAngle + step);
      else if (gateAngle > target) gateAngle = Math.max(target, gateAngle - step);
      arm.setAttribute('transform', 'rotate(' + gateAngle.toFixed(2) + ' 337 172)');

      if (gateAngle === target) {
        setGateState(target === 0 ? 'IDLE_CLOSED' : 'IDLE_OPEN');
        const resolve = gateResolve;
        gateDir = null;
        gateResolve = null;
        if (resolve) resolve();
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // ---- entry task -------------------------------------------------------
  async function entryCycle(myRun) {
    log('ISR', 'SW2 pressed — entry semaphore given');
    if (gateBusy) {
      log('ENTRY', 'gate mutex is held — wait for the current cycle');
      return;
    }
    if (spots === 0) {
      log('ENTRY', 'xSemaphoreTake(spots, timeout 0) failed — lot is full');
      log('DISPLAY', 'red blink: entry denied');
      flash(ledRed, 'led-on-red');
      announce('Lot full. Entry denied.');
      return;
    }

    gateBusy = true;
    gateTask = 'ENTRY';
    traceSpanStart('ENTRY');
    spots -= 1;
    renderSpots();
    traceSpots();
    tracePoint('ENTRY');
    log('ENTRY', 'xSemaphoreTake succeeded — ' + spots + ' free spot' + (spots === 1 ? '' : 's') + ' left');
    log('ENTRY', 'gate: IDLE_CLOSED → OPENING');

    const opening = moveGate('opening');
    carPlace(-150, 1);
    carTo(170, 1, reducedMotion ? 50 : 450);
    await opening;
    if (myRun !== runId) return;
    log('ENTRY', 'gate at IDLE_OPEN — car passes');
    carTo(520, 0, reducedMotion ? 50 : 750);
    await sleep(reducedMotion ? 80 : 750);
    if (myRun !== runId) return;

    log('ENTRY', 'gate: IDLE_OPEN → CLOSING');
    await moveGate('closing');
    if (myRun !== runId) return;

    carPlace(520, 0);
    gateBusy = false;
    gateTask = null;
    traceSpanEnd('ENTRY');
    flushQueuedObstacle();
    tracePoint('DISPLAY');
    log('DISPLAY', 'gate IDLE_CLOSED — free spots: ' + spots);
    announce('Gate idle closed. ' + spots + ' free spots.');
  }

  // ---- exit task --------------------------------------------------------
  async function exitCycle(myRun) {
    log('EXIT', 'exit event — exit task wakes');
    if (gateBusy) {
      log('EXIT', 'gate mutex is held — wait for the current cycle');
      return;
    }
    if (spots === TOTAL_SPOTS) {
      log('EXIT', 'no cars are parked — nothing to release');
      return;
    }

    gateBusy = true;
    gateTask = 'EXIT';
    traceSpanStart('EXIT');
    log('EXIT', 'gate: IDLE_CLOSED → OPENING');
    await moveGate('opening');
    if (myRun !== runId) return;

    log('EXIT', 'gate at IDLE_OPEN — car leaves');
    carPlace(500, 1);
    carTo(-150, 0, reducedMotion ? 60 : 950);
    await sleep(reducedMotion ? 120 : 950);
    if (myRun !== runId) return;

    spots += 1;
    renderSpots();
    traceSpots();
    tracePoint('EXIT');
    log('EXIT', 'xSemaphoreGive — ' + spots + ' free spot' + (spots === 1 ? '' : 's') + ' left');
    log('EXIT', 'gate: IDLE_OPEN → CLOSING');
    await moveGate('closing');
    if (myRun !== runId) return;

    gateBusy = false;
    gateTask = null;
    traceSpanEnd('EXIT');
    flushQueuedObstacle();
    tracePoint('DISPLAY');
    log('DISPLAY', 'gate IDLE_CLOSED — free spots: ' + spots);
    announce('Gate idle closed. ' + spots + ' free spots.');
  }

  // ---- safety task (SW1) ------------------------------------------------
  function scheduleResume(myRun) {
    clearTimeout(obstacleTimer);
    obstacleTimer = setTimeout(() => {
      if (myRun !== runId || !gateDir || !gatePaused) return;
      gatePaused = false;
      traceSpanEnd('SAFETY');
      setGateState(gateDir === 'opening' ? 'OPENING' : 'CLOSING');
      log('SAFETY', 'obstacle cleared — interrupted cycle resumes');
    }, reducedMotion ? 500 : 1600);
  }

  function obstaclePress() {
    log('ISR', 'SW1 pressed — safety semaphore given');
    tracePoint('ISR');
    flash(ledGreen, 'led-on-green');

    if (!gateDir && !gateBusy) {
      log('SAFETY', 'gate is not moving — nothing to stop');
      return;
    }
    const myRun = runId;
    if (gatePaused) {
      log('SAFETY', 'gate is already held in STOPPED_OBSTACLE');
      scheduleResume(myRun);
      return;
    }

    // Priority lab: with safety ranked below the task that owns the gate
    // cycle, the safety task cannot preempt — its event queues instead.
    if (gateDir && !safetyCanPreempt()) {
      queuedObstacle = { t: nowS(), task: gateTask };
      traceSpanStart('SAFETY');
      log('SAFETY', 'priority below ' + gateTask + ' — obstacle event QUEUED (what-if order)');
      announce('Obstacle queued behind ' + gateTask + ' — the documented order prevents this.');
      return;
    }

    if (!gateDir) {
      log('SAFETY', 'gate is not moving — nothing to stop');
      return;
    }

    gatePaused = true;
    setGateState('STOPPED_OBSTACLE');
    traceSpanStart('SAFETY');
    log('SAFETY', 'gate stopped while ' + gateDir.toUpperCase() + ' → STOPPED_OBSTACLE');
    announce('Safety stop. Gate held in stopped obstacle state.');
    scheduleResume(myRun);
  }

  // ---- auto traffic -----------------------------------------------------
  function autoIntervalMs() {
    const s = parseFloat(autoSpeed.value);
    return Math.max(600, s * 1000);
  }

  function refreshSpeedLabel() {
    autoSpeedLabel.textContent = parseFloat(autoSpeed.value).toFixed(1) + ' s / event';
  }

  function toggleAuto() {
    clearInterval(autoTimer);
    autoTimer = null;
    if (!autoTraffic.checked) return;
    autoTimer = setInterval(() => {
      if (gateBusy) return;
      if (spots === 0) exitCycle(runId);
      else if (spots === TOTAL_SPOTS) entryCycle(runId);
      else if (Math.random() < 0.62) entryCycle(runId);
      else exitCycle(runId);
    }, autoIntervalMs());
  }

  // ---- reset ------------------------------------------------------------
  function reset() {
    runId += 1;
    clearTimeout(obstacleTimer);
    clearInterval(autoTimer);
    obstacleTimer = null;
    autoTimer = null;
    autoTraffic.checked = false;

    gateDir = null;
    gateResolve = null;
    gatePaused = false;
    gateAngle = 0;
    gateBusy = false;
    arm.setAttribute('transform', 'rotate(0 337 172)');

    carPlace(-150, 0);
    car.style.transition = 'none';

    ledRed.classList.remove('led-on-red');
    ledGreen.classList.remove('led-on-green');

    spots = TOTAL_SPOTS;
    renderSpots();
    clockStart = performance.now();
    logEl.textContent = '';
    tracePoints.length = 0;
    traceSpans.length = 0;
    spotsHistory.length = 0;
    queuedObstacle = null;
    setDocumentedPriorities(true);

    setGateState('IDLE_CLOSED');
    log('DISPLAY', 'system reset — 5 free spots, gate IDLE_CLOSED');
    announce('Simulator reset. Gate idle closed. 5 free spots.');
  }

  // ---- v2: priority lab UI -----------------------------------------------
  const prioListEl = $('prioList');
  const prioResetBtn = $('prioReset');
  const labVerdict = $('labVerdict');
  const PRIO_HINT = { SAFETY: 'obstacle stop', ENTRY: 'gate cycle', EXIT: 'gate cycle', DISPLAY: 'log view' };

  function labVerdictFor() {
    const entryRank = prioRank('ENTRY'), exitRank = prioRank('EXIT'), safetyRank = prioRank('SAFETY');
    if (safetyRank < entryRank && safetyRank < exitRank) {
      return { cls: 'ok',
        text: 'Documented order: safety preempts a moving gate instantly.' };
    }
    const below = [entryRank, exitRank].filter((r) => r < safetyRank).length;
    return { cls: 'warn',
      text: 'Safety sits below ' + below + ' gate task' + (below === 1 ? '' : 's') +
        ' in this what-if order — obstacle events will queue behind a moving gate. ' +
        'Press Obstacle while the gate moves to watch the stop arrive too late.' };
  }

  function renderPriorities() {
    prioListEl.textContent = '';
    priorities.forEach((task, i) => {
      const li = document.createElement('li');
      li.dataset.task = task;
      if (i === 0) li.classList.add('prio-top');
      if (task === 'SAFETY' && i > Math.min(prioRank('ENTRY'), prioRank('EXIT'))) li.classList.add('prio-inverted');

      const rank = document.createElement('span');
      rank.className = 'prio-rank';
      rank.textContent = String(i + 1);

      const name = document.createElement('span');
      name.className = 'prio-name';
      name.textContent = task;

      const hint = document.createElement('span');
      hint.className = 'prio-hint';
      hint.textContent = PRIO_HINT[task];

      const up = document.createElement('button');
      up.type = 'button';
      up.textContent = '↑';
      up.setAttribute('aria-label', 'Raise ' + task + ' priority');
      up.disabled = i === 0;
      up.addEventListener('click', () => movePriority(i, -1));

      const down = document.createElement('button');
      down.type = 'button';
      down.textContent = '↓';
      down.setAttribute('aria-label', 'Lower ' + task + ' priority');
      down.disabled = i === priorities.length - 1;
      down.addEventListener('click', () => movePriority(i, 1));

      li.append(rank, name, hint, up, down);
      prioListEl.append(li);
    });
    const v = labVerdictFor();
    labVerdict.className = 'lab-verdict ' + v.cls;
    labVerdict.textContent = v.text;
  }

  function movePriority(index, delta) {
    const j = index + delta;
    if (j < 0 || j >= priorities.length) return;
    const tmp = priorities[index];
    priorities[index] = priorities[j];
    priorities[j] = tmp;
    // If the restored order lets safety preempt again and nothing owns the
    // gate, service a queued obstacle immediately; otherwise the cycle-end
    // flush handles it.
    if (queuedObstacle && !gateBusy && safetyCanPreempt()) flushQueuedObstacle();
    renderPriorities();
    log('DISPLAY', 'priority order changed (what-if): ' + priorities.join(' > '));
  }

  function setDocumentedPriorities(silent) {
    priorities = DOC_PRIO.slice();
    renderPriorities();
    if (!silent) log('DISPLAY', 'documented priority order restored: SAFETY > ENTRY > EXIT > DISPLAY');
  }

  prioResetBtn.addEventListener('click', () => {
    setDocumentedPriorities(false);
    if (queuedObstacle && !gateBusy) flushQueuedObstacle();
  });

  // ---- v2: trace renderer -------------------------------------------------
  const traceEl = $('trace');
  const LANE_Y = { ISR: 10, SAFETY: 40, ENTRY: 66, EXIT: 92, DISPLAY: 118 };
  const LANE_COLORS = { ISR: '#FBBF24', SAFETY: '#F87171', ENTRY: '#7C5CFF', EXIT: '#3B82F6', DISPLAY: '#34D399' };
  const TRACE_X0 = 70, TRACE_X1 = 812, SPOTS_BASE_Y = 160;

  function xFor(t, tNow) {
    return TRACE_X0 + ((t - (tNow - TRACE_WINDOW_S)) / TRACE_WINDOW_S) * (TRACE_X1 - TRACE_X0);
  }

  function renderTrace() {
    const tNow = nowS();
    const parts = [];
    parts.push('<defs></defs>');

    for (const [task, y] of Object.entries(LANE_Y)) {
      parts.push('<text class="lane-label" x="6" y="' + (y + 3) + '">' + task + '</text>');
      parts.push('<line class="gridline" x1="' + TRACE_X0 + '" y1="' + y + '" x2="' + TRACE_X1 + '" y2="' + y + '"/>');
    }
    parts.push('<text class="lane-label" x="6" y="' + (SPOTS_BASE_Y - 2) + '">SPOTS</text>');

    for (const s of traceSpans) {
      const x0 = Math.max(TRACE_X0, xFor(s.t0, tNow));
      const x1 = Math.min(TRACE_X1, s.t1 === null ? xFor(tNow, tNow) : xFor(s.t1, tNow));
      if (x1 <= TRACE_X0 || x0 >= TRACE_X1) continue;
      const y = LANE_Y[s.task];
      parts.push('<rect class="span-bar" x="' + x0.toFixed(1) + '" y="' + (y - 3) +
        '" width="' + Math.max(2, x1 - x0).toFixed(1) + '" height="6" rx="3" fill="' + LANE_COLORS[s.task] + '" opacity="0.55"/>');
    }

    for (const p of tracePoints) {
      if (p.t < tNow - TRACE_WINDOW_S) continue;
      const x = xFor(p.t, tNow);
      parts.push('<line class="pt" x1="' + x.toFixed(1) + '" y1="' + (LANE_Y[p.task] - 7) +
        '" x2="' + x.toFixed(1) + '" y2="' + (LANE_Y[p.task] + 7) + '" stroke="' + LANE_COLORS[p.task] + '"/>');
    }

    if (spotsHistory.length >= 1) {
      let d = '';
      let prev = null;
      for (const h of spotsHistory) {
        if (h.t < tNow - TRACE_WINDOW_S) { prev = h; continue; }
        const x = xFor(h.t, tNow);
        const y = SPOTS_BASE_Y - (h.count / TOTAL_SPOTS) * 26;
        if (d === '') d = 'M' + x.toFixed(1) + ' ' + y.toFixed(1);
        else {
          if (prev) d += ' L' + x.toFixed(1) + ' ' + (SPOTS_BASE_Y - (prev.count / TOTAL_SPOTS) * 26).toFixed(1);
          d += ' L' + x.toFixed(1) + ' ' + y.toFixed(1);
        }
        prev = h;
      }
      if (d) parts.push('<path class="spots-step" d="' + d + '"/>');
      const last = spotsHistory[spotsHistory.length - 1];
      if (last && last.t >= tNow - TRACE_WINDOW_S && last.count === 0) {
        parts.push('<text class="spots-zero" x="' + (TRACE_X1 - 58) + '" y="' + (SPOTS_BASE_Y - 36) + '">LOT FULL</text>');
      }
    }

    parts.push('<line class="gridline" x1="' + xFor(tNow - TRACE_WINDOW_S + 0.001, tNow) +
      '" y1="4" x2="' + xFor(tNow - TRACE_WINDOW_S + 0.001, tNow) + '" y2="' + SPOTS_BASE_Y + '"/>');
    traceEl.innerHTML = parts.join('');
  }
  setInterval(renderTrace, 400);

  // ---- wiring -----------------------------------------------------------
  btnArrive.addEventListener('click', () => entryCycle(runId));
  btnExit.addEventListener('click', () => exitCycle(runId));
  btnObstacle.addEventListener('click', obstaclePress);
  btnReset.addEventListener('click', reset);
  autoTraffic.addEventListener('change', toggleAuto);
  autoSpeed.addEventListener('input', () => { refreshSpeedLabel(); toggleAuto(); });
  autoSpeed.addEventListener('change', () => { refreshSpeedLabel(); toggleAuto(); });

  renderSpots();
  setGateState('IDLE_CLOSED');
  traceSpots();
  renderPriorities();
  refreshSpeedLabel();
  log('DISPLAY', 'boot: 5 free spots, gate IDLE_CLOSED');
})();
