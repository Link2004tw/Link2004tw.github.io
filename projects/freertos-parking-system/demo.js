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
  const fsmItems = Array.from(document.querySelectorAll('.fsm li'));

  // ---- state ------------------------------------------------------------
  let spots = TOTAL_SPOTS;
  let gateState = 'IDLE_CLOSED';
  let gateBusy = false;       // simulates the gate mutex held by one task
  let gateDir = null;         // 'opening' | 'closing' | null
  let gateResolve = null;
  let gatePaused = false;
  let gateAngle = 0;
  let runId = 0;
  let obstacleTimer = null;
  let autoTimer = null;
  let clockStart = performance.now();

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
    spots -= 1;
    renderSpots();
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
    log('EXIT', 'xSemaphoreGive — ' + spots + ' free spot' + (spots === 1 ? '' : 's') + ' left');
    log('EXIT', 'gate: IDLE_OPEN → CLOSING');
    await moveGate('closing');
    if (myRun !== runId) return;

    gateBusy = false;
    log('DISPLAY', 'gate IDLE_CLOSED — free spots: ' + spots);
    announce('Gate idle closed. ' + spots + ' free spots.');
  }

  // ---- safety task (SW1) ------------------------------------------------
  function scheduleResume(myRun) {
    clearTimeout(obstacleTimer);
    obstacleTimer = setTimeout(() => {
      if (myRun !== runId || !gateDir || !gatePaused) return;
      gatePaused = false;
      setGateState(gateDir === 'opening' ? 'OPENING' : 'CLOSING');
      log('SAFETY', 'obstacle cleared — interrupted cycle resumes');
    }, reducedMotion ? 500 : 1600);
  }

  function obstaclePress() {
    log('ISR', 'SW1 pressed — safety semaphore given');
    flash(ledGreen, 'led-on-green');

    if (!gateDir) {
      log('SAFETY', 'gate is not moving — nothing to stop');
      return;
    }
    const myRun = runId;
    if (gatePaused) {
      log('SAFETY', 'gate is already held in STOPPED_OBSTACLE');
      scheduleResume(myRun);
      return;
    }

    gatePaused = true;
    setGateState('STOPPED_OBSTACLE');
    log('SAFETY', 'gate stopped while ' + gateDir.toUpperCase() + ' → STOPPED_OBSTACLE');
    announce('Safety stop. Gate held in stopped obstacle state.');
    scheduleResume(myRun);
  }

  // ---- auto traffic -----------------------------------------------------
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
    }, reducedMotion ? 1400 : 2600);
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

    setGateState('IDLE_CLOSED');
    log('DISPLAY', 'system reset — 5 free spots, gate IDLE_CLOSED');
    announce('Simulator reset. Gate idle closed. 5 free spots.');
  }

  // ---- wiring -----------------------------------------------------------
  btnArrive.addEventListener('click', () => entryCycle(runId));
  btnExit.addEventListener('click', () => exitCycle(runId));
  btnObstacle.addEventListener('click', obstaclePress);
  btnReset.addEventListener('click', reset);
  autoTraffic.addEventListener('change', toggleAuto);

  renderSpots();
  setGateState('IDLE_CLOSED');
  log('DISPLAY', 'boot: 5 free spots, gate IDLE_CLOSED');
})();
