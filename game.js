(() => {
  "use strict";

  const HATCH_MS = 5000;
  const PLAYER_SPEED = 320; // px/s
  const PLAYER_ARRIVE_PX = 8;
  const PLAYER_LAY_MS = 260;
  const EGG_APPEAR_MS = 220;

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d", { alpha: false });

  const oddCounterEl = document.getElementById("oddCounter");
  const rotateHintEl = document.getElementById("rotateHint");

  /** @type {{x:number,y:number,bornAt:number,laidAt:number,size:number,shade:number}[]} */
  const eggs = [];
  /** @type {{x:number,y:number,vx:number,size:number,phase:number,shade:number,nextChirpAt:number}[]} */
  const chicks = [];

  const player = {
    x: 0,
    y: 0,
    size: 26,
    phase: Math.random() * Math.PI * 2,
    face: 1,
    layUntil: 0,
    nextChirpAt: 0,
    /** @type {{x:number,y:number}[]} */
    targets: [],
    seeded: false,
  };

  let eggLays = 0;

  let viewW = 0;
  let viewH = 0;
  let dpr = 1;

  // A single “flock chirp” synth (iOS-friendly: starts after first user gesture).
  /** @type {AudioContext | null} */
  let audioCtx = null;
  /** @type {GainNode | null} */
  let masterGain = null;
  /** @type {DynamicsCompressorNode | null} */
  let compressor = null;
  let soundOn = true;
  let chirpCursor = 0;

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function nowMs() {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }

  function updateOddCounter() {
    const value = eggLays === 0 ? 1 : eggLays * 2 - 1;
    oddCounterEl.textContent = String(value);
  }

  async function ensureAudio() {
    if (audioCtx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = new Ctx();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.0;

    compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -22;
    compressor.knee.value = 24;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.01;
    compressor.release.value = 0.12;

    masterGain.connect(compressor);
    compressor.connect(audioCtx.destination);
  }

  async function resumeAudioIfNeeded() {
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") {
      try {
        await audioCtx.resume();
      } catch {
        // ignore
      }
    }
  }

  function chirp(time, baseHz, volume) {
    if (!audioCtx || !masterGain) return;

    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = "triangle";
    o.frequency.setValueAtTime(baseHz, time);
    o.frequency.exponentialRampToValueAtTime(baseHz * 1.35, time + 0.06);

    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(volume, time + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.10);

    o.connect(g);
    g.connect(masterGain);

    o.start(time);
    o.stop(time + 0.12);
  }

  function scheduleChirpsForBird(bird, t) {
    if (!audioCtx || !masterGain) return;
    if (typeof bird.nextChirpAt !== "number") {
      bird.nextChirpAt = t + 0.2 + Math.random() * 0.8;
    }

    if (t < bird.nextChirpAt) return;

    const size = typeof bird.size === "number" ? bird.size : 22;
    const pitch = clamp((size - 16) / 18, 0, 1);
    const baseHz = 820 + pitch * 420 + (Math.random() - 0.5) * 90;
    const volume = 0.007 + Math.random() * 0.008;
    chirp(t, baseHz, volume);

    const gap = 0.65 + Math.random() * 1.05; // secs
    bird.nextChirpAt = t + gap;
    return true;
  }

  function updateAudio(tMs) {
    if (!soundOn || !audioCtx || !masterGain) return;

    // Fade in/out smoothly.
    const birdCount = chicks.length + 1;
    const target = birdCount > 0 ? 0.85 : 0.0;
    const current = masterGain.gain.value;
    masterGain.gain.value = current + (target - current) * 0.05;

    const t = audioCtx.currentTime;

    // Per-chick chirps (polyphonic). Cap per frame to keep CPU stable.
    const cap = Math.min(40, Math.max(8, Math.floor(birdCount * 0.35)));
    let scheduled = 0;

    // Schedule hatched chicks with a rotating window so all birds get a chance.
    if (chicks.length > 0) {
      const start = chirpCursor % chicks.length;
      for (let k = 0; k < chicks.length && scheduled < cap; k++) {
        const i = (start + k) % chicks.length;
        if (scheduleChirpsForBird(chicks[i], t)) scheduled += 1;
      }
      chirpCursor = (start + cap) % chicks.length;
    }

    // Also let the player chirp.
    if (scheduled < cap) scheduleChirpsForBird(player, t);
  }

  function fit() {
    const rect = canvas.getBoundingClientRect();
    viewW = Math.max(1, Math.floor(rect.width));
    viewH = Math.max(1, Math.floor(rect.height));

    dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Landscape hint (do not hard-lock; just prompt).
    const isPortrait = viewH > viewW;
    rotateHintEl.hidden = !isPortrait;

    if (!player.seeded) {
      player.x = viewW * 0.7;
      player.y = viewH * 0.72;
      player.seeded = true;
    } else {
      player.x = clamp(player.x, 0, viewW);
      player.y = clamp(player.y, 0, viewH);
    }
  }

  function worldFromClient(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: clamp(clientX - rect.left, 0, rect.width),
      y: clamp(clientY - rect.top, 0, rect.height),
    };
  }

  function spawnEgg(x, y) {
    const t = nowMs();
    const size = 18 + Math.random() * 10;
    eggs.push({
      x,
      y,
      bornAt: t,
      laidAt: t,
      size,
      shade: 0.85 + Math.random() * 0.12,
    });
  }

  function hatchEgg(egg) {
    const speed = 36 + Math.random() * 22; // px/s (world units)
    chicks.push({
      x: egg.x,
      y: egg.y,
      vx: -speed,
      size: 16 + Math.random() * 10,
      phase: Math.random() * Math.PI * 2,
      shade: 0.95 + Math.random() * 0.05,
      nextChirpAt: (audioCtx ? audioCtx.currentTime : 0) + 0.2 + Math.random() * 0.9,
    });
  }

  function drawBackground() {
    ctx.fillStyle = "#cfefff";
    ctx.fillRect(0, 0, viewW, viewH);

    // Simple ground band near bottom for depth.
    const groundH = Math.max(120, Math.floor(viewH * 0.22));
    ctx.fillStyle = "#a7e3a1";
    ctx.fillRect(0, viewH - groundH, viewW, groundH);

    // A couple of soft hills (cheap).
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = "#7fd48a";
    ctx.beginPath();
    ctx.ellipse(viewW * 0.2, viewH - groundH * 0.65, viewW * 0.22, groundH * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(viewW * 0.55, viewH - groundH * 0.55, viewW * 0.28, groundH * 0.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawEgg(e, tMs) {
    const age = tMs - e.bornAt;
    const p = clamp(age / HATCH_MS, 0, 1);

    const appear = clamp((tMs - e.laidAt) / EGG_APPEAR_MS, 0, 1);
    const appearEase = 1 - Math.pow(1 - appear, 3);
    const scale = 0.2 + appearEase * 0.8;

    const wobble = Math.sin((age / 140) % (Math.PI * 2)) * (p > 0.72 ? 2 : 0);
    const x = e.x + wobble;
    const y = e.y;

    // Shadow
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.ellipse(x, y + e.size * 0.8, e.size * 0.65 * scale, e.size * 0.22 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Egg body
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(wobble * 0.02);
    ctx.scale(scale, scale);
    ctx.fillStyle = `rgba(255,255,255,${e.shade})`;
    ctx.strokeStyle = "rgba(0,0,0,0.12)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, e.size * 0.65, e.size * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Hatch hint
    if (p > 0.6) {
      ctx.globalAlpha = (p - 0.6) / 0.4;
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y + e.size * 0.05, e.size * 0.35, 0.2 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  function drawChickAt(x, y, size, shade, tMs, phase, face, extraY) {
    const bob = Math.sin((tMs / 120) + phase) * 2;
    const yy = y + bob + extraY;

    ctx.save();
    ctx.translate(x, yy);
    ctx.scale(face, 1);

    // Shadow
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.ellipse(0, size * 0.9, size * 0.7, size * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Body
    ctx.fillStyle = `rgba(255, 232, 92, ${shade})`;
    ctx.strokeStyle = "rgba(0,0,0,0.12)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 0.85, size * 0.75, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Head
    ctx.beginPath();
    ctx.ellipse(size * 0.55, -size * 0.25, size * 0.55, size * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Eye
    ctx.fillStyle = "rgba(0,0,0,0.7)";
    ctx.beginPath();
    ctx.arc(size * 0.72, -size * 0.32, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Beak (facing left in local coords after scale)
    ctx.fillStyle = "rgba(255, 150, 0, 0.95)";
    ctx.beginPath();
    ctx.moveTo(-size * 0.1, -size * 0.2);
    ctx.lineTo(-size * 0.55, -size * 0.05);
    ctx.lineTo(-size * 0.1, size * 0.05);
    ctx.closePath();
    ctx.fill();

    // Feet
    ctx.strokeStyle = "rgba(190, 90, 0, 0.8)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-size * 0.1, size * 0.65);
    ctx.lineTo(-size * 0.25, size * 0.9);
    ctx.moveTo(size * 0.25, size * 0.65);
    ctx.lineTo(size * 0.1, size * 0.9);
    ctx.stroke();

    ctx.restore();
  }

  function updatePlayer(dt, tMs) {
    if (!player.seeded) return;

    if (player.targets.length > 0) {
      const target = player.targets[0];
      const dx = target.x - player.x;
      const dy = target.y - player.y;
      const dist = Math.hypot(dx, dy);

      if (dist <= PLAYER_ARRIVE_PX) {
        player.x = target.x;
        player.y = target.y;
        player.targets.shift();

        player.layUntil = tMs + PLAYER_LAY_MS;
        spawnEgg(player.x, player.y + player.size * 0.55);
        eggLays += 1;
        updateOddCounter();
      } else {
        const step = Math.min(dist, PLAYER_SPEED * dt);
        player.x += (dx / dist) * step;
        player.y += (dy / dist) * step;
        player.face = dx >= 0 ? 1 : -1;
      }
    }
  }

  let lastT = nowMs();
  function frame() {
    const t = nowMs();
    const dt = clamp((t - lastT) / 1000, 0, 0.05);
    lastT = t;

    // Hatch eggs
    for (let i = eggs.length - 1; i >= 0; i--) {
      const e = eggs[i];
      if (t - e.bornAt >= HATCH_MS) {
        eggs.splice(i, 1);
        hatchEgg(e);
      }
    }

    // Move chicks; remove when out of screen
    for (let i = chicks.length - 1; i >= 0; i--) {
      const c = chicks[i];
      c.x += c.vx * dt;
      if (c.x < -c.size * 2) chicks.splice(i, 1);
    }

    updatePlayer(dt, t);

    drawBackground();

    // Draw order: eggs behind chicks, feels nicer.
    for (let i = 0; i < eggs.length; i++) drawEgg(eggs[i], t);
    for (let i = 0; i < chicks.length; i++) {
      const c = chicks[i];
      drawChickAt(c.x, c.y, c.size, c.shade, t, c.phase, -1, 0);
    }

    const layP = clamp((player.layUntil - t) / PLAYER_LAY_MS, 0, 1);
    const squat = layP > 0 ? (1 - layP) * 4 : 0;
    drawChickAt(player.x, player.y, player.size, 1, t, player.phase, player.face, squat);

    updateAudio(t);

    requestAnimationFrame(frame);
  }

  function onPointer(ev) {
    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();

    const point = ev.touches && ev.touches.length ? ev.touches[0] : ev;
    const p = worldFromClient(point.clientX, point.clientY);

    player.targets.push({ x: p.x, y: p.y });

    // iOS: user gesture needed for audio.
    ensureAudio().then(() => resumeAudioIfNeeded());
  }

  function bindInputs() {
    if (window.PointerEvent) {
      canvas.addEventListener("pointerdown", onPointer, { passive: false });
      return;
    }
    canvas.addEventListener("touchstart", onPointer, { passive: false });
    canvas.addEventListener("mousedown", onPointer);
  }

  window.addEventListener("resize", fit);
  window.addEventListener("orientationchange", () => {
    // Safari iOS sometimes reports stale viewport size briefly.
    setTimeout(fit, 50);
    setTimeout(fit, 250);
  });

  fit();
  bindInputs();
  updateOddCounter();
  requestAnimationFrame(frame);
})();
