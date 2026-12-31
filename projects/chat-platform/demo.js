(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const subtle = window.crypto && window.crypto.subtle;
  const randomBytes = (n) => {
    const a = new Uint8Array(n);
    window.crypto.getRandomValues(a);
    return a;
  };
  const toB64 = (bytes) => {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  };
  const fromB64 = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const flipFirstByte = (b64) => {
    const bytes = fromB64(b64);
    bytes[0] ^= 0x01;
    return toB64(bytes);
  };

  /* ================================================================ Tabs */
  const tabs = Array.from(document.querySelectorAll('.tab-btn'));
  function selectTab(btn, focus) {
    tabs.forEach((t) => {
      const on = t === btn;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      const panel = $(t.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    });
    if (focus) btn.focus();
  }
  tabs.forEach((btn, i) => {
    btn.addEventListener('click', () => selectTab(btn, false));
    btn.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      if (next) { e.preventDefault(); selectTab(next, true); }
    });
  });

  /* ===================================================== 1. Screen tour */
  const screens = [
    {
      file: '01_chat_list.png', short: 'Chat list', kicker: 'Chats',
      title: 'Chat list',
      desc: 'The live chat list: unread count badges, a mention badge on a muted room, last-message previews, a compose button and the bottom Chats / Friends / Requests tabs.',
      alt: 'Chat list screen: Design Team, Maya Chen, Weekend Trip (muted, 2 mentions), Book Club, Alex Rivera and Sam Okafor, with unread badges and Chats/Friends/Requests tabs'
    },
    {
      file: '02_chat_room.png', short: 'Design Team room', kicker: 'Chat room · public group',
      title: 'Design Team room',
      desc: 'A public group room with a live presence count, replies, an @mention badge, read receipts, an edited message, a typing indicator and the message composer.',
      alt: 'Design Team room: message bubbles from alice, bob and priya with a mention badge, replies, read receipts, typing indicator and composer'
    },
    {
      file: '03_direct_chat_dark.png', short: 'Direct chat (dark)', kicker: 'Direct message · dark mode',
      title: 'Direct chat in dark mode',
      desc: 'A one-to-one conversation with Maya Chen in dark mode; the messages discuss opening an invite link on a phone and deep links being wired up.',
      alt: 'Direct message with Maya Chen in dark mode, discussing an invite link opened on a phone and deep links'
    },
    {
      file: '04_friends.png', short: 'Friends', kicker: 'Friends',
      title: 'Friends',
      desc: 'The friend list with usernames, an add-friend action, and per-row buttons to open a DM or open the overflow menu.',
      alt: 'Friends screen listing Maya Chen, Alice Park, Bob Torres, Priya Nair, Sam Okafor and Diego Morales with chat actions'
    },
    {
      file: '05_requests.png', short: 'Requests', kicker: 'Friend requests',
      title: 'Friend requests',
      desc: 'Incoming friend requests with Accept / Decline buttons and outgoing pending requests with Cancel.',
      alt: 'Requests screen with incoming friend requests from Carol and Diego offering Accept/Decline, and outgoing requests to Nadia and Omar offering Cancel'
    },
    {
      file: '06_room_settings.png', short: 'Room settings', kicker: 'Room settings · owner view',
      title: 'Room settings',
      desc: 'Admin controls for Design Team: room photo, rename, description, change access, the only-admins-can-send toggle, invite people and an invite-link generator. The member list starts at the bottom.',
      alt: 'Room settings for Design Team: public badge, who can send, created by fady, your role owner, room photo/name/description, change access, only admins can send toggle, invite people and invite link'
    },
    {
      file: '07_room_members.png', short: 'Room members', kicker: 'Members & roles',
      title: 'Room members and roles',
      desc: 'The member list with presence dots and roles — owner, admin, member and guest — overflow menus for each member and a Leave room action.',
      alt: 'Design Team member list with roles: fady owner, alice admin, bob and priya member, sam guest, presence dots, overflow menus and Leave room'
    },
    {
      file: '08_code_words.png', short: 'Code words', kicker: 'Encrypted dictionary',
      title: 'Code words',
      desc: 'The per-chat code-word dictionary: code/meaning pairs, edit and delete actions, the list of members who can open it (wrapped per member) and the + stacking tip.',
      alt: 'Code words screen for Design Team: entries m Mark, h home, l lunch, t tomorrow, s Saturday, edit/delete icons, wrapped member list fady alice bob, stacking tip and Add code word button'
    }
  ];
  let tourIndex = 0;
  const tourImg = $('tourImg');
  const tourList = $('tourList');

  tourList.innerHTML = screens.map((s, i) =>
    '<button type="button" class="tour-item" data-index="' + i + '" aria-current="' + (i === 0 ? 'true' : 'false') + '">' +
      '<img src="figures/' + s.file + '" alt="" width="26" height="56" loading="lazy">' +
      '<span class="num">' + String(i + 1).padStart(2, '0') + '</span>' +
      '<span class="name">' + esc(s.short) + '</span>' +
    '</button>'
  ).join('');
  const tourButtons = Array.from(tourList.querySelectorAll('.tour-item'));

  function setTour(i) {
    tourIndex = Math.max(0, Math.min(screens.length - 1, i));
    const s = screens[tourIndex];
    tourImg.src = 'figures/' + s.file;
    tourImg.alt = s.alt;
    $('tourCount').textContent = (tourIndex + 1) + ' / ' + screens.length;
    $('tourTitle').textContent = s.title;
    $('tourKicker').textContent = s.kicker;
    $('tourDesc').textContent = s.desc;
    $('tourPrev').disabled = tourIndex === 0;
    $('tourNext').disabled = tourIndex === screens.length - 1;
    tourButtons.forEach((b, idx) => {
      if (idx === tourIndex) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
  }
  tourButtons.forEach((b) => b.addEventListener('click', () => setTour(parseInt(b.dataset.index, 10))));
  $('tourPrev').addEventListener('click', () => setTour(tourIndex - 1));
  $('tourNext').addEventListener('click', () => setTour(tourIndex + 1));
  $('panel-tour').addEventListener('keydown', (e) => {
    if ($('panel-tour').hidden) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); setTour(tourIndex - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setTour(tourIndex + 1); }
  });
  setTour(0);

  /* ============================================ 2. Encrypted dictionary */
  const DEFAULT_ENTRIES = [
    { code: 'm', meaning: 'Mark' },
    { code: 'h', meaning: 'home' },
    { code: 'l', meaning: 'lunch' },
    { code: 't', meaning: 'tomorrow' },
    { code: 's', meaning: 'Saturday' }
  ];
  const dict = {
    entries: DEFAULT_ENTRIES.map((e) => ({ ...e })),
    sealed: null,
    version: 0,
    tampered: false,
    sealSeq: 0,
    unlockSeq: 0,
    sealedMs: 0
  };

  function dictStatus(kind, msg) {
    const el = $('dictStatus');
    el.className = 'disclaimer small' + (kind ? ' ' + kind : ' muted');
    el.textContent = msg;
  }
  function unlockStatus(kind, msg) {
    const el = $('dictUnlockStatus');
    el.className = 'disclaimer small' + (kind ? ' ' + kind : ' muted');
    el.textContent = msg;
  }

  function effectiveCiphertext() {
    if (!dict.sealed) return null;
    return dict.tampered ? flipFirstByte(dict.sealed.ciphertext) : dict.sealed.ciphertext;
  }

  function renderSealed() {
    const pre = $('dictBlob');
    if (!dict.sealed) {
      pre.textContent = 'Not sealed yet — seal the dictionary on the left and the payload appears here.';
      $('dictVersion').textContent = 'not sealed';
      $('dictBlobSize').textContent = '— B';
      $('dictSealMs').textContent = '— ms';
      return;
    }
    const ct = effectiveCiphertext();
    const payload = {
      format: dict.sealed.format,
      version: dict.sealed.version,
      ciphertext: ct,
      iv: dict.sealed.iv,
      authTag: dict.sealed.authTag,
      kdf: dict.sealed.kdf
    };
    pre.textContent = JSON.stringify(payload, null, 2);
    $('dictVersion').textContent = 'version ' + dict.version + (dict.tampered ? ' · tampered' : '');
    $('dictBlobSize').textContent = ct.length.toLocaleString('en-US') + ' b64 chars';
    $('dictSealMs').textContent = dict.sealedMs.toFixed(1) + ' ms';
    $('dictTamper').disabled = false;
    $('dictTamper').textContent = dict.tampered ? 'Undo tamper' : 'Tamper: flip a byte';
    $('dictUnlock').disabled = false;
  }

  function renderUnlocked(list) {
    $('dictUnlocked').innerHTML = list.map((e) => {
      const code = typeof e.code === 'string' ? e.code : '';
      const meaning = typeof e.meaning === 'string' ? e.meaning : '';
      return '<div class="unlocked-row"><span class="code">' + esc(code) + '</span><span class="arrow">→</span><span>' + esc(meaning) + '</span></div>';
    }).join('');
  }

  function renderDictRows(focusIndex) {
    const host = $('dictRows');
    host.innerHTML = dict.entries.map((e, i) =>
      '<div class="dict-row" data-index="' + i + '">' +
        '<input type="text" class="text-input dict-code" aria-label="Code word ' + (i + 1) + '" placeholder="code" maxlength="24" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(e.code) + '">' +
        '<input type="text" class="text-input dict-meaning" aria-label="Meaning for code word ' + (i + 1) + '" placeholder="meaning" maxlength="80" autocomplete="off" value="' + esc(e.meaning) + '">' +
        '<button type="button" class="row-del" data-del="' + i + '" aria-label="Delete code word ' + (i + 1) + '" title="Delete row">×</button>' +
      '</div>'
    ).join('');
    if (typeof focusIndex === 'number') {
      const el = host.querySelector('.dict-row[data-index="' + focusIndex + '"] .dict-code');
      if (el) el.focus();
    }
    renderReveal();
    updateMsgOutput();
  }

  function onDictEdited() {
    if (dict.sealed) {
      dictStatus('muted', 'Dictionary edited since the last seal — sealing again creates version ' + (dict.version + 1) + '.');
    } else {
      dictStatus('muted', 'Edit the rows or keep the defaults, then seal the dictionary.');
    }
    renderReveal();
    updateMsgOutput();
  }

  $('dictRows').addEventListener('input', (e) => {
    const row = e.target.closest('.dict-row');
    if (!row) return;
    const i = parseInt(row.dataset.index, 10);
    if (!dict.entries[i]) return;
    if (e.target.classList.contains('dict-code')) dict.entries[i].code = e.target.value;
    else if (e.target.classList.contains('dict-meaning')) dict.entries[i].meaning = e.target.value;
    else return;
    onDictEdited();
  });
  $('dictRows').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-del]');
    if (!btn) return;
    const i = parseInt(btn.dataset.del, 10);
    if (!dict.entries[i]) return;
    dict.entries.splice(i, 1);
    renderDictRows();
    onDictEdited();
  });
  $('dictAdd').addEventListener('click', () => {
    dict.entries.push({ code: '', meaning: '' });
    renderDictRows(dict.entries.length - 1);
    onDictEdited();
  });
  $('dictReset').addEventListener('click', () => {
    dict.entries = DEFAULT_ENTRIES.map((e) => ({ ...e }));
    renderDictRows();
    onDictEdited();
  });

  async function sealDictionary() {
    const pass = $('dictPass').value;
    if (!subtle) {
      dictStatus('err', 'WebCrypto is not available in this browser context.');
      return;
    }
    if (!pass) {
      dictStatus('err', 'Enter a passphrase to seal the dictionary.');
      return;
    }
    const rows = dict.entries.map((e) => ({ code: e.code.trim(), meaning: e.meaning.trim() }));
    if (!rows.length) {
      dictStatus('err', 'Add at least one code word before sealing.');
      return;
    }
    if (rows.some((r) => !r.code || !r.meaning)) {
      dictStatus('err', 'Every code word needs both a code and a meaning.');
      return;
    }
    const seq = ++dict.sealSeq;
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const iterations = 600000;
    const plaintext = enc.encode(JSON.stringify(rows));
    dictStatus('muted', 'Deriving the key with PBKDF2-HMAC-SHA256 (600,000 iterations)…');
    $('dictSeal').disabled = true;
    const t0 = performance.now();
    try {
      const base = await subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
      const bits = await subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, 256);
      if (seq !== dict.sealSeq) return;
      const key = await subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
      const buf = await subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, plaintext);
      const all = new Uint8Array(buf);
      const ms = performance.now() - t0;
      if (seq !== dict.sealSeq) return;
      dict.version += 1;
      dict.sealed = {
        format: 'locked-v1',
        version: dict.version,
        ciphertext: toB64(all.slice(0, all.length - 16)),
        iv: toB64(iv),
        authTag: toB64(all.slice(all.length - 16)),
        kdf: { alg: 'pbkdf2-sha256', salt: toB64(salt), iterations }
      };
      dict.tampered = false;
      dict.sealedMs = ms;
      $('dictSeal').disabled = false;
      renderSealed();
      $('dictUnlocked').innerHTML = '';
      dictStatus('ok', 'Sealed ' + rows.length + ' ' + (rows.length === 1 ? 'entry' : 'entries') + ' as version ' + dict.version + ' — PBKDF2 + AES-GCM took ' + ms.toFixed(1) + ' ms in this browser.');
      unlockStatus('muted', 'Sealed. Unlock with the same passphrase, or change it to see AES-GCM reject the wrong key.');
    } catch (err) {
      if (seq !== dict.sealSeq) return;
      $('dictSeal').disabled = false;
      dictStatus('err', 'Sealing failed: ' + (err && err.message ? err.message : String(err)));
    }
  }

  async function unlockDictionary() {
    if (!dict.sealed) return;
    if (!subtle) {
      unlockStatus('err', 'WebCrypto is not available in this browser context.');
      return;
    }
    const pass = $('dictUnlockPass').value;
    if (!pass) {
      unlockStatus('err', 'Enter the unlock passphrase.');
      return;
    }
    const seq = ++dict.unlockSeq;
    const sealed = dict.sealed;
    const tampered = dict.tampered;
    const ctB64 = tampered ? flipFirstByte(sealed.ciphertext) : sealed.ciphertext;
    const salt = fromB64(sealed.kdf.salt);
    const iv = fromB64(sealed.iv);
    const tag = fromB64(sealed.authTag);
    const iterations = sealed.kdf.iterations;
    unlockStatus('muted', 'Deriving the key with PBKDF2-HMAC-SHA256 (' + iterations.toLocaleString('en-US') + ' iterations)…');
    $('dictUnlock').disabled = true;
    const t0 = performance.now();
    let bits;
    try {
      const base = await subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
      bits = await subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, 256);
    } catch (err) {
      if (seq !== dict.unlockSeq) return;
      $('dictUnlock').disabled = false;
      unlockStatus('err', 'Key derivation failed: ' + (err && err.message ? err.message : String(err)));
      return;
    }
    if (seq !== dict.unlockSeq) return;
    let clear;
    try {
      const key = await subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['decrypt']);
      const ct = fromB64(ctB64);
      const combined = new Uint8Array(ct.length + tag.length);
      combined.set(ct, 0);
      combined.set(tag, ct.length);
      clear = await subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, combined);
    } catch (err) {
      if (seq !== dict.unlockSeq) return;
      $('dictUnlock').disabled = false;
      $('dictUnlocked').innerHTML = '';
      unlockStatus('err', tampered
        ? 'AEAD tag mismatch: AES-GCM authentication failed because the ciphertext was altered.'
        : 'AEAD tag mismatch: wrong passphrase, or the blob was altered — GCM cannot tell the two apart.');
      return;
    }
    const ms = performance.now() - t0;
    if (seq !== dict.unlockSeq || dict.sealed !== sealed) return;
    let list;
    try {
      list = JSON.parse(dec.decode(clear));
      if (!Array.isArray(list)) throw new Error('payload is not an entry list');
    } catch (err) {
      $('dictUnlock').disabled = false;
      unlockStatus('err', 'The blob decrypted but did not contain a valid entry list.');
      return;
    }
    $('dictUnlock').disabled = false;
    renderUnlocked(list);
    unlockStatus('ok', 'Unlocked ' + list.length + ' ' + (list.length === 1 ? 'entry' : 'entries') + ' in ' + ms.toFixed(1) + ' ms (PBKDF2 + AES-GCM).');
  }

  $('dictSeal').addEventListener('click', sealDictionary);
  $('dictUnlock').addEventListener('click', unlockDictionary);
  $('dictTamper').addEventListener('click', () => {
    if (!dict.sealed) return;
    dict.tampered = !dict.tampered;
    renderSealed();
    $('dictUnlocked').innerHTML = '';
    if (dict.tampered) {
      unlockStatus('muted', 'Tampered: one ciphertext byte was flipped. Unlocking now fails GCM authentication even with the right passphrase.');
    } else {
      unlockStatus('muted', 'Tamper undone — the original blob is back.');
    }
  });

  /* ============================================ 3. Code-word messages */
  const msgHidden = new Set();

  function validEntries() {
    return dict.entries
      .map((e) => ({ code: e.code.trim(), meaning: e.meaning.trim() }))
      .filter((e) => e.code && e.meaning);
  }

  /* Port of DictionaryCrypto._replaceWord / replaceOutgoing / expandIncoming. */
  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  function replaceWord(text, from, to) {
    const re = new RegExp('(^|[^\\p{L}\\p{N}])' + escapeRegExp(from) + '($|[^\\p{L}\\p{N}])', 'gu');
    return text.replace(re, (m, a, b) => a + to + b);
  }
  function replaceOutgoing(text, entries) {
    const valid = entries.filter((e) => e.code.trim() && e.meaning.trim());
    if (!valid.length) return text;
    let result = text;
    for (const e of valid) {
      const meaning = e.meaning.trim();
      if (meaning.includes(' ')) result = replaceWord(result, meaning, e.code.trim());
    }
    const byMeaning = new Map();
    for (const e of valid) {
      const meaning = e.meaning.trim();
      if (!meaning.includes(' ')) byMeaning.set(meaning, e.code.trim());
    }
    if (!byMeaning.size) return result;

    let out = '';
    let flushedTo = 0;
    let runCodes = [];
    let runStart = -1;
    let runEnd = -1;
    let lastWordEnd = 0;
    const flushRun = () => {
      if (!runCodes.length) return;
      out += result.slice(flushedTo, runStart) + runCodes.join('+');
      flushedTo = runEnd;
      runCodes = [];
      runStart = -1;
    };
    const wordRe = /[\p{L}\p{N}]+/gu;
    const whitespaceOnly = /^\s*$/;
    let m;
    while ((m = wordRe.exec(result)) !== null) {
      const gap = result.slice(lastWordEnd, m.index);
      const code = byMeaning.get(m[0]);
      if (code !== undefined && whitespaceOnly.test(gap)) {
        if (!runCodes.length) runStart = m.index;
        runCodes.push(code);
        runEnd = m.index + m[0].length;
      } else {
        flushRun();
        if (code !== undefined) {
          runStart = m.index;
          runCodes.push(code);
          runEnd = m.index + m[0].length;
        }
      }
      lastWordEnd = m.index + m[0].length;
    }
    flushRun();
    out += result.slice(flushedTo);
    return out;
  }
  function expandIncoming(text, entries, reveal) {
    const byCode = new Map();
    for (const e of entries) {
      const code = e.code.trim();
      const meaning = e.meaning.trim();
      if (!code || !meaning) continue;
      if (reveal && !reveal.has(code)) continue;
      byCode.set(code, meaning);
    }
    if (!byCode.size) return text;
    const codes = Array.from(byCode.keys()).sort((a, b) => b.length - a.length);
    const runRe = /(^|[^\p{L}\p{N}])([\p{L}\p{N}]+(?:\+[\p{L}\p{N}]+)+)($|[^\p{L}\p{N}])/gu;
    let result = text.replace(runRe, (m, lead, stack, trail) => {
      const expanded = stack.split('+').map((seg) => (byCode.has(seg) ? byCode.get(seg) : seg)).join(' ');
      return lead + expanded + trail;
    });
    for (const code of codes) result = replaceWord(result, code, byCode.get(code));
    return result;
  }

  function renderReveal() {
    const host = $('msgReveal');
    const seen = new Set();
    const chips = [];
    for (const e of validEntries()) {
      if (seen.has(e.code)) continue;
      seen.add(e.code);
      chips.push(
        '<label class="reveal-chip"><input type="checkbox" data-code="' + esc(e.code) + '"' + (msgHidden.has(e.code) ? '' : ' checked') + '>' +
        '<span>' + esc(e.code) + ' → ' + esc(e.meaning) + '</span></label>'
      );
    }
    host.innerHTML = chips.length ? chips.join('') : '<span class="reveal-empty">No valid codes yet — add code words in tab 2.</span>';
  }
  $('msgReveal').addEventListener('change', (e) => {
    const box = e.target.closest('input[data-code]');
    if (!box) return;
    if (box.checked) msgHidden.delete(box.dataset.code);
    else msgHidden.add(box.dataset.code);
    updateMsgOutput();
  });

  function updateMsgOutput() {
    const entries = validEntries();
    const text = $('msgInput').value;
    const outgoing = replaceOutgoing(text, entries);
    const reveal = new Set();
    for (const e of entries) if (!msgHidden.has(e.code)) reveal.add(e.code);
    const incoming = expandIncoming(outgoing, entries, reveal);
    $('msgOutgoing').textContent = outgoing === '' ? '(empty message)' : outgoing;
    $('msgIncoming').textContent = incoming === '' ? '(empty message)' : incoming;
  }
  $('msgInput').addEventListener('input', updateMsgOutput);
  $('msgAddPhrase').addEventListener('click', () => {
    const exists = dict.entries.some((e) => e.code.trim() === 'm2' && e.meaning.trim() === 'Mark and Sarah');
    if (!exists) {
      dict.entries.push({ code: 'm2', meaning: 'Mark and Sarah' });
      renderDictRows();
      onDictEdited();
    }
    $('msgInput').value = 'Mark and Sarah coming? Ask Mark and Sarah about Mark home tomorrow.';
    updateMsgOutput();
    $('msgInput').focus();
  });

  /* ================================ v2 · 4 · Message journey (animation) */
  const JR_STEPS = [
    'The message is composed — it will ride the wire and land in the store; the code-word mapping itself lives in the E2EE dictionary from tab 2.',
    'The JWT travels in the Sec-WebSocket-Protocol header — the documented choice: query strings leak into access logs, proxies and browser history.',
    'The frame rides the live-message channel together with edits, deletes, typing and presence.',
    'The server-side store keeps ciphertext only: content, iv, authTag, encryptionVersion — in the chat_messages database.',
    'Every connected member of the chat receives the frame on /ws/chat.',
    'The list channel pushes new-message and unread-update, so unread badges move even for closed chats.'
  ];
  let jrIndex = -1;
  let jrTimer = null;
  const jrFlow = $('jrFlow');
  const jrSteps = Array.from(jrFlow.querySelectorAll('.jr-step'));

  function jrRenderHandshake() {
    const wrong = $('jrWrongWay').checked;
    const tok = '<span class="tok"><JWT></span>';
    $('jrHandshake').innerHTML = wrong
      ? 'GET wss://host/ws/chat?token=' + tok
      : 'GET wss://host/ws/chat\nSec-WebSocket-Protocol: chat, ' + tok;
    const warn = $('jrWarn');
    warn.hidden = !wrong;
    warn.innerHTML = wrong
      ? 'This is the wrong way, shown for contrast: the token would sit in access logs, proxies and browser history. The platform deliberately sends it as a subprotocol entry instead.'
      : '';
  }

  function jrSetStep(i) {
    jrIndex = i;
    jrSteps.forEach((el, idx) => {
      el.classList.toggle('active', idx === i);
      el.classList.toggle('done', idx < i);
    });
    $('jrNote').textContent = JR_STEPS[i] || '';
  }

  function jrRun() {
    clearInterval(jrTimer);
    let i = 0;
    jrSetStep(0);
    $('jrSend').disabled = true;
    const stepMs = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ? 260 : 850;
    jrTimer = setInterval(() => {
      i += 1;
      if (i >= JR_STEPS.length) {
        clearInterval(jrTimer);
        jrTimer = null;
        jrSteps.forEach((el, idx) => { el.classList.remove('active'); el.classList.add('done'); });
        $('jrNote').textContent = 'Delivered end to end — the store never saw plaintext, and the token never sat in a URL.';
        $('jrSend').disabled = false;
        return;
      }
      jrSetStep(i);
    }, stepMs);
  }

  function jrRenderPreview() {
    $('jrPreview').textContent = '"' + ($('jrMsg').value || '(empty message)') + '"';
    const enc = (window.crypto && window.crypto.getRandomValues)
      ? toB64(randomBytes(24)) : '…';
    $('jrDoc').innerHTML =
      '{\n' +
      '  "content": "' + enc.slice(0, 24) + '…",  // encrypted at rest\n' +
      '  "iv": "' + enc.slice(0, 12) + '…",\n' +
      '  "authTag": "' + enc.slice(0, 16) + '…",\n' +
      '  "encryptionVersion": 1\n' +
      '}   → stored in chat_messages';
  }

  $('jrSend').addEventListener('click', jrRun);
  $('jrMsg').addEventListener('input', jrRenderPreview);
  $('jrWrongWay').addEventListener('change', jrRenderHandshake);
  jrSteps.forEach((el) => el.addEventListener('click', () => {
    if (jrTimer !== null) return;
    jrSetStep(Number(el.dataset.step));
  }));
  jrRenderHandshake();
  jrRenderPreview();
  jrSetStep(0);

  /* ============================== v2 · 5 · Live E2EE exchange (WebCrypto) */
  const exKeyCache = { pass: null, key: null, seq: 0 };
  let exLastBlob = null;
  let exDeliverTimer = null;

  function exBubble(host, cls, text, meta) {
    const div = document.createElement('div');
    div.className = 'ex-bubble ' + cls;
    div.textContent = text;
    if (meta) {
      const m = document.createElement('span');
      m.className = 'meta';
      m.textContent = meta;
      div.append(m);
    }
    host.append(div);
    while (host.children.length > 4) host.firstElementChild.remove();
  }

  async function exEnsureKey(pass, seq) {
    if (!subtle) throw new Error('WebCrypto unavailable');
    const base = await subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode('chat-demo-salt'), iterations: 600000, hash: 'SHA-256' }, base, 256);
    if (seq !== exKeyCache.seq) throw new Error('superseded');
    const key = await subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return key;
  }

  async function exSend() {
    const text = $('exMsg').value.trim();
    const pass = $('exPass').value;
    if (!text) return;
    if (!pass) { exBubble($('exLogA'), 'err', 'Enter the shared passphrase first (Maya\'s field).'); return; }
    const outgoing = replaceOutgoing(text, validEntries());
    exBubble($('exLogA'), 'sent', outgoing, 'code-word transform applied on send');
    const seq = ++exKeyCache.seq;
    let key;
    if (exKeyCache.pass === pass && exKeyCache.key) {
      key = exKeyCache.key;
    } else {
      exBubble($('exLogA'), 'sent', 'deriving key — PBKDF2 600,000 iterations…');
      try {
        key = await exEnsureKey(pass, seq);
        exKeyCache.pass = pass;
        exKeyCache.key = key;
      } catch (err) { return; }
    }
    const iv = randomBytes(12);
    const buf = await subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, enc.encode(outgoing));
    const all = new Uint8Array(buf);
    exLastBlob = { ciphertext: toB64(all.slice(0, all.length - 16)), iv: toB64(iv), authTag: toB64(all.slice(all.length - 16)) };
    exRenderWire();
    clearTimeout(exDeliverTimer);
    exDeliverTimer = setTimeout(exDeliver, 600);
  }

  function exRenderWire() {
    if (!exLastBlob) { $('exWire').textContent = 'no messages yet'; return; }
    $('exWire').textContent = JSON.stringify(exLastBlob, null, 2);
  }

  async function exDeliver() {
    if (!exLastBlob) return;
    const pass = $('exPass').value;
    if (!pass) { exBubble($('exLogB'), 'err', 'Enter the passphrase to decrypt.'); return; }
    const seq = exKeyCache.seq;
    let key;
    if (exKeyCache.pass === pass && exKeyCache.key) key = exKeyCache.key;
    else {
      try { key = await exEnsureKey(pass, seq); exKeyCache.pass = pass; exKeyCache.key = key; }
      catch (err) { return; }
    }
    const ct = fromB64(exLastBlob.ciphertext);
    const tag = fromB64(exLastBlob.authTag);
    const data = new Uint8Array(ct.length + tag.length);
    data.set(ct); data.set(tag, ct.length);
    try {
      const pt = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(exLastBlob.iv), tagLength: 128 }, key, data);
      const codeText = dec.decode(pt);
      const entries = validEntries();
      const reveal = new Set(entries.map((e) => e.code));
      const expanded = expandIncoming(codeText, entries, reveal);
      exBubble($('exLogB'), 'recv', codeText, 'AES-GCM verified · code words: ' + expanded);
    } catch (err) {
      exBubble($('exLogB'), 'err', 'AES-GCM authentication failed — the blob was tampered with or the passphrase is wrong.');
    }
  }

  $('exSend').addEventListener('click', exSend);
  $('exMsg').addEventListener('keydown', (e) => { if (e.key === 'Enter') exSend(); });
  $('exPass').addEventListener('change', () => { exKeyCache.pass = null; exKeyCache.key = null; });
  $('exTamper').addEventListener('click', () => {
    if (!exLastBlob) return;
    exLastBlob.ciphertext = flipFirstByte(exLastBlob.ciphertext);
    exRenderWire();
    clearTimeout(exDeliverTimer);
    exDeliverTimer = setTimeout(exDeliver, 400);
  });

  /* ================================ v2 · 6 · Roles & permissions matrix */
  const ROLE_CAPS = [
    { label: 'Send messages (when the send policy allows)', roles: ['owner', 'admin', 'member'], policyHint: true },
    { label: 'Leave the room, view room info', roles: ['owner', 'admin', 'member', 'guest'] },
    { label: 'Invite friends · create invite links', roles: ['owner', 'admin'] },
    { label: 'Kick members (owner can kick anyone except themselves)', roles: ['owner', 'admin'] },
    { label: 'Manage room settings — name, picture, description, access, send policy', roles: ['owner', 'admin'] },
    { label: 'Manage join requests (protected rooms)', roles: ['owner', 'admin'] },
    { label: 'Change member roles between admin and member', roles: ['owner'] },
    { label: 'Delete the room · transfer ownership on leave', roles: ['owner'] },
  ];
  let roleState = { role: 'owner', policy: 'everyone' };

  function renderRoles() {
    const list = $('rolesList');
    list.innerHTML = '';
    const policyBlocksSender = roleState.policy === 'admins' && roleState.role === 'member';
    ROLE_CAPS.forEach((cap) => {
      const has = cap.roles.includes(roleState.role);
      const li = document.createElement('li');
      if (has && cap.policyHint && policyBlocksSender) {
        li.className = 'policy';
        li.innerHTML = '<span class="cap">!</span><span><strong>' + esc(cap.label) + '</strong> — normally yes for this role, but the send policy is set to <code>admins</code>, so this member cannot send.</span>';
      } else {
        li.className = has ? 'yes' : 'no';
        const mark = document.createElement('span');
        mark.className = 'cap';
        mark.textContent = has ? '✓' : '✗';
        const span = document.createElement('span');
        span.textContent = cap.label;
        li.append(mark, span);
      }
      list.append(li);
    });
    if (roleState.role === 'guest') {
      const li = document.createElement('li');
      li.className = 'policy';
      li.innerHTML = '<span class="cap">!</span><span><code>guest</code> is read-only by design (currently unused in normal flows).</span>';
      list.append(li);
    }
    document.querySelectorAll('#rolePick .seg-btn').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.role === roleState.role)));
  }

  document.querySelectorAll('#rolePick .seg-btn').forEach((b) =>
    b.addEventListener('click', () => { roleState.role = b.dataset.role; renderRoles(); }));
  $('sendPolicy').addEventListener('change', () => { roleState.policy = $('sendPolicy').value; renderRoles(); });
  renderRoles();

  /* ============================================================ Init */
  renderDictRows();
  renderSealed();
  renderReveal();
  updateMsgOutput();
})();
