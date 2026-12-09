// Moonlight Web — runtime fixes. Loaded FIRST in <head>, before the app's stream.js.
//  1. Harmless browser refusals (pointer lock, fullscreen, autoplay, ResizeObserver…) are logged
//     to the console instead of popping up as red "error" notifications.
//  2. A failed pointer lock no longer leaves the mouse stuck in "relative" mode.
//  3. Identical notifications are merged ("×3") and at most 3 are shown at once.
(function () {
  "use strict";

  // ---------- 0. WebSocket video on Safari ----------
  // The app's first WebSocket video pipeline decodes in a worker and transfers the resulting
  // MediaStreamTrack back to the page. Safari has VideoTrackGenerator in workers but can't transfer
  // tracks (DataCloneError -> "null" popup, no video). stream.js is patched to skip that pipeline
  // when this flag is set, so it falls back to VideoDecoder + canvas on the page.
  window.mlxNoWorkerTrack = (function () {
    try {
      if (/Apple/.test(navigator.vendor || "")) return true;
      const c = document.createElement("canvas");
      if (!c.captureStream) return true;
      const t = c.captureStream().getVideoTracks()[0];
      if (!t) return true;
      const ch = new MessageChannel();
      ch.port1.postMessage(t, [t]);
      ch.port1.close(); ch.port2.close();
      return false;
    } catch (e) { return true; }
  })();

  // ---------- 1. filter benign errors ----------
  const BENIGN = [
    /pointer ?lock/i, /WrongDocumentError/, /requestPointerLock/i,
    /fullscreen/i, /Permissions check failed/i,
    /The user has exited the lock/i, /The request was denied/i,
    /play\(\) (request|failed)/i, /interrupted by a (call to pause|new load)/i, /NotAllowedError/,
    /ResizeObserver loop/i, /keyboard\.lock|Keyboard ?lock/i,
    /AbortError/,
  ];
  const text = (x) => {
    if (x == null) return String(x);
    if (typeof x === "string") return x;
    return `${x.name || ""}: ${x.message || ""} ${x}`;
  };
  const isBenign = (s) => BENIGN.some((re) => re.test(s));
  // the same error repeated within 10 s (e.g. once per network packet) only pops up once
  const recent = new Map();
  const isRepeat = (s) => {
    const now = Date.now(), t = recent.get(s);
    recent.set(s, now);
    if (recent.size > 50) recent.delete(recent.keys().next().value);
    return t != null && now - t < 10000;
  };

  window.addEventListener("unhandledrejection", (e) => {
    const s = text(e.reason);
    if (isBenign(s) || isRepeat(s)) {
      console.warn("[mlx] ignored:", s);
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  });
  window.addEventListener("error", (e) => {
    const s = e.error ? text(e.error) : String(e.message || "");
    // errors with no message at all (cross-origin "Script error.", null) are useless as popups
    if (isBenign(s) || isRepeat(s) || !s || s === "null" || s === "undefined" || /^Script error\.?$/.test(s)) {
      console.warn("[mlx] ignored:", s || e);
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  });

  // ---------- 2. safe pointer lock ----------
  const P = Element.prototype;
  const origLock = P.requestPointerLock;
  let lastFailHint = 0;
  function lockFailed(err) {
    console.warn("[mlx] pointer lock refused:", err && (err.name + ": " + err.message));
    // The app switched to relative mouse before asking; tell it the lock is not active so it switches back.
    if (!document.pointerLockElement) {
      setTimeout(() => document.dispatchEvent(new Event("pointerlockchange")), 0);
    }
    const now = Date.now();
    if (now - lastFailHint > 4000) {
      lastFailHint = now;
      window.dispatchEvent(new CustomEvent("mlx-hint", {
        detail: matchMedia("(pointer: coarse)").matches
          ? "Mouse lock needs a mouse or trackpad connected"
          : "Couldn't lock the mouse — click the stream once, then try again",
      }));
    }
  }
  if (typeof origLock === "function") {
    P.requestPointerLock = function (opts) {
      const el = this;
      let p;
      try { p = origLock.apply(el, arguments); } catch (e) { lockFailed(e); return Promise.resolve(); }
      if (!p || typeof p.then !== "function") return p; // older browsers: no promise
      return p.catch((e) => {
        // "unadjustedMovement" isn't supported everywhere: retry plain
        if (opts && e && e.name === "NotSupportedError") {
          try {
            const q = origLock.call(el);
            if (q && typeof q.then === "function") return q.catch(lockFailed);
            return;
          } catch (e2) { lockFailed(e2); return; }
        }
        lockFailed(e);
      });
    };
  }

  // ---------- 2b. scrolling ----------
  // The app forwarded every browser wheel/touch delta as-is: raw pixels (Windows wants 120 units per
  // notch), both axes at once (a slightly diagonal swipe also scrolled sideways), one message per event,
  // and no fling on touch. This engine scales to what you see, locks each gesture to one axis, sends
  // once per frame, adds iOS-like momentum to two-finger swipes, and offers a "steps" style for apps
  // that don't handle smooth (sub-notch) scrolling well.
  const coarseDev = matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 1;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const scroll = window.mlxScroll = {
    speed: lsGet("mlx-scroll-speed", 1),        // 0.5 slow, 1 normal, 2 fast
    reverse: lsGet("mlx-scroll-reverse", false),
    style: lsGet("mlx-scroll-style", "smooth"), // smooth | steps
    set(k, v) { this[k] = v; try { localStorage.setItem("mlx-scroll-" + k, JSON.stringify(v)); } catch {} newGesture(); },
  };
  const UNITS_PER_PX = 1.2; // a remote browser scrolls ~100px per 120-unit notch
  let ratioCache = { t: 0, v: 1.6 };
  function viewRatio() { // remote pixels per local CSS pixel (the stream is shown scaled on an iPad)
    const now = performance.now();
    if (now - ratioCache.t < 1000) return ratioCache.v;
    ratioCache.t = now;
    const v = document.querySelector("video");
    const r = v && v.getBoundingClientRect();
    if (v && v.videoWidth && r.width && r.height) {
      const shown = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
      if (shown > 0) ratioCache.v = Math.min(4, Math.max(0.75, 1 / shown));
    }
    return ratioCache.v;
  }
  const eng = { send: null, kind: "", lastT: 0, gx: 0, gy: 0, axis: null, bx: 0, by: 0, sx: 0, sy: 0, raf: 0, mom: 0, samples: [] };
  function newGesture() { eng.gx = eng.gy = 0; eng.axis = null; eng.sx = eng.sy = 0; eng.samples = []; }
  function stopMomentum() { if (eng.mom) { cancelAnimationFrame(eng.mom); eng.mom = 0; } }
  function flush() {
    eng.raf = 0;
    let x = eng.bx, y = eng.by;
    eng.bx = eng.by = 0;
    if (scroll.style === "steps") { // whole notches only, rounded toward zero so it never jumps early
      eng.sx += x; eng.sy += y;
      x = Math.trunc(eng.sx / 120) * 120; y = Math.trunc(eng.sy / 120) * 120;
      eng.sx -= x; eng.sy -= y;
    }
    x = Math.max(-3600, Math.min(3600, x)); y = Math.max(-3600, Math.min(3600, y));
    if ((x || y) && eng.send) { try { eng.send(x, y); } catch {} }
  }
  // dx/dy in wheel units, app convention (+y = scroll up)
  function feed(dx, dy, send, kind) {
    const now = performance.now();
    stopMomentum();
    if (now - eng.lastT > 180 || kind !== eng.kind) newGesture();
    eng.lastT = now; eng.kind = kind; eng.send = send;
    if (scroll.reverse) { dx = -dx; dy = -dy; }
    eng.gx += dx; eng.gy += dy;
    if (!eng.axis) { // wait until the direction is clear, then lock to it (vertical wins ties)
      const ax = Math.abs(eng.gx), ay = Math.abs(eng.gy);
      if (ax + ay < 6) return;
      eng.axis = ax > ay * 1.5 ? "x" : "y";
      dx = eng.gx; dy = eng.gy;
    }
    if (eng.axis === "x") dy = 0; else dx = 0;
    eng.bx += dx; eng.by += dy;
    if (kind === "touch") {
      eng.samples.push([now, dx, dy]);
      while (eng.samples.length && now - eng.samples[0][0] > 100) eng.samples.shift();
    }
    if (!eng.raf) eng.raf = requestAnimationFrame(flush);
  }
  function fling() { // two fingers lifted while moving: keep going and ease out like iOS
    const now = performance.now();
    if (eng.kind !== "touch" || now - eng.lastT > 60) return;
    const s = eng.samples.filter((p) => now - p[0] <= 100);
    if (s.length < 2) return;
    const span = Math.max(16, now - s[0][0]);
    let vx = s.reduce((a, p) => a + p[1], 0) / span, vy = s.reduce((a, p) => a + p[2], 0) / span; // units per ms
    if (Math.hypot(vx, vy) < 0.3) return;
    let last = now;
    const tick = (t) => {
      const dt = Math.min(50, Math.max(0, t - last)); last = t;
      eng.bx += vx * dt; eng.by += vy * dt;
      const k = Math.pow(0.9965, dt); vx *= k; vy *= k;
      if (eng.raf) { cancelAnimationFrame(eng.raf); }
      flush();
      eng.mom = Math.hypot(vx, vy) < 0.1 ? 0 : requestAnimationFrame(tick);
    };
    eng.samples = [];
    eng.mom = requestAnimationFrame(tick);
  }
  document.addEventListener("touchstart", stopMomentum, { capture: true, passive: true });
  document.addEventListener("touchend", (e) => { if (e.touches.length < 2) fling(); }, { capture: true, passive: true });
  document.addEventListener("touchcancel", () => { eng.samples = []; }, { capture: true, passive: true });

  function wheelScale(e) {
    const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1; // lines / pages -> pixels
    // desktop wheels: ~100px per notch -> 120 units. Touch-device trackpads: follow the fingers on screen.
    const base = e.deltaMode === 0 && coarseDev ? UNITS_PER_PX * viewRatio() : UNITS_PER_PX;
    return unit * base * scroll.speed;
  }
  window.mlxWheel = (e, send) => { const k = wheelScale(e); feed(e.deltaX * k, -e.deltaY * k, send, "wheel"); };
  // two fingers dragged on the screen; dx/dy are CSS pixels already in the app's sign convention
  window.mlxTouchScroll = (dx, dy, send) => { const k = UNITS_PER_PX * viewRatio() * scroll.speed; feed(dx * k, dy * k, send, "touch"); };
  // older hooks (kept so a cached stream.js still works)
  window.mlxWheelDelta = (e) => { const k = wheelScale(e) * (scroll.reverse ? -1 : 1); return [e.deltaX * k, -e.deltaY * k]; };
  window.mlxTouchScrollScale = () => UNITS_PER_PX * viewRatio() * scroll.speed * (scroll.reverse ? -1 : 1);
  // Safari: stop trackpad pinch / two-finger gestures from zooming the page instead of reaching the stream
  for (const t of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });

  // ---------- 3. tidy notifications ----------
  // The app re-uses <li> elements by position, so never remove them: only hide.
  const MAX = 3;
  const coarse = matchMedia("(pointer: coarse)").matches;
  // tapping a notification dismisses it (by message, since the <li> gets reused for the next one)
  const dismissed = new Map();
  const isDismissed = (msg) => { const t = dismissed.get(msg); return t != null && Date.now() - t < 12000; };
  function tidy(list) {
    const items = [...list.children];
    const last = new Map(), count = new Map();
    for (const li of items) {
      const msg = li.textContent.trim();
      if (!msg) continue;
      last.set(msg, li); count.set(msg, (count.get(msg) || 0) + 1);
    }
    const shown = [];
    for (const li of items) {
      const msg = li.textContent.trim();
      // "hold ESC to exit fullscreen" means nothing on a tablet/phone
      const keep = msg && last.get(msg) === li && !isDismissed(msg) && !(coarse && /hold ESC/i.test(msg));
      li.classList.toggle("mlx-dup", !keep);
      if (keep) { shown.push(li); const n = count.get(msg); if (n > 1) li.setAttribute("data-count", "×" + n); else li.removeAttribute("data-count"); }
    }
    shown.forEach((li, i) => li.classList.toggle("mlx-dup", i < shown.length - MAX));
  }
  function watch() {
    const list = document.querySelector(".notification-list");
    if (!list) return false;
    new MutationObserver(() => tidy(list)).observe(list, { childList: true, subtree: true, characterData: true });
    list.addEventListener("click", (e) => {
      const li = e.target.closest("li, .notification-element");
      if (!li || !list.contains(li)) return;
      e.stopPropagation();
      dismissed.set(li.textContent.trim(), Date.now());
      tidy(list);
    });
    for (const t of ["pointerdown", "mousedown", "touchstart", "pointerup", "mouseup", "touchend"]) list.addEventListener(t, (e) => e.stopPropagation());
    return true;
  }
  function start() { if (!watch()) { const mo = new MutationObserver(() => { if (watch()) mo.disconnect(); }); mo.observe(document.body, { childList: true, subtree: true }); } }
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
