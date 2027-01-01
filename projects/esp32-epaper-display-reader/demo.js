(() => {
  'use strict';

  const STORAGE_KEY = 'epaper-reader-mock-v1';
  const SCREEN_W = 250;
  const VISIBLE_ROWS = 5;
  const ROW_H = 17;
  const LIST_Y_START = 22;
  const CHARS_PER_LINE = 26;
  const CHARS_PER_PAGE = 130;
  const LINE_HEIGHT = 14;
  const CONTENT_Y_START = 32;
  const CONTENT_MAX_Y = 110;
  const LONG_PRESS_MS = 800;
  const MAX_UPLOAD_BYTES = 200 * 1024;

  // ---------- Sample books (original demo text, written for this page) ----------
  const SAMPLE_BOOKS = [
    {
      name: 'a_short_history_of_maps.txt',
      text: 'Maps began as lists of landmarks. A traveller would remember the river, the tall tree, the bend where the road forked, and that was enough to find the way back.\n\nThe first drawn maps kept only what a walker needed: a line for the path, a mark for water, a warning where the ground turned soft. Scale came much later, and with it the strange idea that a sheet of paper could stand in for a whole country.\n\nEvery map is a choice. It leaves something out so that something else can be read. The best ones are honest about what they omit.'
    },
    {
      name: 'collected_notes_on_rain.txt',
      text: 'Rain is not one thing. There is the fine mist that settles on wool, the hard summer shower that bounces off the pavement, and the steady grey rain that lasts a whole afternoon and makes the streets quiet.\n\nPeople plan around it more than they admit. A market, a match, a wedding, a walk home: each has its own weather.\n\nA window, a cup, and nowhere to be is the oldest way to enjoy it.'
    },
    {
      name: 'notes_on_tides.txt',
      text: 'The moon pulls the sea, and the sea answers twice a day. In most places the water rises and falls on a rhythm close to twelve and a half hours, which is why high tide drifts later by about fifty minutes each day.\n\nThe sun pulls too, though less strongly. When sun and moon line up at new and full moon their pulls add, and the tides swing widest; at the quarter moons they partly cancel and the range is smallest.\n\nCoastlines shape what remains. A narrow bay can push a small ocean tide into a bore, while a shallow sea may barely notice the moon at all. Sailors have always known this without needing the arithmetic.'
    },
    {
      name: 'the_clockmakers_apprentice.txt',
      text: 'On her first morning in the workshop, the apprentice was told to take apart a single escapement and put it back together before lunch. She finished at dusk, with three screws left over and the firm belief that she had broken something important.\n\nThe clockmaker did not scold her. He turned the mechanism over, found the three screws in their places after all, and said that the lesson was not the clock. The lesson was that patience has a sound: a slow tick that does not hurry, no matter who is watching.\n\nShe stayed for four years.'
    },
    {
      name: 'the_lantern_keeper.txt',
      text: 'Every evening the lantern keeper climbed the hundred and twelve steps to the lamp room, carrying a tin of oil and a soft cloth. He wiped the glass first, then trimmed the wick, then waited for the dark to finish arriving before he lit the flame.\n\nShips passed his island all night. He never learned their names and they never learned his. That was the arrangement, and he found it a comfort: to be useful to strangers without being known by them.\n\nOne winter a storm stayed for nine days. Each dusk he climbed the stairs and each dawn he climbed down, and the lamp burned through the wind as though the wind were merely weather.\n\nWhen he retired, the town sent a small brass telescope with a card signed by forty sailors he had never met.'
    },
    {
      name: 'the_long_way_home_from_a_small_harbour_town.txt',
      text: 'The bus left at six. She had forty minutes to decide whether she was going.\n\nAt five past, she picked up her bag. At ten past, she set it down again. At twenty past, she chose the bus.\n\nSome journeys are not decided by maps. They are decided by which coat you put on.'
    }
  ];

  // ---------- Persistent model ----------
  const defaults = () => ({
    dark: false,
    battery: 82,
    bookmarks: [],           // { file, page }
    progress: {},            // file -> page
    uploads: []              // { name, text }
  });

  let saved = defaults();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        if (typeof p.dark === 'boolean') saved.dark = p.dark;
        if (Number.isFinite(p.battery)) saved.battery = Math.max(0, Math.min(100, Math.round(p.battery)));
        if (Array.isArray(p.bookmarks)) {
          saved.bookmarks = p.bookmarks.filter(b => b && typeof b.file === 'string'
            && Number.isFinite(b.page) && b.page >= 1)
            .map(b => ({ file: b.file, page: Math.floor(b.page) }));
        }
        if (p.progress && typeof p.progress === 'object') {
          for (const k of Object.keys(p.progress)) {
            if (typeof p.progress[k] === 'number' && p.progress[k] >= 1) saved.progress[k] = Math.floor(p.progress[k]);
          }
        }
        if (Array.isArray(p.uploads)) {
          saved.uploads = p.uploads.filter(u => u && typeof u.name === 'string'
            && typeof u.text === 'string' && u.name.toLowerCase().endsWith('.txt'));
        }
      }
    }
  } catch (e) { /* storage unavailable: keep defaults */ }

  let books = [];
  function buildBooks() {
    const map = new Map();
    for (const b of SAMPLE_BOOKS) map.set(b.name, b.text);
    for (const u of saved.uploads) map.set(u.name, u.text);
    books = [...map.entries()]
      .map(([name, text]) => ({ name, text }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  buildBooks();

  const state = {
    screen: 'list',
    selected: 0,
    selectedBookmark: 0,
    settingsSel: 0,
    currentBook: null,
    currentPage: 1,
    dark: saved.dark,
    battery: saved.battery
  };

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        dark: state.dark,
        battery: state.battery,
        bookmarks: saved.bookmarks,
        progress: saved.progress,
        uploads: saved.uploads
      }));
    } catch (e) { /* ignore quota / privacy-mode errors */ }
  }

  // ---------- Helpers ----------
  const $ = (id) => document.getElementById(id);
  const epaperEl = $('epaper');
  const epStage = $('epStage');
  const epTitle = $('epTitle');
  const epRight = $('epRight');
  const epBody = $('epBody');
  const epFooter = $('epFooter');
  const epBattery = $('epBattery');
  const epFlash = $('epFlash');
  const screenWrap = $('screenWrap');
  const pressStatus = $('pressStatus');
  const epLive = $('epLive');
  const demoCard = $('demoCard');
  const keyHelp = $('keyHelp');
  const batteryInput = $('battery');
  const batteryOut = $('batteryOut');
  const flashToggle = $('flashToggle');
  const txtUpload = $('txtUpload');
  const uploadNote = $('uploadNote');

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function displayName(filename, limit) {
    let label = filename.endsWith('.txt') ? filename.slice(0, -4) : filename;
    if (label.length > limit) label = label.slice(0, limit - 2) + '..';
    return label;
  }

  function bookByName(name) {
    return books.find(b => b.name === name) || null;
  }
  function totalPages(name) {
    const b = bookByName(name);
    if (!b) return 1;
    return Math.max(1, Math.floor(b.text.length / CHARS_PER_PAGE) + 1);
  }
  function hasBookmark(file, page) {
    return saved.bookmarks.some(b => b.file === file && b.page === page);
  }
  function saveBookmark(file, page) {
    if (hasBookmark(file, page)) return false;
    saved.bookmarks.push({ file, page });
    return true;
  }
  function saveProgress(file, page) {
    saved.progress[file] = page;
  }

  // ---------- Screen scaling ----------
  function fitStage() {
    const w = screenWrap.clientWidth;
    if (!w) return;
    epStage.style.transform = 'scale(' + (w / SCREEN_W) + ')';
  }
  if ('ResizeObserver' in window) {
    new ResizeObserver(fitStage).observe(screenWrap);
  }
  window.addEventListener('resize', fitStage);
  fitStage();

  // ---------- Word wrap (mirrors drawReadingPage) ----------
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  measureCtx.font = '12px "DejaVu Sans Mono", ui-monospace, Menlo, Consolas, monospace';

  function wrapPage(content) {
    const spaceWidth = measureCtx.measureText('A B').width - measureCtx.measureText('AB').width;
    const maxX = SCREEN_W - 4;
    let cursorX = 4;
    let cursorY = CONTENT_Y_START;
    let word = '';
    const lines = [];
    let pos = 0;

    while (pos < content.length && cursorY <= CONTENT_MAX_Y) {
      const c = content.charAt(pos++);
      if (c === ' ' || c === '\n') {
        if (word.length > 0) {
          const wordWidth = measureCtx.measureText(word).width + spaceWidth;
          if (cursorX + wordWidth > maxX) {
            cursorX = 4; cursorY += LINE_HEIGHT;
            if (cursorY > CONTENT_MAX_Y) break;
          }
          lines.push({ x: cursorX, y: cursorY, text: word });
          cursorX += wordWidth;
          word = '';
        }
        if (c === '\n') {
          cursorX = 4; cursorY += LINE_HEIGHT;
          if (cursorY > CONTENT_MAX_Y) break;
        }
      } else {
        word += c;
        if (word.length > CHARS_PER_LINE) {
          const w = measureCtx.measureText(word).width;
          if (cursorX + w > maxX) {
            cursorX = 4; cursorY += LINE_HEIGHT;
            if (cursorY > CONTENT_MAX_Y) break;
          }
          lines.push({ x: cursorX, y: cursorY, text: word });
          cursorX += w;
          word = '';
        }
      }
    }
    if (word.length > 0 && cursorY <= CONTENT_MAX_Y) lines.push({ x: cursorX, y: cursorY, text: word });
    return lines;
  }

  // ---------- Rendering the e-paper ----------
  let listScroll = 0;
  let bookmarksScroll = 0;
  let pendingTimers = [];
  let lastSig = null;
  let redraws = 0;
  let skipped = 0;

  function updateScroll(selected, count, offset) {
    if (selected < offset) offset = selected;
    if (selected >= offset + VISIBLE_ROWS) offset = selected - VISIBLE_ROWS + 1;
    const maxOff = Math.max(0, count - VISIBLE_ROWS);
    if (offset > maxOff) offset = maxOff;
    if (offset < 0) offset = 0;
    return offset;
  }

  function addLine(x, y, text) {
    const n = el('div', 'ep-line', text);
    n.style.left = x + 'px';
    n.style.top = (y - 10) + 'px';
    epBody.appendChild(n);
  }

  function addRow(top, height, selected, parts) {
    // parts: [{ text, x, right? }]
    const row = el('div', 'ep-row' + (selected ? ' sel' : ''));
    row.style.top = top + 'px';
    row.style.height = height + 'px';
    const textTop = height === ROW_H ? 3 : 2;
    for (const p of parts) {
      const span = el('span', '', p.text);
      span.style.left = p.x + 'px';
      span.style.top = textTop + 'px';
      if (p.rightAlign) span.style.right = '4px';
      row.appendChild(span);
    }
    epBody.appendChild(row);
  }

  function paint() {
    epaperEl.classList.toggle('dark', state.dark);
    epBody.textContent = '';
    epFooter.textContent = '';
    epBattery.textContent = '';

    if (state.screen === 'list') {
      const n = books.length;
      epTitle.textContent = 'E-READER';
      epRight.textContent = (saved.bookmarks.length > 0 ? '[' + saved.bookmarks.length + '] ' : '')
        + n + ' book' + (n !== 1 ? 's' : '');
      listScroll = updateScroll(state.selected, n, listScroll);
      if (n === 0) {
        addLine(6, LIST_Y_START + ROW_H, 'No books found.');
        addLine(6, LIST_Y_START + ROW_H * 2, 'Upload via WiFi:');
        addLine(6, LIST_Y_START + ROW_H * 3, '192.168.4.1');
      } else {
        for (let i = 0; i < VISIBLE_ROWS; i++) {
          const idx = listScroll + i;
          if (idx >= n) break;
          const isSel = idx === state.selected;
          const label = displayName(books[idx].name, 30);
          addRow(LIST_Y_START + i * ROW_H, ROW_H - 1, isSel, [
            { text: (isSel ? '> ' : '  ') + label, x: isSel ? 6 : 4 }
          ]);
        }
      }
      epFooter.textContent = 'UP/DN:sel TOP:bkmk L:set R:open';
      epaperEl.setAttribute('aria-label', 'E-paper screen: library list, ' + n + ' book' + (n !== 1 ? 's' : '')
        + (n > 0 ? ', ' + displayName(books[state.selected].name, 30) + ' selected' : ''));

    } else if (state.screen === 'bookmarks') {
      const n = saved.bookmarks.length;
      epTitle.textContent = 'BOOKMARKS';
      epRight.textContent = n + ' bookmark' + (n !== 1 ? 's' : '');
      bookmarksScroll = updateScroll(state.selectedBookmark, n, bookmarksScroll);
      if (n === 0) {
        addLine(6, LIST_Y_START + ROW_H, 'No bookmarks yet.');
        addLine(6, LIST_Y_START + ROW_H * 2, 'Hold RIGHT in a book');
        addLine(6, LIST_Y_START + ROW_H * 3, 'to save a bookmark.');
      } else {
        for (let i = 0; i < VISIBLE_ROWS; i++) {
          const idx = bookmarksScroll + i;
          if (idx >= n) break;
          const bm = saved.bookmarks[idx];
          const isSel = idx === state.selectedBookmark;
          const label = displayName(bm.file, 20);
          addRow(LIST_Y_START + i * ROW_H, ROW_H - 1, isSel, [
            { text: (isSel ? '> ' : '  ') + label + ' p' + bm.page, x: 4 }
          ]);
        }
      }
      epFooter.textContent = 'L:back  R:open  D:HOLD del';
      epaperEl.setAttribute('aria-label', 'E-paper screen: bookmarks, ' + n + ' bookmark' + (n !== 1 ? 's' : ''));

    } else if (state.screen === 'settings') {
      epTitle.textContent = 'SETTINGS';
      epRight.textContent = '';
      addRow(23, 17, state.settingsSel === 0, [
        { text: 'Dark:', x: 4 },
        { text: state.dark ? 'ON ' : 'OFF', x: 220 }
      ]);
      addRow(40, 17, state.settingsSel === 1, [
        { text: 'Apply', x: 4 }
      ]);
      epFooter.textContent = 'UP/DN:select  RIGHT:change  LEFT:back';
      epaperEl.setAttribute('aria-label', 'E-paper screen: settings, dark mode ' + (state.dark ? 'on' : 'off')
        + ', ' + (state.settingsSel === 0 ? 'Dark row' : 'Apply row') + ' selected');

    } else {
      const file = state.currentBook;
      const total = totalPages(file);
      const page = state.currentPage;
      epTitle.textContent = displayName(file, 16);
      epRight.textContent = '(' + page + '/' + total + ')';
      const book = bookByName(file);
      if (!book) {
        addLine(4, CONTENT_Y_START, 'Cannot open file.');
      } else {
        const content = book.text.slice((page - 1) * CHARS_PER_PAGE, page * CHARS_PER_PAGE).replace(/\r/g, '');
        for (const line of wrapPage(content)) addLine(line.x, line.y, line.text);
      }
      epFooter.textContent = (hasBookmark(file, page) ? '* ' : '') + 'L:back R:Pg Hold:Bk';
      epBattery.textContent = state.battery + '%';
      epaperEl.setAttribute('aria-label', 'E-paper screen: reading ' + displayName(file, 16)
        + ', page ' + page + ' of ' + total + ', battery ' + state.battery + ' percent');
    }
  }

  // Signature of what the firmware's needsRedraw() looks at
  function visibleSignature() {
    if (state.screen === 'list') {
      return JSON.stringify(['list', state.selected, state.dark, books.length, saved.bookmarks.length, books.map(b => b.name).join(',')]);
    }
    if (state.screen === 'bookmarks') {
      return JSON.stringify(['bm', state.selectedBookmark, state.dark, saved.bookmarks.map(b => b.file + '|' + b.page).join(',')]);
    }
    if (state.screen === 'settings') {
      return JSON.stringify(['set', state.settingsSel, state.dark]);
    }
    return JSON.stringify(['read', state.currentBook, state.currentPage, state.dark, state.battery,
      hasBookmark(state.currentBook, state.currentPage)]);
  }

  // ---------- Side panel ----------
  const SCREEN_NAMES = { list: 'Library', reading: 'Reading', settings: 'Settings', bookmarks: 'Bookmarks' };

  function keyHelpRows() {
    if (state.screen === 'list') {
      return [
        ['UP', state.selected === 0 ? 'Open bookmarks' : 'Select previous book'],
        ['DOWN', 'Select next book (wraps)'],
        ['LEFT', 'Open settings'],
        ['RIGHT', 'Open the selected book']
      ];
    }
    if (state.screen === 'reading') {
      return [
        ['UP', 'Previous page (if not on page 1)'],
        ['DOWN / RIGHT', 'Next page (if not on the last page)'],
        ['LEFT', 'Save progress and return to library'],
        ['HOLD RIGHT', '<em>≥ 800 ms</em> save bookmark on this page']
      ];
    }
    if (state.screen === 'settings') {
      return [
        ['UP / DOWN', 'Move between Dark and Apply'],
        ['RIGHT', state.settingsSel === 0 ? 'Toggle dark mode and save' : 'Apply — return to library'],
        ['LEFT', 'Back to library']
      ];
    }
    return [
      ['UP / DOWN', 'Move between bookmarks (wraps)'],
      ['RIGHT', 'Open the book at the bookmarked page'],
      ['HOLD DOWN', '<em>≥ 800 ms</em> delete the selected bookmark'],
      ['LEFT', 'Back to library']
    ];
  }

  function updateUI() {
    $('statScreen').textContent = SCREEN_NAMES[state.screen];
    $('statBooks').textContent = String(books.length);
    $('statRedraws').textContent = String(redraws);
    $('statSkipped').textContent = String(skipped);
    $('statBookmarks').textContent = String(saved.bookmarks.length);

    keyHelp.textContent = '';
    for (const [keys, desc] of keyHelpRows()) {
      const row = el('div', 'key-row');
      row.appendChild(el('dt', '', keys));
      const dd = el('dd');
      if (desc.includes('<em>')) {
        const m = desc.match(/^(.*?)<em>(.*?)<\/em>(.*)$/);
        if (m) {
          dd.appendChild(document.createTextNode(m[1]));
          dd.appendChild(el('em', '', m[2]));
          dd.appendChild(document.createTextNode(m[3]));
        } else dd.textContent = desc;
      } else dd.textContent = desc;
      row.appendChild(dd);
      keyHelp.appendChild(row);
    }

    batteryInput.value = String(percentToRaw(state.battery));
    updateBatteryUI();
    $('statRedraws').textContent = String(redraws);
    $('statSkipped').textContent = String(skipped);
    renderBudget();

    let live = SCREEN_NAMES[state.screen] + ' screen.';
    if (state.screen === 'list' && books.length) live += ' Selected ' + displayName(books[state.selected].name, 30) + '.';
    if (state.screen === 'reading') live += ' ' + displayName(state.currentBook, 16) + ', page ' + state.currentPage + ' of ' + totalPages(state.currentBook) + '.';
    if (state.screen === 'bookmarks') live += ' ' + saved.bookmarks.length + ' saved.';
    if (state.screen === 'settings') live += ' Dark mode ' + (state.dark ? 'on' : 'off') + '.';
    epLive.textContent = live;
  }

  // ---------- Refresh (dirty tracking + flash) ----------
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  function clearPending() {
    for (const t of pendingTimers) clearTimeout(t);
    pendingTimers = [];
    epFlash.classList.remove('on', 'invert');
  }

  function refresh(force) {
    const sig = visibleSignature();
    if (!force && sig === lastSig) {
      skipped++;
      updateUI();
      return;
    }
    lastSig = sig;
    clearPending();
    updateUI();

    const useFlash = flashToggle.checked && !(reduceMotion && reduceMotion.matches);
    if (!useFlash) {
      paint();
      redraws++;
      $('statRedraws').textContent = String(redraws);
      return;
    }
    epFlash.classList.add('on');
    pendingTimers.push(setTimeout(() => {
      paint();
      redraws++;
      $('statRedraws').textContent = String(redraws);
      epFlash.classList.add('invert');
      pendingTimers.push(setTimeout(() => {
        epFlash.classList.remove('on', 'invert');
      }, 55));
    }, 60));
  }

  // ---------- Button state machine ----------
  const btnState = {
    up: { down: false, start: 0, timer: null, el: null },
    down: { down: false, start: 0, timer: null, el: null },
    left: { down: false, start: 0, timer: null, el: null },
    right: { down: false, start: 0, timer: null, el: null }
  };
  let engaged = false;

  function setStatus(text) {
    pressStatus.textContent = text;
  }

  function openBook(name) {
    state.currentBook = name;
    const total = totalPages(name);
    let page = saved.progress[name] || 1;
    if (page > total) page = total;
    if (page < 1) page = 1;
    state.currentPage = page;
    state.screen = 'reading';
  }

  function handlePress(name, isLong) {
    const tag = (isLong ? 'HOLD ' : '') + name.toUpperCase();
    let acted = false;

    if (state.screen === 'list') {
      if (!isLong) {
        if (name === 'up') {
          if (state.selected === 0) {
            state.screen = 'bookmarks';
            if (state.selectedBookmark >= saved.bookmarks.length) {
              state.selectedBookmark = Math.max(0, saved.bookmarks.length - 1);
            }
            bookmarksScroll = 0;
          } else if (books.length > 0) {
            state.selected--;
          }
          acted = true;
        } else if (name === 'down') {
          if (books.length > 0) {
            state.selected = (state.selected + 1) % books.length;
            acted = true;
          }
        } else if (name === 'right') {
          if (books.length > 0) {
            openBook(books[state.selected].name);
            acted = true;
          }
        } else if (name === 'left') {
          state.screen = 'settings';
          state.settingsSel = 0;
          acted = true;
        }
      }
    } else if (state.screen === 'reading') {
      if (isLong && name === 'right') {
        if (saveBookmark(state.currentBook, state.currentPage)) {
          persist();
          acted = true;
        }
      } else if (!isLong) {
        if (name === 'left') {
          saveProgress(state.currentBook, state.currentPage);
          persist();
          state.screen = 'list';
          acted = true;
        } else if (name === 'up') {
          if (state.currentPage > 1) { state.currentPage--; acted = true; }
        } else if ((name === 'down' || name === 'right') && state.currentPage < totalPages(state.currentBook)) {
          state.currentPage++;
          acted = true;
        }
      }
    } else if (state.screen === 'settings') {
      if (!isLong) {
        if (name === 'up') {
          state.settingsSel = (state.settingsSel - 1 + 2) % 2;
          acted = true;
        } else if (name === 'down') {
          state.settingsSel = (state.settingsSel + 1) % 2;
          acted = true;
        } else if (name === 'right') {
          if (state.settingsSel === 0) {
            state.dark = !state.dark;
            persist();
          } else {
            state.screen = 'list';
          }
          acted = true;
        } else if (name === 'left') {
          state.screen = 'list';
          acted = true;
        }
      }
    } else if (state.screen === 'bookmarks') {
      if (isLong && name === 'down') {
        if (saved.bookmarks.length > 0) {
          saved.bookmarks.splice(state.selectedBookmark, 1);
          if (state.selectedBookmark >= saved.bookmarks.length) {
            state.selectedBookmark = Math.max(0, saved.bookmarks.length - 1);
          }
          persist();
          acted = true;
        }
      } else if (!isLong) {
        if (name === 'up' && saved.bookmarks.length > 0) {
          state.selectedBookmark = (state.selectedBookmark - 1 + saved.bookmarks.length) % saved.bookmarks.length;
          acted = true;
        } else if (name === 'down' && saved.bookmarks.length > 0) {
          state.selectedBookmark = (state.selectedBookmark + 1) % saved.bookmarks.length;
          acted = true;
        } else if (name === 'right' && saved.bookmarks.length > 0) {
          const bm = saved.bookmarks[state.selectedBookmark];
          if (bookByName(bm.file)) {
            state.currentBook = bm.file;
            const total = totalPages(bm.file);
            state.currentPage = Math.max(1, Math.min(bm.page, total));
            state.screen = 'reading';
            acted = true;
          }
        } else if (name === 'left') {
          state.screen = 'list';
          acted = true;
        }
      }
    }

    if (acted) {
      setStatus('Press: ' + tag);
    } else {
      setStatus('Press: ' + tag + ' — no change, screen untouched');
    }
    refresh(false);
  }

  function startHold(key) {
    const bs = btnState[key];
    if (bs.down) return;
    bs.down = true;
    bs.start = performance.now();
    if (bs.el) {
      bs.el.classList.add('holding');
      bs.el.classList.remove('long-ready');
      clearTimeout(bs.timer);
      bs.timer = setTimeout(() => {
        if (bs.down && bs.el) bs.el.classList.add('long-ready');
      }, LONG_PRESS_MS);
    }
  }

  function endHold(key, cancelled) {
    const bs = btnState[key];
    if (!bs.down) return;
    bs.down = false;
    clearTimeout(bs.timer);
    const held = performance.now() - bs.start;
    if (bs.el) bs.el.classList.remove('holding', 'long-ready');
    if (cancelled) return;
    handlePress(key, held >= LONG_PRESS_MS);
  }

  const buttons = [...document.querySelectorAll('.dbtn')];
  for (const btn of buttons) {
    const key = btn.dataset.btn;
    btnState[key].el = btn;

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      engaged = true;
      btn.setPointerCapture && (() => { try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } })();
      startHold(key);
    });
    btn.addEventListener('pointerup', (e) => {
      if (btnState[key].down) endHold(key, false);
    });
    btn.addEventListener('pointercancel', () => endHold(key, true));
    btn.addEventListener('lostpointercapture', () => {
      if (btnState[key].down) endHold(key, false);
    });
    // Keyboard activation (Enter / Space) on a focused button = short press
    btn.addEventListener('click', (e) => {
      if (e.detail === 0) {
        engaged = true;
        handlePress(key, false);
      }
    });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Keyboard arrows act as the four device buttons once the demo is engaged
  const KEYMAP = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  document.addEventListener('keydown', (e) => {
    if (!engaged) return;
    const t = e.target;
    const tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    const key = KEYMAP[e.key];
    if (!key) return;
    e.preventDefault();
    if (e.repeat) return;
    startHold(key);
  });
  document.addEventListener('keyup', (e) => {
    const key = KEYMAP[e.key];
    if (!key) return;
    if (btnState[key].down) {
      e.preventDefault();
      endHold(key, false);
    }
  });
  window.addEventListener('blur', () => {
    for (const k of Object.keys(btnState)) endHold(k, true);
  });
  demoCard.addEventListener('pointerdown', () => { engaged = true; });
  demoCard.addEventListener('focusin', () => { engaged = true; });

  // ---------- Battery slider (raw ADC -> the firmware's real formula) ----
  // Port of epaper-reader-esp32.ino readBattery():
  //   raw 12-bit ADC -> batteryV = raw * 6.6 / 4095
  //   percent = map((int)(batteryV * 100), 270, 420, 0, 100)
  function adcToPercent(raw) {
    const volts = raw * 6.6 / 4095;
    const centivolts = Math.round(volts * 100);
    let pct = Math.round((centivolts - 270) * 100 / (420 - 270));
    return Math.max(0, Math.min(100, pct));
  }
  function percentToRaw(pct) {
    const centivolts = Math.round(270 + (Math.max(0, Math.min(100, pct)) / 100) * (420 - 270));
    const volts = centivolts / 100;
    return Math.max(0, Math.min(4095, Math.round(volts / 6.6 * 4095)));
  }
  function updateBatteryUI() {
    const raw = parseInt(batteryInput.value, 10) || 0;
    const volts = raw * 6.6 / 4095;
    $('batteryVolts').textContent = volts.toFixed(2) + '\u00a0V';
    $('batteryPct').textContent = state.battery + '%';
    batteryOut.textContent = state.battery + '%';
  }

  batteryInput.addEventListener('input', () => {
    const raw = Math.max(0, Math.min(4095, parseInt(batteryInput.value, 10) || 0));
    state.battery = adcToPercent(raw);
    updateBatteryUI();
    persist();
    refresh(false);
  });

  // ---------- Upload ----------
  function sanitizeFilename(raw) {
    let name = String(raw || '').split(/[\\/]/).pop();
    name = name.replace(/[^A-Za-z0-9._ ()-]/g, '_').trim();
    if (!name) name = 'book.txt';
    if (!name.toLowerCase().endsWith('.txt')) name += '.txt';
    if (name.length > 80) name = name.slice(0, 76) + '.txt';
    return name;
  }

  function addBook(filename, text) {
    const name = sanitizeFilename(filename);
    const clean = text.replace(/\r\n?/g, '\n');
    const existingUpload = saved.uploads.findIndex(u => u.name === name);
    if (existingUpload >= 0) saved.uploads[existingUpload].text = clean;
    else saved.uploads.push({ name, text: clean });
    buildBooks();
    persist();
    state.screen = 'list';
    state.selected = Math.max(0, books.findIndex(b => b.name === name));
    listScroll = 0;
    const pages = totalPages(name);
    setStatus('Uploaded ' + name + ' (' + clean.length + ' chars, ' + pages + ' page' + (pages === 1 ? '' : 's') + ')');
    refresh(false);
  }

  txtUpload.addEventListener('change', async () => {
    const file = txtUpload.files && txtUpload.files[0];
    txtUpload.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.txt')) {
      setStatus('Only .txt files can be added');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setStatus('File too large — limit is 200 KB');
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) {
        setStatus('That file is empty — nothing to add');
        return;
      }
      addBook(file.name, text);
    } catch (e) {
      setStatus('Could not read that file');
    }
  });

  // ---------- Reset ----------
  $('resetDemo').addEventListener('click', () => {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    saved = defaults();
    buildBooks();
    state.screen = 'list';
    state.selected = 0;
    state.selectedBookmark = 0;
    state.settingsSel = 0;
    state.currentBook = null;
    state.currentPage = 1;
    state.dark = false;
    state.battery = 82;
    listScroll = 0;
    bookmarksScroll = 0;
    setStatus('Demo reset — library restored');
    refresh(false);
  });

  flashToggle.addEventListener('change', () => {
    setStatus(flashToggle.checked ? 'Full-refresh flash on' : 'Full-refresh flash off');
  });

  // ---------- Init ----------
  paint();
  fitStage();
  lastSig = visibleSignature();
  updateUI();

  /* ============== v2: refresh-budget meter ============================= */
  function renderBudget() {
    const total = redraws + skipped;
    const bar = $('budgetBar');
    if (!bar) return;
    const rSeg = bar.querySelector('.seg-redraw') || (() => {
      const s = document.createElement('span');
      s.className = 'seg-redraw';
      bar.append(s);
      return s;
    })();
    const sSeg = bar.querySelector('.seg-skip') || (() => {
      const s = document.createElement('span');
      s.className = 'seg-skip';
      bar.append(s);
      return s;
    })();
    const rPct = total ? (redraws / total * 100) : 0;
    const sPct = total ? (skipped / total * 100) : 0;
    rSeg.style.width = rPct + '%';
    sSeg.style.width = sPct + '%';
    $('budgetRedraw').textContent = String(redraws);
    $('budgetSkip').textContent = String(skipped);
    $('budgetNaive').textContent = String(total);
  }

  /* ============== v2: companion web UI (mock of data/*.html) ========== */
  const webLog = $('webLog');
  function webNote(msg) {
    const li = document.createElement('li');
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = '· ';
    li.append(t, document.createTextNode(msg));
    webLog.prepend(li);
    while (webLog.children.length > 8) webLog.lastElementChild.remove();
  }

  const wtabs = Array.from(document.querySelectorAll('.webui-tabs [role="tab"]'));
  const wpanels = wtabs.map((t) => $(t.getAttribute('aria-controls')));
  function wSelect(btn) {
    wtabs.forEach((t, i) => {
      const on = t === btn;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      wpanels[i].hidden = !on;
    });
  }
  wtabs.forEach((t, i) => {
    t.addEventListener('click', () => wSelect(t));
    t.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight') next = wtabs[(i + 1) % wtabs.length];
      else if (e.key === 'ArrowLeft') next = wtabs[(i - 1 + wtabs.length) % wtabs.length];
      if (next) { e.preventDefault(); wSelect(next); }
    });
  });

  function webRenderHome() {
    const uploads = saved.uploads.length;
    $('webHomeStats').textContent = books.length + ' book' + (books.length === 1 ? '' : 's') +
      ' on the device (' + uploads + ' uploaded via this interface, ' + (books.length - uploads) + ' built in).';
  }

  function webRenderLibrary() {
    const list = $('webList');
    list.textContent = '';
    books.forEach((b) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'book-name';
      name.textContent = b.name;
      const meta = document.createElement('span');
      meta.className = 'book-meta';
      meta.textContent = totalPages(b.name) + 'p';
      li.append(name, meta);
      const isUpload = saved.uploads.some((u) => u.name === b.name);
      if (isUpload) {
        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.textContent = 'Rename';
        renameBtn.addEventListener('click', () => webRename(b.name));
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-del';
        delBtn.textContent = 'Delete';
        delBtn.setAttribute('aria-label', 'Delete ' + b.name);
        delBtn.addEventListener('click', () => webDelete(b.name));
        li.append(renameBtn, delBtn);
      } else {
        const built = document.createElement('span');
        built.className = 'book-meta';
        built.textContent = 'built-in';
        li.append(built);
      }
      list.append(li);
    });
  }

  function webRenderBookmarks() {
    const list = $('webBookmarks');
    list.textContent = '';
    saved.bookmarks.forEach((bm) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'book-name';
      name.textContent = bm.file;
      const meta = document.createElement('span');
      meta.className = 'book-meta';
      meta.textContent = 'page ' + bm.page;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-del';
      del.textContent = 'Remove';
      del.setAttribute('aria-label', 'Remove bookmark for ' + bm.file);
      del.addEventListener('click', () => {
        saved.bookmarks = saved.bookmarks.filter((x) => !(x.file === bm.file && x.page === bm.page));
        persist();
        webNote('bookmark removed: ' + bm.file + ' p.' + bm.page);
        webRenderBookmarks();
        refresh(false);
      });
      li.append(name, meta, del);
      list.append(li);
    });
    $('webBookmarkNote').textContent = saved.bookmarks.length
      ? 'Bookmarks are page pins per book — the reading footer and the bookmarks screen use the same list.'
      : 'No bookmarks yet — open a book on the device, long-press a direction button, then look here.';
  }

  function webRenderAll() {
    webRenderHome();
    webRenderLibrary();
    webRenderBookmarks();
  }

  function webRename(oldName) {
    const li = Array.from($('webList').children).find((c) =>
      c.querySelector('.book-name') && c.querySelector('.book-name').textContent === oldName);
    if (!li) return;
    const nameSpan = li.querySelector('.book-name');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'text-input rename-input';
    input.value = oldName;
    input.maxLength = 80;
    input.setAttribute('aria-label', 'New name for ' + oldName);
    nameSpan.replaceWith(input);
    input.focus();
    input.setSelectionRange(oldName.length, oldName.length);
    const commit = () => {
      const newName = sanitizeFilename(input.value);
      if (newName && newName !== oldName) {
        const u = saved.uploads.find((x) => x.name === oldName);
        if (u) {
          u.name = newName;
          if (saved.progress[oldName] !== undefined) {
            saved.progress[newName] = saved.progress[oldName];
            delete saved.progress[oldName];
          }
          saved.bookmarks.forEach((b) => { if (b.file === oldName) b.file = newName; });
          if (state.currentBook === oldName) state.currentBook = newName;
          buildBooks();
          persist();
          webNote('renamed ' + oldName + ' → ' + newName + ' (demo keeps progress and bookmarks with the book)');
        }
      }
      webRenderAll();
      refresh(false);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { webRenderAll(); }
    });
    input.addEventListener('blur', commit);
  }

  function webDelete(name) {
    saved.uploads = saved.uploads.filter((u) => u.name !== name);
    delete saved.progress[name];
    saved.bookmarks = saved.bookmarks.filter((b) => b.file !== name);
    buildBooks();
    persist();
    webNote('deleted ' + name + ' from LittleFS');
    webRenderAll();
    refresh(false);
  }

  $('webUpload').addEventListener('change', async () => {
    const file = $('webUpload').files && $('webUpload').files[0];
    $('webUpload').value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.txt')) {
      webNote('only .txt files are accepted');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      webNote('file too large — limit is 200 KB');
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) { webNote('that file is empty — nothing to add'); return; }
      webNote('uploading ' + file.name + ' (' + text.length + ' chars) → LittleFS → library re-listed');
      addBook(file.name, text);
      webRenderAll();
    } catch (e) {
      webNote('could not read that file');
    }
  });

  webRenderAll();
  renderBudget();
})();
