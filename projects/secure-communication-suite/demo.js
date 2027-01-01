(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const enc = new TextEncoder();
  const subtle = window.crypto && window.crypto.subtle;
  const randomBytes = (n) => {
    const a = new Uint8Array(n);
    window.crypto.getRandomValues(a);
    return a;
  };
  const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const fromHex = (hex) => {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  };
  const toB64 = (bytes) => {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  };
  const sha256Hex = async (bytes) => toHex(new Uint8Array(await subtle.digest('SHA-256', bytes)));
  const short = (hex, n = 16) => (hex.length > n ? hex.slice(0, n) + '…' : hex);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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

  /* ===================================================== 1. Key lifecycle */
  const life = {
    keyId: 'chat-session-key',
    owner: 'fady',
    records: [],
    selected: null,
    clockDay: 0,
    tampered: false,
    audit: []
  };
  const blobFile = (ver) => life.keyId + '.v' + ver + '.blob';
  const isExpired = (r) => r.expires_at != null && life.clockDay >= r.expires_at;
  const selectedRecord = () => life.records.find((r) => r.version === life.selected) || null;
  const effectiveOwner = () => (life.tampered ? 'mallory' : life.owner);

  async function newFingerprint() {
    return sha256Hex(randomBytes(32));
  }

  function lifeResult(kind, text, why) {
    const o = $('lifeOutcome');
    o.className = 'outcome' + (kind ? ' ' + kind : '');
    o.textContent = text;
    $('lifeWhy').textContent = why || '';
  }
  function pushAudit(entry) {
    life.audit.unshift(entry);
  }

  async function lifeSave() {
    if (life.records.length) {
      const anyActive = life.records.some((r) => r.status === 'ACTIVE');
      if (anyActive) {
        lifeResult('err', "DuplicateKeyError: key '" + life.keyId + "' already has an active version; use rotate_key()",
          'save_key() refuses to overwrite an active record.');
      } else {
        lifeResult('err', "DuplicateKeyError: key '" + life.keyId + "' already exists and is not active; use a new key id",
          'A revoked or retired key id can never come back to life — re-keying means choosing a new key id.');
      }
      return;
    }
    const fingerprint = await newFingerprint();
    const rec = {
      key_id: life.keyId, version: 1, owner: life.owner, key_type: 'AES-256',
      status: 'ACTIVE', created_at: life.clockDay, expires_at: 10,
      rotated_at: null, revoked_at: null, revoke_reason: null, previous_version: null,
      blob: blobFile(1), blob_salt: randomBytes(16), fingerprint
    };
    life.records.push(rec);
    life.selected = 1;
    pushAudit({ ts: life.clockDay, event: 'save', key_id: life.keyId, version: 1, owner: life.owner, key_type: 'AES-256' });
    lifeResult('ok', "save_key() → '" + life.keyId + "' v1 is ACTIVE.",
      'One blob is written atomically before the index is updated, and the audit log records the save. The fingerprint is SHA-256 of random 32-byte demo material generated in this browser.');
    renderLife();
  }

  async function lifeRotate() {
    const latest = life.records[life.records.length - 1];
    if (!latest || latest.status !== 'ACTIVE') {
      lifeResult('err', "KeyStoreError: key '" + life.keyId + "' has no active version to rotate",
        'rotate_key() retires the current active version and stores a new one; without an active version there is nothing to rotate.');
      return;
    }
    latest.status = 'ROTATED';
    latest.rotated_at = life.clockDay;
    const version = latest.version + 1;
    const fingerprint = await newFingerprint();
    const rec = {
      key_id: life.keyId, version, owner: latest.owner, key_type: latest.key_type,
      status: 'ACTIVE', created_at: life.clockDay, expires_at: latest.expires_at,
      rotated_at: null, revoked_at: null, revoke_reason: null, previous_version: latest.version,
      blob: blobFile(version), blob_salt: randomBytes(16), fingerprint
    };
    life.records.push(rec);
    life.selected = version;
    pushAudit({ ts: life.clockDay, event: 'rotate', key_id: life.keyId, version, previous_version: latest.version });
    lifeResult('ok', 'rotate_key() → v' + latest.version + ' is now ROTATED, v' + version + ' is ACTIVE.',
      'The old blob stays so historical messages remain decryptable with allow_rotated=True; the new version gets its own blob, salt and HKDF info string.');
    renderLife();
  }

  function lifeLoad(allowRotated) {
    const rec = selectedRecord();
    if (!rec) {
      lifeResult('err', 'KeyNotFoundError: no record selected — call save_key() first.', 'The store is empty.');
      return;
    }
    if (rec.status === 'REVOKED') {
      lifeResult('err', 'KeyRevokedError: key ' + "'" + life.keyId + "' v" + rec.version + ' was revoked: ' + rec.revoke_reason,
        'Revoked keys are refused unless allow_revoked=True — and the material was purged anyway.');
      return;
    }
    if (rec.status === 'ROTATED' && !allowRotated) {
      lifeResult('err', "key '" + life.keyId + "' v" + rec.version + ' has been rotated; pass allow_rotated=True to decrypt historical messages with it',
        'Rotated keys keep their material for historical messages, but loading one requires the explicit override.');
      return;
    }
    if (isExpired(rec)) {
      lifeResult('err', "KeyExpiredError: key '" + life.keyId + "' v" + rec.version + ' expired at Day ' + rec.expires_at,
        'Expired keys are refused on load and hidden from the active listing.');
      return;
    }
    if (!rec.blob) {
      lifeResult('err', "KeyNotFoundError: the material for '" + life.keyId + "' v" + rec.version + ' has been purged',
        'The index references no blob file for this version.');
      return;
    }
    if (life.tampered) {
      lifeResult('err', 'InvalidPassphraseError: wrong passphrase, or the stored key material has been tampered with',
        'owner is part of the EAX associated data, so changing it in the index makes tag verification fail. Restore the index, then load again.');
      return;
    }
    lifeResult('ok', 'load_key() returned 32 bytes for ' + "'" + life.keyId + "' v" + rec.version + (allowRotated ? ' (allow_rotated=True)' : '') + ' — material not displayed.',
      'Status checks pass, the fingerprint matches the blob, and the EAX tag verified against the bound metadata.');
  }

  function lifeRevoke() {
    const rec = selectedRecord();
    if (!rec) {
      lifeResult('err', 'KeyNotFoundError: no record selected — call save_key() first.', 'The store is empty.');
      return;
    }
    const reason = $('lifeReason').value.trim();
    if (!reason) {
      lifeResult('err', 'KeyStoreError: a revocation reason is required', 'revoke_key() rejects an empty reason.');
      return;
    }
    if (rec.status === 'REVOKED') {
      lifeResult('info', 'revoke_key() is idempotent — ' + "'" + life.keyId + "' v" + rec.version + ' was already REVOKED: ' + rec.revoke_reason,
        'The original reason and timestamp are kept, no new audit entry is written.');
      renderLife();
      return;
    }
    rec.status = 'REVOKED';
    rec.revoked_at = life.clockDay;
    rec.revoke_reason = reason;
    const hadBlob = !!rec.blob;
    rec.blob = null;
    rec.blob_salt = null;
    pushAudit({ ts: life.clockDay, event: 'revoke', key_id: life.keyId, version: rec.version, reason });
    lifeResult('ok', 'revoke_key() → v' + rec.version + ' is REVOKED; ' + (hadBlob ? 'material purged' : 'no material remained') + ', tombstone kept.',
      'Revocation unlinks the blob file and clears its index reference, leaving only metadata and the reason for the audit trail. v' + rec.version + ' can never become ACTIVE again.');
    renderLife();
  }

  function lifeDelete() {
    if (!life.records.length) {
      lifeResult('info', "delete_key() returned False — no versions of '" + life.keyId + "' to delete.", 'Nothing to remove.');
      return;
    }
    const versions = life.records.map((r) => 'v' + r.version).join(', ');
    life.records = [];
    life.selected = null;
    pushAudit({ ts: life.clockDay, event: 'delete', key_id: life.keyId, version: null });
    lifeResult('ok', "delete_key() removed all versions (" + versions + ") of '" + life.keyId + "'.",
      'Blob files are unlinked when present, the index entry is removed, and the delete event is appended to the audit log.');
    renderLife();
  }

  function setSelected(version) {
    if (life.records.some((r) => r.version === version)) {
      life.selected = version;
      renderLife();
    }
  }

  function renderLife() {
    const rec = selectedRecord();

    // version tabs
    const vt = $('lifeVersionTabs');
    vt.innerHTML = life.records.map((r) =>
      '<button type="button" class="seg-btn" data-version="' + r.version + '" aria-pressed="' + (r.version === life.selected ? 'true' : 'false') + '">v' + r.version + '</button>'
    ).join('');
    vt.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => setSelected(Number(b.dataset.version)));
    });

    // record fields
    const rr = $('lifeRecord');
    if (!rec) {
      rr.innerHTML = '<div class="rec-field"><span class="k">Record</span><span class="v">none — store is empty</span></div>';
    } else {
      const fields = [];
      fields.push(['key_id', rec.key_id, false]);
      fields.push(['version', String(rec.version), false]);
      fields.push(['status', rec.status, false]);
      fields.push(['owner', life.tampered ? life.owner + ' (index says mallory)' : rec.owner, life.tampered && !!rec.blob]);
      fields.push(['key_type', rec.key_type, false]);
      fields.push(['created_at', 'Day ' + rec.created_at, false]);
      fields.push(['expires_at', 'Day ' + rec.expires_at + (isExpired(rec) ? ' · expired' : ''), false]);
      if (rec.previous_version != null) fields.push(['previous_version', 'v' + rec.previous_version, false]);
      if (rec.rotated_at != null) fields.push(['rotated_at', 'Day ' + rec.rotated_at, false]);
      if (rec.revoked_at != null) fields.push(['revoked_at', 'Day ' + rec.revoked_at, false]);
      if (rec.revoke_reason) fields.push(['revoke_reason', rec.revoke_reason, false]);
      fields.push(['blob', rec.blob || 'purged (blob = null)', !rec.blob]);
      fields.push(['blob_salt', rec.blob_salt ? toB64(rec.blob_salt) : '—', !rec.blob_salt]);
      fields.push(['fingerprint', rec.fingerprint, false]);
      rr.innerHTML = fields.map(([k, v, cls]) =>
        '<div class="rec-field' + (cls ? ' ' + (k === 'blob' || k === 'blob_salt' ? 'purged' : 'tampered') : '') + '"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span></div>'
      ).join('');
    }

    // active listing
    const active = life.records.filter((r) => r.status === 'ACTIVE' && !isExpired(r));
    $('lifeActive').innerHTML = active.length
      ? active.map((r) => '<span class="active-pill">' + esc(r.key_id) + ' v' + r.version + '</span>').join('')
      : '<span class="muted small">(empty)</span>';

    // index table
    $('lifeIndexOwner').innerHTML = 'owner in index: <code>' + esc(effectiveOwner()) + '</code>' + (life.tampered ? ' <span class="st st-revoked">tampered</span>' : '');
    const tbody = $('lifeIndex');
    if (!life.records.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted">no entries</td></tr>';
    } else {
      tbody.innerHTML = life.records.map((r) =>
        '<tr><td>v' + r.version + '</td>' +
        '<td><span class="st st-' + r.status.toLowerCase() + '">' + r.status + '</span></td>' +
        '<td>' + (r.blob ? esc(r.blob) : '<span class="muted">— purged</span>') + '</td>' +
        '<td title="' + esc(r.fingerprint) + '">' + esc(short(r.fingerprint, 8)) + '</td></tr>'
      ).join('');
    }

    // blob files
    const blobs = [];
    life.records.forEach((r) => {
      if (r.blob) {
        blobs.push('<div class="blob-file"><span>' + esc(r.blob) + '</span><span class="bf-meta">SCSK1 · 90 B · salt ' + toHex(r.blob_salt).slice(0, 8) + '…</span></div>');
      } else {
        blobs.push('<div class="blob-file purged"><span>' + esc(blobFile(r.version)) + '</span><span class="bf-meta">deleted on revoke</span></div>');
      }
    });
    $('lifeBlobs').innerHTML = blobs.length ? blobs.join('') : '<span class="muted small">(none)</span>';

    // audit log
    $('lifeAudit').innerHTML = life.audit.length
      ? life.audit.map((a) => {
          let extra = '';
          if (a.previous_version != null) extra += ' previous_version=' + a.previous_version;
          if (a.reason) extra += ' reason=' + JSON.stringify(a.reason);
          if (a.key_type) extra += ' key_type=' + a.key_type + ' owner=' + a.owner;
          return '<div class="audit-line">Day ' + a.ts + ' · <b>' + esc(a.event) + '</b> · ' + esc(a.key_id) + ' v' + (a.version == null ? '—' : a.version) + esc(extra) + '</div>';
        }).join('')
      : '<span class="muted small">(empty)</span>';

    // buttons
    $('lifeLoadRotated').disabled = !(rec && rec.status === 'ROTATED');
    $('lifeDelete').disabled = !life.records.length;
    $('lifeLoad').disabled = !rec;
    $('lifeRevoke').disabled = !rec;
    const tb = $('lifeTamper');
    tb.textContent = life.tampered ? 'Restore index (owner → fady)' : 'Tamper index: owner → mallory';
  }

  $('lifeSave').addEventListener('click', lifeSave);
  $('lifeRotate').addEventListener('click', lifeRotate);
  $('lifeLoad').addEventListener('click', () => lifeLoad(false));
  $('lifeLoadRotated').addEventListener('click', () => lifeLoad(true));
  $('lifeRevoke').addEventListener('click', lifeRevoke);
  $('lifeDelete').addEventListener('click', lifeDelete);
  $('lifeClock').addEventListener('change', (e) => {
    life.clockDay = e.target.checked ? 11 : 0;
    if (e.target.checked) {
      lifeResult('info', 'Simulated clock advanced to Day 11 — chat-session-key expires at Day 10.',
        'Expired versions are hidden from the active listing and refused on load.');
    } else {
      lifeResult('info', 'Simulated clock back at Day 0.', 'The same records are now unexpired again.');
    }
    renderLife();
  });
  $('lifeTamper').addEventListener('click', () => {
    life.tampered = !life.tampered;
    if (life.tampered) {
      lifeResult('info', "Index tampered: owner changed to 'mallory' without touching the blob.",
        'key_id, owner, key_type, version and created_at are bound as EAX associated data, so load_key() now fails authentication until the index is restored.');
    } else {
      lifeResult('info', "Index restored: owner is 'fady' again.", 'Budget untouched; loads verify again.');
    }
    renderLife();
  });

  /* ================================================== 2. Key derivation */
  const kdf = {
    blobDefs: [
      { key_id: 'chat-session-key', version: 1 },
      { key_id: 'chat-session-key', version: 2 },
      { key_id: 'chat-history-key', version: 1 }
    ],
    storeSalt: randomBytes(16),
    blobSalts: null,
    seq: 0,
    timer: null
  };
  kdf.blobSalts = kdf.blobDefs.map(() => randomBytes(16));

  function kdfError(msg) {
    $('kdfStatus').className = 'disclaimer small err';
    $('kdfStatus').textContent = msg;
    $('kdfPbkdfMs').textContent = '—';
  }

  function renderKdfBlobs(rows) {
    $('kdfBlobs').innerHTML = rows.map((row, i) => {
      const def = kdf.blobDefs[i];
      const infoPrefix = 'scs-keyblob-v1|' + def.key_id + '|' + def.version + '|';
      return '<div class="blob-card">' +
        '<h4>' + esc(def.key_id) + ' <small>v' + def.version + '</small></h4>' +
        '<div class="blob-row"><span class="k">blob_salt (16 B, hex)</span><span class="v">' + esc(toHex(row.salt)) + '</span></div>' +
        '<div class="blob-row"><span class="k">info</span><span class="v info">"' + esc(infoPrefix) + '" ‖ blob_salt ‖ 0x01</span></div>' +
        '<div class="blob-row"><span class="k">derived blob key (hex)</span><span class="v">' + esc(row.hex) + '</span></div>' +
        '</div>';
    }).join('');
  }

  async function kdfDerive() {
    const seq = ++kdf.seq;
    const pass = $('kdfPass').value;
    const iters = parseInt($('kdfIters').value, 10);
    const saltHex = $('kdfSalt').value.trim().toLowerCase().replace(/\s+/g, '');
    if (!subtle) {
      kdfError('WebCrypto is not available in this browser context.');
      return;
    }
    if (!pass) {
      kdfError('Passphrase must be non-empty — key_storage.py rejects an empty passphrase.');
      return;
    }
    if (!/^[0-9a-f]{32}$/.test(saltHex)) {
      kdfError('Store salt must be exactly 32 hex characters (16 bytes).');
      return;
    }
    const salt = fromHex(saltHex);
    $('kdfStatus').className = 'disclaimer muted small';
    $('kdfStatus').textContent = 'Deriving with WebCrypto…';
    let master;
    const t0 = performance.now();
    try {
      const base = await subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
      const bits = await subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iters, hash: 'SHA-256' }, base, 256);
      master = new Uint8Array(bits);
    } catch (err) {
      if (seq === kdf.seq) kdfError('WebCrypto PBKDF2 failed: ' + err.message);
      return;
    }
    const pbkdfMs = performance.now() - t0;
    if (seq !== kdf.seq) return;

    let hmacKey;
    try {
      hmacKey = await subtle.importKey('raw', master, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    } catch (err) {
      if (seq === kdf.seq) kdfError('WebCrypto HMAC failed: ' + err.message);
      return;
    }
    const rows = [];
    const h0 = performance.now();
    for (let i = 0; i < kdf.blobDefs.length; i++) {
      const def = kdf.blobDefs[i];
      const bsalt = kdf.blobSalts[i];
      const prefix = enc.encode('scs-keyblob-v1|' + def.key_id + '|' + def.version + '|');
      const data = new Uint8Array(prefix.length + bsalt.length + 1);
      data.set(prefix, 0);
      data.set(bsalt, prefix.length);
      data[prefix.length + bsalt.length] = 1; // HKDF-Expand counter block 0x01
      const sig = await subtle.sign('HMAC', hmacKey, data);
      rows.push({ salt: bsalt, hex: toHex(new Uint8Array(sig)) });
    }
    const hkdfUs = (performance.now() - h0) * 1000;
    if (seq !== kdf.seq) return;

    $('kdfPbkdfMs').textContent = pbkdfMs.toFixed(1) + ' ms';
    $('kdfIterShown').textContent = iters.toLocaleString('en-US');
    $('kdfMaster').textContent = toHex(master);
    $('kdfHkdfUs').textContent = hkdfUs < 1000 ? hkdfUs.toFixed(1) + ' µs' : (hkdfUs / 1000).toFixed(2) + ' ms';
    renderKdfBlobs(rows);
    $('kdfStatus').className = 'disclaimer muted small';
    $('kdfStatus').textContent = 'Derived in this browser with WebCrypto: PBKDF2-HMAC-SHA256 ran once for the master key; HKDF-Expand-SHA256 ran once per blob. Changing the passphrase or store salt changes every key; changing one blob salt changes only that blob\u2019s key.';
  }

  function kdfSchedule() {
    clearTimeout(kdf.timer);
    kdf.timer = setTimeout(kdfDerive, 220);
  }

  function setKdfSaltInput() {
    $('kdfSalt').value = toHex(kdf.storeSalt);
  }
  $('kdfPass').addEventListener('input', kdfSchedule);
  $('kdfSalt').addEventListener('input', kdfSchedule);
  $('kdfIters').addEventListener('change', kdfDerive);
  $('kdfRegenSalt').addEventListener('click', () => {
    kdf.storeSalt = randomBytes(16);
    setKdfSaltInput();
    kdfDerive();
  });
  $('kdfRegenBlobs').addEventListener('click', () => {
    kdf.blobSalts = kdf.blobDefs.map(() => randomBytes(16));
    kdfDerive();
  });

  /* ================================================ 3. Handshake & TOFU */
  const hs = {
    scenario: 'first',
    keys: { A: null, B: null },       // real RSA-2048 OAEP keypairs
    keyBLoading: null,
    step: 0,
    steps: [],
    phase: 'idle',                    // idle | active | done | error
    nonce: null,
    sessionKey: null,
    wrapped: null,
    sendCounter: 0,
    recvCounter: 0,
    conn: 'closed',
    pin: null,                        // fingerprint string of pinned key
    pinState: 'none',                 // none | pinned | match | mismatch
    serverKey: null,                  // 'A' | 'B' that the server presents
    busy: false
  };

  const RSA_ALGO = { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };

  async function exportPublicPem(keyPair) {
    const spki = new Uint8Array(await subtle.exportKey('spki', keyPair.publicKey));
    let bin = '';
    for (let i = 0; i < spki.length; i++) bin += String.fromCharCode(spki[i]);
    const b64 = btoa(bin);
    const lines = b64.match(/.{1,64}/g) || [];
    return '-----BEGIN PUBLIC KEY-----\n' + lines.join('\n') + '\n-----END PUBLIC KEY-----\n';
  }

  async function makeServerKey() {
    const pair = await subtle.generateKey(RSA_ALGO, true, ['encrypt', 'decrypt']);
    const pem = await exportPublicPem(pair);
    const fingerprint = await sha256Hex(enc.encode(pem));
    return { pair, pem, fingerprint };
  }

  function renderHsValues() {
    const keyName = hs.serverKey || (hs.scenario === 'changed' ? 'B' : 'A');
    const serverKey = hs.keys[keyName] || null;
    $('hsServerFp').textContent = serverKey ? serverKey.fingerprint : '—';
    $('hsPinFp').textContent = hs.pin || (hs.pinState === 'none' ? 'no pin yet' : '—');
    $('hsNonce').textContent = hs.nonce ? toHex(hs.nonce) : '—';
    $('hsSessionKey').textContent = hs.sessionKey ? toHex(hs.sessionKey) : 'not generated yet';
    $('hsWrappedLen').textContent = hs.wrapped ? hs.wrapped.byteLength + ' bytes' : '—';
    $('hsCounters').textContent = hs.sendCounter + ' / ' + hs.recvCounter;
    $('hsConn').textContent = hs.conn;
    $('hsStepCount').textContent = 'Step ' + hs.step + ' / ' + hs.steps.length;
    const pf = $('hsPinFile');
    pf.className = 'pin-file';
    if (hs.pinState === 'none') pf.textContent = '(empty — no pin yet)';
    else if (hs.pinState === 'pinned') { pf.textContent = 'data/known_server.pem ← server public PEM\nSHA-256: ' + hs.pin + '\n(state: pinned on first use)'; pf.className = 'pin-file ok'; }
    else if (hs.pinState === 'match') { pf.textContent = 'data/known_server.pem === server public PEM\nSHA-256: ' + hs.pin + '\n(state: bytes match — proceed)'; pf.className = 'pin-file ok'; }
    else if (hs.pinState === 'mismatch') { pf.textContent = 'data/known_server.pem ≠ server public PEM\npinned:  ' + hs.pin + '\npresented: ' + (serverKey ? serverKey.fingerprint : '—') + '\n(state: MISMATCH — connection refused)'; pf.className = 'pin-file err'; }
    const open = hs.conn === 'open';
    $('hsAttackTamper').disabled = !open;
    $('hsAttackReplay').disabled = !open;
    $('hsAttackNonce').disabled = !open;
  }

  function hsHint(kind, text) {
    const el = $('hsHint');
    el.className = 'hs-hint' + (kind ? ' ' + kind : '');
    el.textContent = text;
  }

  function wireItem(kind, dirLabel, title, fields, note) {
    const li = document.createElement('li');
    li.className = 'wire-item wire-' + kind;
    let html = '<div class="wire-head"><span class="wire-dir">' + esc(dirLabel) + '</span><span class="wire-title">' + esc(title) + '</span></div>';
    if (fields && fields.length) {
      html += '<dl class="wire-fields">' + fields.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>';
    }
    if (note) html += '<p class="wire-note">' + esc(note) + '</p>';
    li.innerHTML = html;
    $('hsLog').appendChild(li);
  }

  function base64Preview(bytes, n = 36) {
    const b = toB64(bytes);
    return b.length > n ? b.slice(0, n) + '…' : b;
  }

  function buildSteps() {
    const steps = [];
    steps.push({
      label: 'Send hello',
      hint: 'The client opens the connection and sends a plain greeting. Any first frame that is not hello is dropped by the server.',
      run: async () => {
        wireItem('c2s', 'C → S', 'hello', [['type', 'hello']],
          'First contact: plain JSON, no secrets yet.');
        hs.conn = 'open';
        return 'Step 1 — the client sent hello. The server answers with its RSA public key and a fresh nonce.';
      }
    });
    steps.push({
      label: 'Receive server_hello',
      hint: 'The server sends its RSA public key (PEM) and a fresh 256-bit server_nonce. Both are used to bind the session to this handshake.',
      run: async () => {
        hs.nonce = randomBytes(32);
        const sk = hs.serverKey ? hs.keys[hs.serverKey] : null;
        const pemLines = sk ? sk.pem.trim().split('\n') : ['(key unavailable)'];
        wireItem('s2c', 'S → C', 'server_hello', [
          ['type', 'server_hello'],
          ['public_key', pemLines[0] + ' … ' + pemLines[pemLines.length - 1] + '  (' + (sk ? 'real browser-generated RSA-2048 PEM, ' + sk.pem.length + ' chars' : 'missing') + ')'],
          ['server_nonce', toB64(hs.nonce) + '  (32 B)']
        ], 'The key fingerprint is SHA-256 over the exact PEM bytes, matching fingerprint(public_pem).');
        renderHsValues();
        return 'Step 2 — server_hello received: a real RSA-2048 key pair and a fresh 32-byte nonce were generated in your browser.';
      }
    });
    steps.push({
      label: 'Check pin (TOFU)',
      hint: '',
      run: async () => {
        const sk = hs.keys[hs.serverKey];
        if (hs.scenario === 'first') {
          hs.pinState = 'pinned';
          hs.pin = sk.fingerprint;
          hs.steps[2].hint = 'First connection: data/known_server.pem does not exist, so the client writes the server public key into it.';
          wireItem('local', 'CLIENT', 'pin check — first use (TOFU)', [
            ['pin file', 'data/known_server.pem (did not exist)'],
            ['action', 'write server public key to pin file'],
            ['fingerprint', sk.fingerprint]
          ], 'Trust on first use: the key is pinned now and compared byte-for-byte on later connections.');
          renderHsValues();
          return 'Step 3 — first use: the server key fingerprint was pinned in data/known_server.pem.';
        }
        if (hs.scenario === 'known') {
          hs.pin = sk.fingerprint;
          hs.pinState = 'match';
          hs.steps[2].hint = 'Returning client: the pin file exists and the presented key matches it byte-for-byte, so the handshake continues.';
          wireItem('local', 'CLIENT', 'pin check — matches pinned key', [
            ['pin file', 'data/known_server.pem (exists)'],
            ['compare', 'pinned PEM === presented PEM → equal'],
            ['fingerprint', sk.fingerprint]
          ], 'The fingerprint matches the one you saw on the first connection.');
          renderHsValues();
          return 'Step 3 — returning client: the server key matches the pinned key.';
        }
        // changed
        hs.pin = hs.keys.A.fingerprint;
        hs.pinState = 'mismatch';
        hs.steps[2].hint = 'The server presented a different key than the pinned one. The client closes the connection and raises ChannelError. Do not blindly delete the pin.';
        wireItem('local', 'CLIENT', 'pin check — MISMATCH', [
          ['pin file', 'data/known_server.pem (exists)'],
          ['pinned', hs.keys.A.fingerprint],
          ['presented', sk.fingerprint],
          ['compare', 'pinned PEM ≠ presented PEM']
        ], 'The client refuses to continue. The warning tells you to delete the pin only if you trust the new key.');
        wireItem('err', 'CLIENT', 'ChannelError', null,
          'SERVER KEY CHANGED - possible man-in-the-middle (or the server restarted with a new key). Delete data/known_server.pem only if you trust the new key.');
        hs.conn = 'closed';
        hs.phase = 'error';
        renderHsValues();
        return 'Server key changed — connection refused with a possible man-in-the-middle warning. This is what TOFU is for: investigate before you ever replace the pin.';
      }
    });
    steps.push({
      label: 'key_exchange (OAEP)',
      hint: 'The client generates a fresh AES-256 session key and wraps it together with the server nonce: SCS-SESSION-KEY\\x01 ‖ server_nonce ‖ session_key. Only the holder of the server private key can unwrap it.',
      run: async () => {
        const sk = hs.keys[hs.serverKey];
        hs.sessionKey = randomBytes(32);
        const magic = enc.encode('SCS-SESSION-KEY\x01');
        const payload = new Uint8Array(magic.length + hs.nonce.length + hs.sessionKey.length);
        payload.set(magic, 0);
        payload.set(hs.nonce, magic.length);
        payload.set(hs.sessionKey, magic.length + hs.nonce.length);
        hs.wrapped = new Uint8Array(await subtle.encrypt({ name: 'RSA-OAEP' }, sk.pair.publicKey, payload));
        wireItem('c2s', 'C → S', 'key_exchange', [
          ['type', 'key_exchange'],
          ['wrapped_key', base64Preview(hs.wrapped, 44) + '  (' + hs.wrapped.byteLength + ' B RSA-OAEP-SHA256)'],
          ['payload inside', 'SCS-SESSION-KEY\\x01 (16 B) ‖ server_nonce (32 B) ‖ session_key (32 B) = 80 B']
        ], 'Wrapping is real WebCrypto RSA-OAEP with SHA-256; the server unwraps and checks the protected nonce equals this handshake\u2019s nonce — a captured key_exchange cannot be replayed later.');
        renderHsValues();
        return 'Step 4 — the session key was wrapped with the server\u2019s public key (RSA-OAEP-SHA256). The server unwraps it, binds it to its nonce, and the session is open.';
      }
    });
    steps.push({
      label: 'Encrypted request 1',
      hint: 'Every later frame is a session-mode envelope: version, sender, recipient, a strict per-direction counter, timestamp, EAX tag and a session_context holding the handshake nonce. The server signs its replies (RSA-PSS).',
      run: async () => {
        const ts = Math.floor(Date.now() / 1000);
        const n = hs.sendCounter;
        wireItem('c2s', 'C → S', 'session envelope · request (' + n + ')', [
          ['v / sender / recipient', '1 / client / server'],
          ['counter', String(n)],
          ['ts', String(ts) + '  (now)'],
          ['session_context', base64Preview(hs.nonce, 24) + '…  (b64 of server_nonce)'],
          ['nonce / tag', '<fresh 16 B nonce> / <16 B EAX tag>'],
          ['ciphertext', '<AES-256-EAX(login request)>  — payload illustrative'],
          ['signature', '<empty unless sender private key is configured>']
        ], 'The AAD covers v, sender, recipient, counter, ts and session_context, so header edits break the tag.');
        hs.sendCounter += 1;
        const rt = Math.floor(Date.now() / 1000);
        wireItem('s2c', 'S → C', 'session envelope · signed reply (' + n + ')', [
          ['v / sender / recipient', '1 / server / client'],
          ['counter', String(n)],
          ['ts', String(rt) + '  (now)'],
          ['session_context', base64Preview(hs.nonce, 24) + '…'],
          ['tag / ciphertext', '<16 B EAX tag> / <AES-256-EAX(login reply)> — illustrative'],
          ['signature', '<RSA-PSS signature by the server> — illustrative']
        ], 'The reply counter must equal the request counter; anything that fails verification closes the connection with nothing echoed back.');
        renderHsValues();
        return 'Step 5 — encrypted request counter ' + n + ' and the server\u2019s signed reply counter ' + n + '. Because a sender public key is known, a valid signature is required — no downgrade path.';
      }
    });
    steps.push({
      label: 'Encrypted request 2',
      hint: 'The counters strictly increase in each direction. The server enforces the expected counter and a timestamp freshness window, so replayed or reordered frames are rejected at the envelope layer.',
      run: async () => {
        const ts = Math.floor(Date.now() / 1000);
        const n = hs.sendCounter;
        wireItem('c2s', 'C → S', 'session envelope · request (' + n + ')', [
          ['v / sender / recipient', '1 / client / server'],
          ['counter', String(n)],
          ['ts', String(ts) + '  (now)'],
          ['session_context', base64Preview(hs.nonce, 24) + '…'],
          ['tag / ciphertext', '<16 B EAX tag> / <AES-256-EAX(echo request)> — illustrative']
        ], 'A second request, for example whoami or echo, in the same session.');
        hs.sendCounter += 1;
        wireItem('s2c', 'S → C', 'session envelope · signed reply (' + n + ')', [
          ['v / sender / recipient', '1 / server / client'],
          ['counter', String(n)],
          ['ts', String(Math.floor(Date.now() / 1000)) + '  (now)'],
          ['tag / ciphertext', '<16 B EAX tag> / <AES-256-EAX(echo reply)> — illustrative'],
          ['signature', '<RSA-PSS signature by the server> — illustrative']
        ], 'One bad frame in a loop may raise an error, but it never terminates the service.');
        renderHsValues();
        return 'Step 6 — request and signed reply counter ' + n + '. The connection is open; you can inject a fault below or continue to logout.';
      }
    });
    steps.push({
      label: 'Logout and close',
      hint: 'The client sends an encrypted logout request; the server replies close=true and the connection is closed. The session key and nonce do not outlive the connection.',
      run: async () => {
        const n = hs.sendCounter;
        wireItem('c2s', 'C → S', 'session envelope · logout (' + n + ')', [
          ['counter', String(n)],
          ['plaintext', '{"type": "logout"}  — illustrative envelope'],
          ['session_context', base64Preview(hs.nonce, 24) + '…']
        ], 'Encrypted like any other request, so logout is authenticated and tied to the session.');
        hs.sendCounter += 1;
        wireItem('s2c', 'S → C', 'session envelope · close=true', [
          ['counter', String(n)],
          ['reply', 'close=true'],
          ['connection', 'closed']
        ], 'After sending the reply the server closes the socket.');
        hs.conn = 'closed';
        hs.phase = 'done';
        renderHsValues();
        return 'Step 7 — logout complete: the server replied close=true and closed the connection. Reset to run another scenario.';
      }
    });
    return steps;
  }

  function renderNextButton() {
    const btn = $('hsNext');
    if (hs.busy) { btn.disabled = true; btn.textContent = 'Working…'; return; }
    if (hs.step === 0) {
      btn.disabled = false;
      btn.textContent = 'Start handshake';
    } else if (hs.phase === 'error') {
      btn.disabled = true;
      btn.textContent = 'Connection refused — reset to retry';
    } else if (hs.step < hs.steps.length) {
      btn.disabled = false;
      btn.textContent = hs.steps[hs.step].label + ' →';
    } else {
      btn.disabled = true;
      btn.textContent = 'Handshake complete';
    }
  }

  async function hsNext() {
    if (hs.busy) return;
    if (!hs.keys.A) {
      hsHint('', 'Generating the RSA-2048 server key in your browser…');
      try { await ensureKey('A'); } catch (err) { hsHint('err', 'Could not generate an RSA key in this browser: ' + err.message); return; }
    }
    if (hs.scenario === 'changed' && !hs.keys.B) {
      hs.busy = true; renderNextButton();
      hsHint('', 'Generating a second RSA-2048 key to simulate a changed server key…');
      try { await ensureKey('B'); } catch (err) { hs.busy = false; renderNextButton(); hsHint('err', 'Could not generate the second RSA key: ' + err.message); return; }
      hs.busy = false;
    }
    if (hs.step === 0) {
      hs.steps = buildSteps();
      hs.serverKey = hs.scenario === 'changed' ? 'B' : 'A';
      const returning = hs.scenario === 'known' || hs.scenario === 'changed';
      hs.pin = returning ? hs.keys.A.fingerprint : null;
      hs.pinState = returning ? 'pinned' : 'none';
      $('hsLog').innerHTML = '';
      hs.phase = 'active';
      renderHsValues();
    }
    if (hs.step >= hs.steps.length || hs.phase === 'error') return;
    hs.busy = true;
    renderNextButton();
    const step = hs.steps[hs.step];
    try {
      const hint = await step.run();
      hs.step += 1;
      hsHint(hs.phase === 'error' ? 'err' : (hs.phase === 'done' ? 'ok' : ''), hint);
    } catch (err) {
      hs.phase = 'error';
      hsHint('err', 'Unexpected error: ' + err.message);
    }
    hs.busy = false;
    renderNextButton();
    renderHsValues();
  }

  async function ensureKey(which) {
    if (hs.keys[which]) return hs.keys[which];
    hs.keys[which] = await makeServerKey();
    return hs.keys[which];
  }

  function hsReset() {
    hs.step = 0;
    hs.steps = buildSteps();
    hs.phase = 'idle';
    hs.nonce = null;
    hs.sessionKey = null;
    hs.wrapped = null;
    hs.sendCounter = 0;
    hs.recvCounter = 0;
    hs.conn = 'closed';
    const returning = hs.scenario === 'known' || hs.scenario === 'changed';
    hs.pin = returning && hs.keys.A ? hs.keys.A.fingerprint : null;
    hs.pinState = returning && hs.pin ? 'pinned' : 'none';
    hs.serverKey = null;
    $('hsLog').innerHTML = '';
    renderNextButton();
    renderHsValues();
    const intro = hs.scenario === 'first'
      ? 'No connection yet. First connection: no pin file exists, so the server key will be pinned on first use.'
      : hs.scenario === 'known'
        ? 'No connection yet. Returning client: a pin already exists and will be compared byte-for-byte.'
        : 'No connection yet. Server key changed: the pin holds a different key than the server will present.';
    hsHint('', intro);
  }

  async function hsSetScenario(name) {
    hs.scenario = name;
    document.querySelectorAll('#hsScenarios .seg-btn').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.scenario === name ? 'true' : 'false');
    });
    hsReset();
    if (name === 'changed' && !hs.keys.B) {
      hs.busy = true; renderNextButton();
      $('hsServerKeyState').textContent = 'generating second key…';
      try { await ensureKey('B'); } catch (err) { hsHint('err', 'Could not generate the second RSA key: ' + err.message); }
      hs.busy = false;
      $('hsServerKeyState').textContent = hs.keys.A ? 'RSA-2048 OAEP · real' : 'generating key…';
      renderNextButton();
      hsReset();
    }
  }

  function clampReplayCounter() {
    return Math.max(0, hs.sendCounter - 1);
  }

  function hsAttack(kind) {
    if (hs.conn !== 'open') return;
    if (kind === 'tamper') {
      wireItem('c2s', 'C → S', 'session envelope · tampered', [
        ['counter', String(hs.sendCounter)],
        ['change', '1 byte flipped in the EAX tag'],
        ['verification', 'tag mismatch → rejected']
      ], 'Nothing is echoed back: the server closes the connection when verification fails.');
      wireItem('err', 'SERVER', 'connection closed', null, 'Anything that fails verification just closes the connection — one tampered frame cannot weaken the channel.');
      hsHint('err', 'Tampered frame rejected: the EAX tag did not verify, so the server closed the connection with nothing echoed back. Reset to try again.');
      hs.conn = 'closed';
      hs.phase = 'error';
    } else if (kind === 'replay') {
      const old = clampReplayCounter();
      wireItem('c2s', 'C → S', 'session envelope · replayed frame', [
        ['counter', old + '  (replayed)'],
        ['expected', String(hs.sendCounter)],
        ['verification', 'counter mismatch → rejected']
      ], 'Counters are strict and per-direction, so an old frame cannot be accepted twice.');
      wireItem('err', 'SERVER', 'MessageError', null, 'unexpected message counter (replay or loss)');
      hsHint('err', 'Replay rejected: the frame counter was not the expected one ("unexpected message counter (replay or loss)"), so the connection closed. Reset to try again.');
      hs.conn = 'closed';
      hs.phase = 'error';
    } else if (kind === 'nonce') {
      wireItem('err', 'CLIENT', 'replayed key_exchange on a new connection', [
        ['wrapped_key', 'captured from an earlier handshake'],
        ['server_nonce', 'fresh — different from the one inside the payload'],
        ['unwrap check', 'nonce mismatch → rejected']
      ], 'The server nonce is inside the RSA-OAEP payload, so an old key_exchange cannot be replayed on a later connection.');
      hsHint('err', 'Wrong-nonce key_exchange rejected: the protected nonce did not match this handshake — Could not unwrap session key for this handshake.');
    }
    renderNextButton();
    renderHsValues();
  }

  $('hsNext').addEventListener('click', hsNext);
  $('hsReset').addEventListener('click', hsReset);
  document.querySelectorAll('#hsScenarios .seg-btn').forEach((b) => {
    b.addEventListener('click', () => hsSetScenario(b.dataset.scenario));
  });
  $('hsAttackTamper').addEventListener('click', () => hsAttack('tamper'));
  $('hsAttackReplay').addEventListener('click', () => hsAttack('replay'));
  $('hsAttackNonce').addEventListener('click', () => hsAttack('nonce'));

  /* ================================================================ init */
  async function initHandshake() {
    if (!subtle) {
      $('hsServerKeyState').textContent = 'WebCrypto unavailable';
      $('hsHint').className = 'hs-hint err';
      $('hsHint').textContent = 'This browser context has no WebCrypto (it requires HTTPS or localhost), so the handshake keys cannot be generated.';
      $('hsNext').disabled = true;
      return;
    }
    try {
      const sk = await makeServerKey();
      hs.keys.A = sk;
      $('hsServerKeyState').textContent = 'RSA-2048 OAEP · real';
    } catch (err) {
      $('hsServerKeyState').textContent = 'key generation failed';
      hsHint('err', 'Could not generate an RSA-2048 key in this browser: ' + err.message);
      $('hsNext').disabled = true;
      return;
    }
    hsReset();
  }

  function initKdf() {
    setKdfSaltInput();
    kdfDerive();
  }

  /* ========================================== 4. Tamper & resilience */
  const tamper = {
    key: null,
    counter: 0,
    last: null,
    prev: null,
    alive: true,
    sealed: 0,
    verified: 0,
    rejected: 0,
    errors: [],
    busy: false
  };

  function concatBytes() {
    let len = 0;
    for (let i = 0; i < arguments.length; i++) len += arguments[i].length;
    const out = new Uint8Array(len);
    let off = 0;
    for (let i = 0; i < arguments.length; i++) { out.set(arguments[i], off); off += arguments[i].length; }
    return out;
  }

  function bytesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function makeFrameError(kind, message) {
    const e = new Error(message);
    e.kind = kind;
    return e;
  }

  // Browser-side frame open: structural checks mirror the envelope parser and
  // the strict per-direction counter; AES-GCM decrypt is real WebCrypto.
  async function openFrame(key, frame, expectedCounter) {
    if (!frame || typeof frame.counter !== 'number' || !frame.nonce || frame.nonce.length !== 12 ||
        !frame.ct || frame.ct.length < 16) {
      throw makeFrameError('malformed', 'MessageError: malformed envelope (counter/nonce/tag lengths invalid)');
    }
    if (expectedCounter !== undefined && frame.counter !== expectedCounter) {
      throw makeFrameError('malformed', 'MessageError: unexpected message counter (replay or loss)');
    }
    try {
      const pt = await subtle.decrypt({ name: 'AES-GCM', iv: frame.nonce, tagLength: 128 }, key, frame.ct);
      return new TextDecoder().decode(pt);
    } catch (err) {
      throw makeFrameError('integrity', 'ValueError: tag check failed (WebCrypto ' + (err.name || 'OperationError') + ')');
    }
  }

  function tamperLogItem(kind, dirLabel, title, fields, note) {
    const li = document.createElement('li');
    li.className = 'wire-item wire-' + kind;
    let html = '<div class="wire-head"><span class="wire-dir">' + esc(dirLabel) + '</span><span class="wire-title">' + esc(title) + '</span></div>';
    if (fields && fields.length) {
      html += '<dl class="wire-fields">' + fields.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>';
    }
    if (note) html += '<p class="wire-note">' + esc(note) + '</p>';
    li.innerHTML = html;
    const log = $('tamperLog');
    log.appendChild(li);
    while (log.children.length > 12) log.removeChild(log.firstChild);
  }

  function renderTamper() {
    const aliveEl = $('tamperAlive');
    if (!aliveEl) return;
    aliveEl.textContent = tamper.alive ? 'alive ✓ (still running)' : 'stopped';
    $('tamperCounts').textContent = tamper.sealed + ' / ' + tamper.verified + ' / ' + tamper.rejected;
    const last = tamper.errors.length ? tamper.errors[tamper.errors.length - 1] : null;
    $('tamperLastErr').textContent = last ? 'kind="' + last.kind + '" — ' + last.msg : '(none)';
    const q = $('tamperErrQueue');
    q.textContent = '';
    if (!tamper.errors.length) {
      const d = document.createElement('div');
      d.className = 'small muted';
      d.textContent = 'Error queue empty.';
      q.append(d);
    } else {
      tamper.errors.slice(-4).reverse().forEach((e) => {
        const d = document.createElement('div');
        d.className = 'err-item';
        d.dataset.kind = e.kind;
        d.textContent = 'WorkerError(kind="' + e.kind + '") — ' + e.msg;
        q.append(d);
      });
    }
    const det = $('tamperDetail');
    det.textContent = '';
    if (!tamper.last) {
      const span = document.createElement('span');
      span.className = 'small muted';
      span.textContent = 'No frame sealed yet.';
      det.append(span);
      return;
    }
    const f = tamper.last;
    const dl = document.createElement('dl');
    dl.className = 'td-grid';
    const rows = [
      ['last frame', '#' + f.counter + ' · plaintext "' + f.plaintext + '"'],
      ['nonce (12 B, hex)', toHex(f.nonce)],
      ['ciphertext / tag', (f.ct.length - 16) + ' B ciphertext · 16 B tag'],
      ['tag (hex)', toHex(f.ct.slice(f.ct.length - 16))]
    ];
    rows.forEach(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    });
    det.append(dl);
  }

  async function tamperSend(quiet) {
    if (tamper.busy || !tamper.key) return;
    tamper.busy = true;
    try {
      const plaintext = (($('tamperMsg') && $('tamperMsg').value) || '').trim() || 'hello from the worker pipeline';
      const nonce = randomBytes(12);
      const counter = ++tamper.counter;
      const ct = new Uint8Array(await subtle.encrypt(
        { name: 'AES-GCM', iv: nonce, tagLength: 128 }, tamper.key, enc.encode(plaintext)));
      const frame = { counter, nonce, ct };
      tamper.sealed += 1;
      const opened = await openFrame(tamper.key, frame, tamper.counter);
      const ok = opened === plaintext;
      if (ok) tamper.verified += 1;
      tamper.prev = tamper.last;
      tamper.last = { counter, nonce, ct, plaintext };
      tamperLogItem('c2s', 'WORKER', 'sealed frame #' + counter, [
        ['counter', String(counter)],
        ['nonce', toHex(nonce)],
        ['ciphertext + tag', ct.length + ' B (AES-256-GCM, real WebCrypto)'],
        ['verify', ok ? 'accepted → "' + plaintext + '"' : 'plaintext mismatch']
      ], 'Fresh 12-byte nonce and a fresh AES-GCM operation per message — never reuse a nonce or a cipher object, the defect the course skeleton had.');
      if (!quiet) {
        const out = $('tamperOutcome');
        out.className = 'hs-hint ok';
        out.textContent = 'Verified message #' + counter + ' ("' + plaintext + '") — fresh nonce, real AES-256-GCM tag accepted. Worker ' + (tamper.alive ? 'alive ✓' : 'stopped');
      }
    } catch (err) {
      const out = $('tamperOutcome');
      out.className = 'hs-hint err';
      out.textContent = 'Unexpected: ' + err.message;
    } finally {
      tamper.busy = false;
      renderTamper();
    }
  }

  async function tamperFault(kind) {
    if (tamper.busy || !tamper.key || !tamper.last) return;
    if (kind === 'replay' && !tamper.prev) await tamperSend(true);
    tamper.busy = true;
    try {
      const base = tamper.last;
      let frame, faultDesc, keyToUse = tamper.key;
      if (kind === 'ct') {
        const ct = base.ct.slice(); ct[0] ^= 1;
        frame = { counter: base.counter, nonce: base.nonce, ct };
        faultDesc = '1 bit flipped in ciphertext byte 0';
      } else if (kind === 'tag') {
        const ct = base.ct.slice(); ct[ct.length - 1] ^= 1;
        frame = { counter: base.counter, nonce: base.nonce, ct };
        faultDesc = '1 bit flipped in the 16-byte GCM tag';
      } else if (kind === 'nonce') {
        const nonce = base.nonce.slice(); nonce[0] ^= 1;
        frame = { counter: base.counter, nonce, ct: base.ct };
        faultDesc = '1 bit flipped in the 12-byte nonce';
      } else if (kind === 'key') {
        keyToUse = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
        frame = { counter: base.counter, nonce: base.nonce, ct: base.ct };
        faultDesc = 'different random AES-256 key';
      } else if (kind === 'garbage') {
        frame = { counter: NaN, nonce: randomBytes(5), ct: randomBytes(9) };
        faultDesc = 'random bytes (invalid header: 5-byte nonce, 9-byte body)';
      } else if (kind === 'replay') {
        const pf = tamper.prev;
        frame = { counter: pf.counter, nonce: pf.nonce, ct: pf.ct };
        faultDesc = 'old frame #' + pf.counter + ' replayed; expected counter #' + tamper.counter;
      } else {
        return;
      }
      let failure = null;
      try {
        const expected = kind === 'replay' ? tamper.counter : base.counter;
        await openFrame(keyToUse, frame, expected);
      } catch (err) {
        failure = err;
      }
      if (!failure) {
        const out = $('tamperOutcome');
        out.className = 'hs-hint err';
        out.textContent = 'Unexpected: the tampered frame was accepted!';
        return;
      }
      tamper.rejected += 1;
      tamper.errors.push({ kind: failure.kind, msg: failure.message });
      tamperLogItem('err', 'ERROR QUEUE', 'WorkerError(kind="' + failure.kind + '")', [
        ['fault', faultDesc],
        ['caught', failure.message],
        ['worker', tamper.alive ? 'continues — still alive' : 'stopped']
      ], 'Exceptions cannot cross a thread boundary: the worker reports a WorkerError on the error queue and keeps consuming. Send the next good message to confirm.');
      const out = $('tamperOutcome');
      out.className = 'hs-hint err';
      out.textContent = 'Rejected (' + failure.kind + '): ' + failure.message + ' — fault: ' + faultDesc + '. Worker stays alive; send the next good message to confirm it still decrypts.';
    } catch (err) {
      const out = $('tamperOutcome');
      out.className = 'hs-hint err';
      out.textContent = 'Unexpected: ' + err.message;
    } finally {
      tamper.busy = false;
      renderTamper();
    }
  }

  function replayLine(text, cls) {
    const s = document.createElement('span');
    s.className = 'rp-line' + (cls ? ' ' + cls : '');
    s.textContent = text;
    return s;
  }

  async function runReplayTest() {
    const out = $('tamperReplayOut');
    if (!subtle) { out.textContent = 'WebCrypto is unavailable in this browser context.'; return; }
    const btn = $('tamperReplayRun');
    btn.disabled = true;
    out.textContent = 'Running real RSA-OAEP wrap/unwrap…';
    try {
      const sk = hs.keys.A || await ensureKey('A');
      const magic = enc.encode('SCS-SESSION-KEY\x01');
      const n1 = randomBytes(32);
      const n2 = randomBytes(32);
      const sk1 = randomBytes(32);
      const sk2 = randomBytes(32);
      const payload1 = concatBytes(magic, n1, sk1);
      const wrapped1 = new Uint8Array(await subtle.encrypt({ name: 'RSA-OAEP' }, sk.pair.publicKey, payload1));
      // new connection has a fresh server nonce n2; the attacker replays wrapped1
      const opened1 = new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP' }, sk.pair.privateKey, wrapped1));
      const magicOk = bytesEqual(opened1.slice(0, magic.length), magic);
      const embedded1 = opened1.slice(magic.length, magic.length + 32);
      const replayRejected = magicOk && !bytesEqual(embedded1, n2);
      // legitimate handshake wraps with the fresh nonce n2
      const payload2 = concatBytes(magic, n2, sk2);
      const wrapped2 = new Uint8Array(await subtle.encrypt({ name: 'RSA-OAEP' }, sk.pair.publicKey, payload2));
      const opened2 = new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP' }, sk.pair.privateKey, wrapped2));
      const embedded2 = opened2.slice(magic.length, magic.length + 32);
      const legitAccepted = magicOk && bytesEqual(embedded2, n2);

      out.textContent = '';
      out.append(
        replayLine('handshake 1 server nonce: ' + toHex(n1).slice(0, 32) + '…'),
        replayLine('handshake 2 fresh nonce:  ' + toHex(n2).slice(0, 32) + '…'),
        replayLine('replayed wrapped_key unwraps (' + wrapped1.byteLength + ' B) → protected nonce mismatches handshake 2 → rejected', 'bad'),
        replayLine('legitimate wrap with handshake 2 nonce → unwraps → nonce matches → accepted', 'good')
      );
      out.dataset.result = (replayRejected && legitAccepted) ? 'rejected-accepted' : 'failed';
      out.className = 'small replay-out';
    } catch (err) {
      out.textContent = 'Replay test failed: ' + err.message;
      out.dataset.result = 'failed';
      out.className = 'small muted replay-out';
    } finally {
      btn.disabled = false;
    }
  }

  async function initTamper() {
    const out = $('tamperOutcome');
    if (!out) return;
    if (!subtle) {
      out.textContent = 'WebCrypto is not available in this browser context (it requires HTTPS or localhost).';
      renderTamper();
      return;
    }
    try {
      tamper.key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    } catch (err) {
      out.textContent = 'Could not create an AES-256-GCM key: ' + err.message;
      renderTamper();
      return;
    }
    tamper.alive = true;
    await tamperSend(true);
    out.className = 'hs-hint ok';
    out.textContent = 'Sealed and verified a first frame with a fresh 12-byte nonce. Inject a fault below, then send a good message to confirm the worker survived.';
    renderTamper();
  }

  if ($('tamperSend')) {
    $('tamperSend').addEventListener('click', () => tamperSend(false));
    $('tamperCt').addEventListener('click', () => tamperFault('ct'));
    $('tamperTag').addEventListener('click', () => tamperFault('tag'));
    $('tamperNonce').addEventListener('click', () => tamperFault('nonce'));
    $('tamperKey').addEventListener('click', () => tamperFault('key'));
    $('tamperGarbage').addEventListener('click', () => tamperFault('garbage'));
    $('tamperReplay').addEventListener('click', () => tamperFault('replay'));
    $('tamperReplayRun').addEventListener('click', runReplayTest);
  }

  /* ============================================ 5. Throughput & workers */
  const TP_ROWS = [
    { p: 1, sent: 250, recv: 250, unique: 250, lost: 0, mtps: 2635 },
    { p: 2, sent: 500, recv: 500, unique: 500, lost: 0, mtps: 2614 },
    { p: 4, sent: 1000, recv: 1000, unique: 1000, lost: 0, mtps: 2618 },
    { p: 8, sent: 2000, recv: 2000, unique: 2000, lost: 0, mtps: 2699 },
    { p: 16, sent: 4000, recv: 4000, unique: 4000, lost: 0, mtps: 2636 }
  ];
  const TP_BUILDS = [
    { key: '312', label: 'Python 3.12.13 · GIL on', gil: 'on', enc: 11650, pipeline: 3316, ratio: 0.57, w1: 3241, w4: 3353, wRatio: 1.03 },
    { key: '314', label: 'Python 3.14.10 · GIL on', gil: 'on', enc: 9381, pipeline: 2634, ratio: 0.56, w1: 2967, w4: 3142, wRatio: 1.06 },
    { key: '314ft', label: 'Python 3.14.6 · free-threaded', gil: 'off', enc: 10273, pipeline: 7325, ratio: 1.43, w1: 7161, w4: 7751, wRatio: 1.08 }
  ];
  const tp = { p: 8, build: '314' };

  function tpPrep(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(220, Math.round(rect.width || 480));
    const h = Math.max(180, Math.round(rect.height || 220));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function tpDrawChart() {
    const canvas = $('tpChart');
    if (!canvas) return;
    const { ctx, w, h } = tpPrep(canvas);
    const padL = 50, padR = 14, padT = 28, padB = 38;
    const pw = w - padL - padR, ph = h - padT - padB;
    const yMax = 3000;
    const yOf = (v) => padT + ph - (v / yMax) * ph;

    ctx.font = '10px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    for (let t = 0; t <= 3; t++) {
      const v = (yMax * t) / 3;
      const y = yOf(v);
      ctx.strokeStyle = 'rgba(255,255,255,.09)';
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      ctx.fillStyle = '#7B87A8';
      ctx.textAlign = 'right';
      ctx.fillText(t === 0 ? '0' : v.toLocaleString('en-US'), padL - 7, y);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7B87A8';
    ctx.fillText('msg / s (measured)', padL, 12);

    const slot = pw / TP_ROWS.length;
    const barW = Math.min(46, slot * 0.5);
    const centers = [];
    TP_ROWS.forEach((row, i) => {
      const cx = padL + slot * (i + 0.5);
      centers.push(cx);
      const y = yOf(row.mtps);
      const sel = row.p === tp.p;
      ctx.fillStyle = sel ? '#7C5CFF' : '#3B82F6';
      ctx.globalAlpha = sel ? 1 : 0.55;
      ctx.fillRect(cx - barW / 2, y, barW, padT + ph - y);
      ctx.globalAlpha = 1;
      ctx.textAlign = 'center';
      ctx.fillStyle = sel ? '#FFFFFF' : '#B8C2DF';
      ctx.fillText(row.mtps.toLocaleString('en-US'), cx, y - 9);
      ctx.fillStyle = '#7B87A8';
      ctx.fillText(row.p + (row.p === 1 ? ' prod' : ' prods'), cx, padT + ph + 13);
    });

    // connect measured tops — no fitted curve, just the measured points
    ctx.strokeStyle = 'rgba(255,255,255,.35)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    TP_ROWS.forEach((row, i) => {
      const y = yOf(row.mtps);
      if (i === 0) ctx.moveTo(centers[i], y); else ctx.lineTo(centers[i], y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#6F7B9C';
    ctx.fillText('flat ≈ 2,650 msg/s across 1–16 producers', padL + pw / 2, h - 8);
  }

  function tpRenderStats() {
    const row = TP_ROWS.find((r) => r.p === tp.p);
    if (!row) return;
    $('tpProducers').querySelectorAll('.seg-btn').forEach((b) => {
      b.setAttribute('aria-pressed', String(Number(b.dataset.tpP) === row.p));
    });
    const cards = [
      { k: 'Configuration', v: row.p + ' producer' + (row.p === 1 ? '' : 's') + ' × 250', sub: 'report table row' },
      { k: 'Sent → received', v: row.sent.toLocaleString('en-US') + ' → ' + row.recv.toLocaleString('en-US'), sub: 'unique ' + row.unique.toLocaleString('en-US') },
      { k: 'Lost / duplicated', v: row.lost + ' / 0', sub: 'every message delivered exactly once' },
      { k: 'Throughput', v: row.mtps.toLocaleString('en-US') + ' msg/s', sub: 'measured, two-worker pipeline' }
    ];
    const holder = $('tpStats');
    holder.textContent = '';
    cards.forEach((c) => {
      const div = document.createElement('div');
      div.className = 'stat';
      const k = document.createElement('span'); k.className = 'k'; k.textContent = c.k;
      const v = document.createElement('span'); v.className = 'v'; v.textContent = c.v;
      const sub = document.createElement('span'); sub.className = 'stat-sub'; sub.textContent = c.sub;
      div.append(k, v, sub);
      holder.append(div);
    });
    $('tpNote').textContent = 'Across all five measured rows, up to 4,000 messages from 16 concurrent producers ' +
      'arrived exactly once (0 lost, 0 duplicated). The spread is 3 % (2,614–2,699 msg/s) — smaller than the ' +
      'run-to-run variation of one configuration. Median over five runs of the 8 × 250 case: 2,846 msg/s ' +
      '(range 2,812–2,930). The flat curve is intentional: one worker per direction preserves total ordering ' +
      'and the per-direction replay counter, and adding encryption workers bought only 1.03×–1.08×.';
    tpDrawChart();
  }

  function renderTpWays() {
    const holder = $('tpWays');
    if (!holder) return;
    const ways = [
      { label: 'Raw AES-EAX encrypt + decrypt · no threads, no queues', ms: 416, mtps: 4805, cls: 'winner', sub: '416 ms · 4,805 msg/s · the raw-crypto baseline' },
      { label: 'Two-thread pipeline (1 enc + 1 dec worker)', ms: 686, mtps: 2917, cls: '', sub: '686 ms · 2,917 msg/s · 1.65× the raw-crypto time' },
      { label: '4 encryption workers + 1 decryption worker', ms: 652, mtps: 3069, cls: '', sub: '652 ms · 3,069 msg/s · 1.05× the one-worker pipeline' }
    ];
    holder.innerHTML = ways.map((w) => {
      const pct = Math.max(2, Math.min(100, (w.mtps / 4805) * 100));
      return '<li' + (w.cls ? ' class="' + w.cls + '"' : '') + '>' +
        '<div class="ratio-top"><span>' + esc(w.label) + '</span><strong>' + w.mtps.toLocaleString('en-US') + ' msg/s</strong></div>' +
        '<div class="ratio-track"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
        '<span class="ratio-sub">' + esc(w.sub) + '</span></li>';
    }).join('');
  }

  function renderTpBuild() {
    const b = TP_BUILDS.find((x) => x.key === tp.build) || TP_BUILDS[1];
    const seg = $('tpBuilds');
    if (seg) {
      seg.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.build === b.key));
      });
    }
    const scaleMax = 1.6;
    const pct = Math.max(2, Math.min(100, (b.ratio / scaleMax) * 100));
    const marker = (1 / scaleMax) * 100;
    const ratioHolder = $('tpBuildRatio');
    if (ratioHolder) {
      ratioHolder.innerHTML = '<li' + (b.ratio >= 1 ? ' class="winner"' : '') + '>' +
        '<div class="ratio-top"><span>' + esc(b.label) + '</span><strong>' + b.ratio.toFixed(2) + '× serial</strong></div>' +
        '<div class="ratio-track"><i style="width:' + pct.toFixed(1) + '%"></i>' +
        '<span class="ratio-marker" style="left:' + marker.toFixed(1) + '%" aria-hidden="true"></span></div>' +
        '<span class="ratio-sub">Tick marks 1.0× serial crypto. Full pipeline ' + b.pipeline.toLocaleString('en-US') +
        ' msg/s; AES-EAX encrypt only ' + b.enc.toLocaleString('en-US') + ' ops/s.</span></li>';
    }
    const stats = $('tpBuildStats');
    if (stats) {
      const cards = [
        { k: 'AES-EAX encrypt only', v: b.enc.toLocaleString('en-US') + ' ops/s', sub: 'one thread, 2,000 messages' },
        { k: 'Full pipeline', v: b.pipeline.toLocaleString('en-US') + ' msg/s', sub: 'two-worker pipeline, 2,000 messages' },
        { k: 'Pipeline ÷ serial', v: b.ratio.toFixed(2) + '×', sub: '1 enc worker ' + b.w1.toLocaleString('en-US') + ' → 4 workers ' + b.w4.toLocaleString('en-US') + ' (' + b.wRatio.toFixed(2) + '×)' }
      ];
      stats.textContent = '';
      cards.forEach((c) => {
        const div = document.createElement('div');
        div.className = 'stat';
        const k = document.createElement('span'); k.className = 'k'; k.textContent = c.k;
        const v = document.createElement('span'); v.className = 'v'; v.textContent = c.v;
        const sub = document.createElement('span'); sub.className = 'stat-sub'; sub.textContent = c.sub;
        div.append(k, v, sub);
        stats.append(div);
      });
    }
  }

  function initTp() {
    if (!$('tpChart')) return;
    renderTpWays();
    $('tpProducers').querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        tp.p = Number(btn.dataset.tpP);
        tpRenderStats();
      });
    });
    $('tpBuilds').querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        tp.build = btn.dataset.build;
        renderTpBuild();
      });
    });
    tpRenderStats();
    renderTpBuild();
    let tpResize = null;
    window.addEventListener('resize', () => {
      clearTimeout(tpResize);
      tpResize = setTimeout(tpDrawChart, 120);
    });
  }

  renderLife();
  initKdf();
  initHandshake();
  initTamper();
  initTp();
})();
