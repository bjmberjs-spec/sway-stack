/* Sway Stack — original game, all code/art/sound generated procedurally. */
(() => {
  'use strict';

  // ---------- Platform adapter (CrazyGames SDK v3 when hosted there; no-op elsewhere) ----------
  const Platform = {
    sdk: null, ready: false, adPlaying: false, loaded: false, sdkMute: false,
    init() {
      if (!/crazygames/.test(location.hostname)) return;
      const s = document.createElement('script');
      s.src = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
      s.onload = async () => {
        try {
          await window.CrazyGames.SDK.init(); this.sdk = window.CrazyGames.SDK; this.ready = true;
          if (this.loaded) { try { this.sdk.game.loadingStop(); } catch (e) {} }
          try {
            const st = this.sdk.game.settings; this.sdkMute = !!(st && st.muteAudio); Sound.apply();
            this.sdk.game.addSettingsChangeListener((ns) => { this.sdkMute = !!(ns && ns.muteAudio); Sound.apply(); });
          } catch (e) {}
        } catch (e) { /* stay offline */ }
      };
      document.head.appendChild(s);
    },
    loadingStop() { this.loaded = true; try { this.ready && this.sdk.game.loadingStop(); } catch (e) {} },
    gameplayStart() { try { this.ready && this.sdk.game.gameplayStart(); } catch (e) {} },
    gameplayStop() { try { this.ready && this.sdk.game.gameplayStop(); } catch (e) {} },
    happytime() { try { this.ready && this.sdk.game.happytime(); } catch (e) {} },
    midgameAd(done) {
      if (!this.ready) return done();
      let fin = false, started = false;
      const end = () => { if (fin) return; fin = true; this.adPlaying = false; Sound.setAdMute(false); done(); };
      setTimeout(() => { if (!started) end(); }, 4000);   // never block the restart if no ad comes
      try {
        this.sdk.ad.requestAd('midgame', {
          adStarted: () => { started = true; this.adPlaying = true; Sound.setAdMute(true); },
          adFinished: end, adError: end
        });
      } catch (e) { end(); }
    }
  };
  Platform.init();

  // ---------- Storage (safe) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('swaystack_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('swaystack_' + k, JSON.stringify(v)); } catch (e) {} }
  };

  // ---------- Sound (WebAudio synth) ----------
  const Sound = {
    ctx: null, master: null, muted: store.get('muted', false), adMuted: false,
    ensure() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination); this.apply();
    },
    apply() { if (this.master) this.master.gain.value = (this.muted || this.adMuted || Platform.sdkMute) ? 0 : 0.5; },
    setAdMute(m) { this.adMuted = m; this.apply(); },
    toggle() { this.muted = !this.muted; store.set('muted', this.muted); this.apply(); },
    tone(freq, dur, type = 'sine', vol = 0.3, slide = 0) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
    },
    place(combo) { this.tone(220 + combo * 40, 0.12, 'triangle', 0.35); },
    perfect(combo) { const base = 440 * Math.pow(2, Math.min(combo, 12) / 12); this.tone(base, 0.25, 'sine', 0.3); this.tone(base * 1.5, 0.3, 'sine', 0.15); },
    grow() { this.tone(523, 0.1, 'square', 0.12); setTimeout(() => this.tone(784, 0.18, 'square', 0.12), 90); },
    fail() { this.tone(180, 0.5, 'sawtooth', 0.25, -140); },
    click() { this.tone(660, 0.05, 'square', 0.1); }
  };

  // ---------- Canvas & scaling ----------
  const cv = document.getElementById('c');
  const g = cv.getContext('2d');
  const W = 400;            // logical world width
  let H = 700, scale = 1, dpr = 1, offX = 0;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = window.innerWidth, ch = window.innerHeight;
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    // fit world width into screen width, but never wider than height*0.75 on landscape (keeps playfield readable)
    const viewW = Math.min(cw, ch * 0.8);
    scale = viewW / W; H = ch / scale; offX = (cw - viewW) / 2 / scale;
  }
  window.addEventListener('resize', resize); resize();

  // ---------- Game state ----------
  const BLOCK_H = 34, BASE_W = 210, PERFECT_TOL = 5;
  let state = 'title';      // title | play | over
  let blocks, debris, particles, floaters, current, camY, camTarget, t, combo, score, best = store.get('best', 0);
  let flash = 0, shake = 0, gamesPlayed = 0, newBest = false, overTimer = 0, swayT = 0;
  const stars = Array.from({ length: 90 }, () => ({ x: Math.random() * W, y: Math.random(), r: Math.random() * 1.6 + 0.3, p: Math.random() * 6 }));

  function hueFor(i) { return (200 + i * 9) % 360; }

  function reset() {
    blocks = [{ x: W / 2 - BASE_W / 2, w: BASE_W, y: 0, hue: hueFor(0) }];
    debris = []; particles = []; floaters = [];
    camY = 0; camTarget = 0; t = 0; combo = 0; score = 0; newBest = false; swayT = 0;
    spawn();
  }

  function level() { return blocks.length - 1; }
  function swayAmp() { return Math.min(28, Math.max(0, level() - 4) * 1.1); }
  function sway() { return swayAmp() * Math.sin(swayT * 1.3); }

  function spawn() {
    const top = blocks[blocks.length - 1];
    const lv = level();
    current = {
      w: top.w, hue: hueFor(lv + 1),
      phase: Math.random() * Math.PI * 2,
      speed: Math.min(1.6 + lv * 0.045, 3.6),       // pendulum angular speed
      reach: Math.min(130 + lv * 2, 175),            // swing half-width
      x: 0, y: 0, vy: 0, falling: false, ropeLen: 150
    };
    current.y = topY() + 230;
  }
  function topY() { return blocks.length * BLOCK_H; }   // world y of top surface (y grows upward)

  function drop() {
    if (state !== 'play' || current.falling) return;
    current.falling = true; current.vy = 0;
    Sound.click();
  }

  function land() {
    const top = blocks[blocks.length - 1];
    const s = sway();
    const cx = current.x - s;                 // block x in tower space
    let left = Math.max(cx, top.x), right = Math.min(cx + current.w, top.x + top.w);
    const overlap = right - left;
    const yTop = topY();
    if (overlap <= 0) { gameOver(cx); return; }
    let nx = cx, nw = current.w;
    if (Math.abs(cx - top.x) <= PERFECT_TOL) {
      nx = top.x; combo++;
      flash = 1; Sound.perfect(combo);
      burst(top.x + top.w / 2 + s, yTop, current.hue, 18);
      floaters.push({ text: combo > 1 ? 'PERFECT x' + combo : 'PERFECT', x: W / 2, y: yTop + 60, life: 1 });
      if (combo >= 3 && nw < BASE_W) {
        const add = Math.min(12, BASE_W - nw); nw += add; nx -= add / 2; Sound.grow();
        floaters.push({ text: '+WIDTH', x: W / 2, y: yTop + 95, life: 1 });
      }
    } else {
      combo = 0; Sound.place(0);
      nx = left; nw = overlap;
      // cut piece
      const cutX = cx < top.x ? cx : right;
      const cutW = current.w - overlap;
      if (cutW > 0.5) debris.push({ x: cutX + s, y: yTop, w: cutW, h: BLOCK_H, hue: current.hue, vx: (cx < top.x ? -1 : 1) * 40, vy: 0, rot: 0, vr: (cx < top.x ? -1 : 1) * 2.5, life: 2.2 });
      shake = 3;
    }
    blocks.push({ x: nx, w: nw, y: yTop, hue: current.hue });
    score = level();
    if (score > best) { if (!newBest && best > 0) { Platform.happytime(); } best = score; newBest = true; store.set('best', best); }
    camTarget = Math.max(0, topY() - H * 0.45);
    spawn();
  }

  function gameOver(cx) {
    debris.push({ x: cx + sway(), y: topY(), w: current.w, h: BLOCK_H, hue: current.hue, vx: 0, vy: 0, rot: 0, vr: (Math.random() - 0.5) * 3, life: 3 });
    current = null; state = 'over'; overTimer = 0; shake = 10; Sound.fail();
    gamesPlayed++;
    Platform.gameplayStop();
  }

  function start() {
    reset(); state = 'play'; Platform.gameplayStart();
  }

  function burst(x, y, hue, n) {
    for (let i = 0; i < n; i++) particles.push({ x, y, vx: (Math.random() - 0.5) * 260, vy: Math.random() * 200 + 40, life: 0.8 + Math.random() * 0.4, hue });
  }

  // ---------- Input ----------
  const muteBtn = { x: W - 46, y: 14, r: 18 };
  function toWorldScreen(e) { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / scale - offX, y: (e.clientY - r.top) / scale }; }
  function onPress(px, py) {
    Sound.ensure();
    if (Platform.adPlaying) return;
    if (px !== undefined && Math.hypot(px - muteBtn.x, py - (muteBtn.y + muteBtn.r)) < muteBtn.r + 8) { Sound.toggle(); return; }
    if (state === 'title') start();
    else if (state === 'play') drop();
    else if (state === 'over' && overTimer > 0.6) {
      if (gamesPlayed % 3 === 0) Platform.midgameAd(start); else start();
    }
  }
  cv.addEventListener('pointerdown', e => { e.preventDefault(); const p = toWorldScreen(e); onPress(p.x, p.y); }, { passive: false });
  window.addEventListener('keydown', e => {
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowDown') { e.preventDefault(); if (!e.repeat) onPress(); }
    if (e.code === 'KeyM') Sound.toggle();
  });
  let paused = false;
  document.addEventListener('visibilitychange', () => { paused = document.hidden; last = performance.now(); });

  // ---------- Update ----------
  function update(dt) {
    t += dt; swayT += dt;
    flash = Math.max(0, flash - dt * 2.5); shake = Math.max(0, shake - dt * 30);
    camY += (camTarget - camY) * Math.min(1, dt * 5);
    if (state === 'over') overTimer += dt;

    if (state !== 'over' && current) {
      if (!current.falling) {
        const ang = Math.sin(t * current.speed + current.phase);
        current.x = W / 2 + ang * current.reach - current.w / 2;
        current.y = topY() + Math.min(200, H * 0.3) + Math.cos(t * current.speed * 2 + current.phase) * 6;
      } else {
        current.vy -= 2600 * dt;
        current.y += current.vy * dt;
        if (current.y <= topY()) { current.y = topY(); land(); }
      }
    }
    for (const d of debris) { d.vy -= 1800 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.rot += d.vr * dt; d.life -= dt; }
    debris = debris.filter(d => d.life > 0);
    for (const p of particles) { p.vy -= 500 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
    particles = particles.filter(p => p.life > 0);
    for (const f of floaters) { f.y += 40 * dt; f.life -= dt * 0.9; }
    floaters = floaters.filter(f => f.life > 0);
  }

  // ---------- Render ----------
  function sy(y) { return H * 0.82 - (y - camY); } // world y -> screen y (logical)

  function sky() {
    const h = camY / BLOCK_H;                    // floors climbed (camera)
    const k = Math.min(1, h / 60);               // 0 day -> 1 space
    const lerp = (a, b, k) => a + (b - a) * k;
    const top = `hsl(${lerp(205, 250, k)},${lerp(70, 60, k)}%,${lerp(55, 6, k)}%)`;
    const bot = `hsl(${lerp(25, -100, k)},${lerp(85, 50, k)}%,${lerp(70, 14, k)}%)`;
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, top); gr.addColorStop(1, bot);
    g.fillStyle = gr; g.fillRect(-offX, 0, W + offX * 2, H);
    if (k > 0.25) {
      g.globalAlpha = Math.min(1, (k - 0.25) * 2);
      g.fillStyle = '#fff';
      for (const s of stars) {
        const yy = ((s.y * H + camY * 0.1) % H);
        g.globalAlpha = Math.min(1, (k - 0.25) * 2) * (0.5 + 0.5 * Math.sin(t * 2 + s.p));
        g.fillRect(s.x, H - yy, s.r, s.r);
      }
      g.globalAlpha = 1;
    }
    // distant skyline (parallax)
    g.fillStyle = `rgba(20,25,60,${0.35 * (1 - k)})`;
    for (let i = 0; i < 9; i++) {
      const bw = 50, bx = i * 48 - 10, bh = 60 + ((i * 37) % 70);
      const base = H * 0.82 + camY * 0.3;
      g.fillRect(bx, base - bh, bw - 6, bh + 200);
    }
  }

  function blockPath(x, y, w, h, hue, light = 55) {
    const grd = g.createLinearGradient(x, y, x, y + h);
    grd.addColorStop(0, `hsl(${hue},75%,${light + 10}%)`);
    grd.addColorStop(1, `hsl(${hue},70%,${light - 8}%)`);
    g.fillStyle = grd; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x, y, w, 3);
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x, y + h - 3, w, 3);
    // windows
    g.fillStyle = 'rgba(255,240,180,0.55)';
    const n = Math.floor(w / 22);
    for (let i = 0; i < n; i++) g.fillRect(x + 8 + i * 22, y + 10, 9, 12);
  }

  function render() {
    g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * scale * offX, 0);
    if (shake > 0) g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    sky();
    const s = state === 'title' ? 0 : sway();

    // ground
    g.fillStyle = '#1b2240';
    g.fillRect(-offX, sy(0), W + offX * 2, 400);

    // tower (sway grows with height — lean effect)
    const n = blocks ? blocks.length : 0;
    for (let i = 0; i < n; i++) {
      const b = blocks[i];
      const lean = i === 0 ? 0 : s * (i / Math.max(1, n - 1));
      const y = sy(b.y + BLOCK_H);
      if (y > H + 50 || y < -60) continue;
      blockPath(b.x + lean, y, b.w, BLOCK_H, b.hue);
    }

    // current block + rope
    if (current) {
      const bx = current.x, by = sy(current.y + BLOCK_H);
      if (!current.falling) {
        const px = W / 2, py = by - current.ropeLen;
        g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(px, py); g.lineTo(bx + current.w / 2, by); g.stroke();
        g.fillStyle = '#ffd24a'; g.beginPath(); g.arc(px, py, 6, 0, Math.PI * 2); g.fill();
        // drop guide
        g.fillStyle = 'rgba(255,255,255,0.08)';
        g.fillRect(bx, by + BLOCK_H, current.w, Math.max(0, sy(topY()) - by - BLOCK_H));
      }
      blockPath(bx, by, current.w, BLOCK_H, current.hue, 60);
    }

    for (const d of debris) {
      g.save(); g.globalAlpha = Math.min(1, d.life);
      g.translate(d.x + d.w / 2, sy(d.y + d.h / 2)); g.rotate(d.rot);
      blockPath(-d.w / 2, -d.h / 2, d.w, d.h, d.hue, 45);
      g.restore();
    }
    for (const p of particles) {
      g.globalAlpha = Math.max(0, p.life);
      g.fillStyle = `hsl(${p.hue},90%,70%)`; g.fillRect(p.x, sy(p.y), 5, 5);
    }
    g.globalAlpha = 1;

    if (flash > 0) { g.fillStyle = `rgba(255,255,255,${flash * 0.25})`; g.fillRect(-offX, 0, W + offX * 2, H); }

    // floaters
    g.textAlign = 'center';
    for (const f of floaters) {
      g.globalAlpha = Math.max(0, f.life);
      g.font = 'bold 26px system-ui, sans-serif';
      g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 4;
      g.strokeText(f.text, f.x, sy(f.y)); g.fillText(f.text, f.x, sy(f.y));
    }
    g.globalAlpha = 1;

    hud();
  }

  function text(str, x, y, size, color = '#fff', align = 'center') {
    g.font = `800 ${size}px system-ui, -apple-system, Segoe UI, sans-serif`;
    g.textAlign = align; g.lineWidth = Math.max(3, size / 7); g.strokeStyle = 'rgba(10,15,40,0.45)';
    g.strokeText(str, x, y); g.fillStyle = color; g.fillText(str, x, y);
  }

  function hud() {
    if (window.__cover) { text('SWAY STACK', W / 2, H * 0.14, 58, '#ffe27a'); return; }
    // mute button
    g.save();
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(muteBtn.x, muteBtn.y + muteBtn.r, muteBtn.r, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; const mx = muteBtn.x - 8, my = muteBtn.y + muteBtn.r;
    g.beginPath(); g.moveTo(mx, my - 4); g.lineTo(mx + 5, my - 4); g.lineTo(mx + 11, my - 9); g.lineTo(mx + 11, my + 9); g.lineTo(mx + 5, my + 4); g.lineTo(mx, my + 4); g.closePath(); g.fill();
    if (Sound.muted) { g.strokeStyle = '#ff5a5a'; g.lineWidth = 3; g.beginPath(); g.moveTo(mx - 3, my - 11); g.lineTo(mx + 17, my + 11); g.stroke(); }
    g.restore();

    if (state === 'play') {
      text(String(score), W / 2, 86, 64);
      if (combo >= 2) text('combo ' + combo, W / 2, 118, 18, '#ffe27a');
      if (score === 0 && !current.falling) text('TAP TO DROP', W / 2, H * 0.62, 24, 'rgba(255,255,255,0.9)');
    } else if (state === 'title' && window.__cover) {
      text('SWAY STACK', W / 2, H * 0.16, 58, '#ffe27a');
    } else if (state === 'title') {
      text('SWAY', W / 2, H * 0.24, 72, '#ffe27a');
      text('STACK', W / 2, H * 0.24 + 66, 72, '#fff');
      const pulse = 0.6 + 0.4 * Math.sin(t * 4);
      g.globalAlpha = pulse; text('TAP TO START', W / 2, H * 0.62, 28); g.globalAlpha = 1;
      text('Drop the swinging block. Line it up!', W / 2, H * 0.62 + 40, 16, 'rgba(255,255,255,0.85)');
      if (best > 0) text('BEST ' + best, W / 2, H * 0.62 + 78, 20, '#ffe27a');
    } else if (state === 'over') {
      g.fillStyle = 'rgba(8,10,30,0.45)'; g.fillRect(-offX, 0, W + offX * 2, H);
      text(String(score), W / 2, H * 0.3, 96);
      text(newBest ? 'NEW BEST!' : 'BEST ' + best, W / 2, H * 0.3 + 50, 26, '#ffe27a');
      if (overTimer > 0.6) { g.globalAlpha = 0.6 + 0.4 * Math.sin(t * 4); text('TAP TO RETRY', W / 2, H * 0.6, 28); g.globalAlpha = 1; }
    }
  }

  // ---------- Loop ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!paused && !Platform.adPlaying && !window.__cover) update(dt);
    render();
    requestAnimationFrame(frame);
  }
  reset(); state = 'title';
  if (/[?&]cover/.test(location.search)) {           // static scene for store artwork only
    for (let i = 1; i <= 16; i++) { const top = blocks[blocks.length - 1]; const w = Math.max(120, top.w - (i % 4 === 0 ? 8 : 0)); blocks.push({ x: W / 2 - w / 2 + Math.sin(i) * 6, w, y: blocks.length * BLOCK_H, hue: hueFor(i) }); }
    camTarget = camY = Math.max(0, topY() - H * 0.45); spawn(); t = 0.35; swayT = 2; current.x = W / 2 - current.w / 2 + 45; current.y = topY() + H * 0.12;
    window.__cover = true;
  }
  Platform.loadingStop();
  requestAnimationFrame(frame);

  // test hooks (harmless)
  window.__sway = { get state() { return state; }, get score() { return score; }, drop: () => onPress() };
})();
