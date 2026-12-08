// Moonlight Web — connection quality badge.
// Loaded BEFORE stream.js so it can observe the stream's RTCPeerConnection / WebSocket.
(function () {
  "use strict";

  // ---------- Hook connections ----------
  const peers = new Set();
  const sockets = new Set();

  const OrigPC = window.RTCPeerConnection;
  if (OrigPC) {
    const PatchedPC = function (...args) { const pc = new OrigPC(...args); peers.add(pc); return pc; };
    PatchedPC.prototype = OrigPC.prototype;
    Object.setPrototypeOf(PatchedPC, OrigPC);
    window.RTCPeerConnection = PatchedPC;
  }

  // WebSocket fallback: watch binary traffic for stalls and throughput.
  const wsStats = { bytes: 0, lastMsg: 0, maxGap: 0, msgs: 0 };
  const OrigWS = window.WebSocket;
  if (OrigWS) {
    const PatchedWS = function (...args) {
      const ws = new OrigWS(...args);
      sockets.add(ws);
      ws.addEventListener("message", (e) => {
        const now = performance.now();
        if (typeof e.data === "string") return;
        const size = e.data.byteLength ?? e.data.size ?? 0;
        if (wsStats.lastMsg) wsStats.maxGap = Math.max(wsStats.maxGap, now - wsStats.lastMsg);
        wsStats.lastMsg = now; wsStats.bytes += size; wsStats.msgs++;
      });
      ws.addEventListener("close", () => sockets.delete(ws));
      return ws;
    };
    PatchedWS.prototype = OrigWS.prototype;
    Object.setPrototypeOf(PatchedWS, OrigWS);
    for (const k of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
      try { Object.defineProperty(PatchedWS, k, { value: OrigWS[k], enumerable: true }); } catch {}
    }
    window.WebSocket = PatchedWS;
  }

  // ---------- Sampling ----------
  const INTERVAL = 1000;
  let prev = null;
  const history = []; // recent verdict scores for smoothing

  async function sampleWebRTC() {
    const pc = [...peers].find((p) => p.connectionState === "connected" || p.iceConnectionState === "connected" || p.iceConnectionState === "completed");
    if (!pc) return null;
    const report = await pc.getStats();
    let rtt = null, video = null, pairBytes = 0;
    report.forEach((s) => {
      if (s.type === "candidate-pair" && (s.nominated || s.selected) && s.state === "succeeded") {
        if (s.currentRoundTripTime != null) rtt = s.currentRoundTripTime * 1000;
        pairBytes = s.bytesReceived || pairBytes;
      }
      if (s.type === "inbound-rtp" && (s.kind === "video" || s.mediaType === "video")) video = s;
    });
    const now = performance.now();
    const cur = {
      t: now,
      recv: video?.packetsReceived || 0,
      lost: video?.packetsLost || 0,
      frames: video?.framesDecoded || 0,
      dropped: video?.framesDropped || 0,
      freezes: video?.freezeCount || 0,
      bytes: pairBytes || video?.bytesReceived || 0,
      jitter: video?.jitter != null ? video.jitter * 1000 : null,
    };
    let out = { transport: "WebRTC", rtt, jitter: cur.jitter };
    if (prev && prev.transport === "WebRTC") {
      const dt = (now - prev.t) / 1000;
      const dRecv = cur.recv - prev.recv, dLost = Math.max(0, cur.lost - prev.lost);
      out.loss = dRecv + dLost > 0 ? (dLost / (dRecv + dLost)) * 100 : 0;
      out.fps = (cur.frames - prev.frames) / dt;
      out.droppedPerSec = Math.max(0, cur.dropped - prev.dropped) / dt;
      out.freezes = Math.max(0, cur.freezes - prev.freezes);
      out.mbps = ((cur.bytes - prev.bytes) * 8) / dt / 1e6;
    }
    prev = { ...cur, transport: "WebRTC" };
    return out;
  }

  function sampleWebSocket() {
    const open = [...sockets].some((s) => s.readyState === 1);
    if (!open || !wsStats.msgs) return null;
    const now = performance.now();
    const out = { transport: "WebSocket" };
    if (prev && prev.transport === "WebSocket") {
      const dt = (now - prev.t) / 1000;
      out.mbps = ((wsStats.bytes - prev.bytes) * 8) / dt / 1e6;
    }
    out.stallMs = Math.max(wsStats.maxGap, now - wsStats.lastMsg);
    wsStats.maxGap = 0;
    prev = { t: now, bytes: wsStats.bytes, transport: "WebSocket" };
    return out;
  }

  // Score: 0 good, 1 fair, 2 poor. Returns reasons for anything not good.
  function judge(s) {
    const reasons = []; let score = 0;
    const bump = (lvl, why) => { score = Math.max(score, lvl); reasons.push(why); };
    if (s.rtt != null) {
      if (s.rtt > 120) bump(2, `high latency (${Math.round(s.rtt)} ms)`);
      else if (s.rtt > 60) bump(1, `latency ${Math.round(s.rtt)} ms`);
    }
    if (s.loss != null) {
      if (s.loss > 3) bump(2, `packet loss ${s.loss.toFixed(1)}%`);
      else if (s.loss > 0.8) bump(1, `packet loss ${s.loss.toFixed(1)}%`);
    }
    if (s.jitter != null && s.jitter > 30) bump(s.jitter > 60 ? 2 : 1, `jitter ${Math.round(s.jitter)} ms`);
    if (s.freezes) bump(2, "video froze");
    if (s.droppedPerSec != null && s.droppedPerSec > 5) bump(1, `${Math.round(s.droppedPerSec)} dropped frames/s`);
    if (s.stallMs != null) {
      if (s.stallMs > 400) bump(2, `stream stalled ${Math.round(s.stallMs)} ms`);
      else if (s.stallMs > 150) bump(1, `hiccup ${Math.round(s.stallMs)} ms`);
    }
    return { score, reasons };
  }

  // ---------- UI ----------
  const LS_MIN = "mlx-netbadge-min";
  const coarse = matchMedia("(pointer: coarse)").matches;
  let minimized = coarse; // collapsed to one line on phones/tablets unless the user expands it
  try { const v = localStorage.getItem(LS_MIN); if (v != null) minimized = v === "1"; } catch {}

  const badge = document.createElement("div");
  badge.id = "mlx-net";
  badge.className = "waiting";
  badge.title = "Connection quality (click to expand/collapse)";
  badge.innerHTML = `<span class="mlx-net-dot"></span><span class="mlx-net-text">Connecting…</span><div class="mlx-net-detail"></div>`;
  badge.classList.toggle("min", minimized);
  badge.addEventListener("click", (e) => {
    e.stopPropagation();
    minimized = !minimized;
    badge.classList.toggle("min", minimized);
    try { localStorage.setItem(LS_MIN, minimized ? "1" : "0"); } catch {}
  });

  const alertBox = document.createElement("div");
  alertBox.id = "mlx-net-alert";
  alertBox.title = "Tap to dismiss";
  alertBox.addEventListener("click", (e) => { e.stopPropagation(); alertBox.classList.remove("show"); });
  for (const t of ["pointerdown", "mousedown", "touchstart"]) alertBox.addEventListener(t, (e) => e.stopPropagation());

  let lastAlert = 0, poorStreak = 0;
  function showAlert(text) {
    const now = Date.now();
    if (now - lastAlert < 20000) return; // at most every 20s
    lastAlert = now;
    alertBox.innerHTML = `<b>Network is causing lag</b><span>${text}</span><small>Lower the bitrate or resolution in Settings, or use a wired or 5 GHz connection.</small>`;
    alertBox.classList.add("show");
    clearTimeout(showAlert.t);
    showAlert.t = setTimeout(() => alertBox.classList.remove("show"), 6000);
  }

  const LABEL = ["Good", "Fair", "Poor"];
  const CLS = ["good", "fair", "poor"];
  const fmt = (v, unit, d = 0) => (v == null || !isFinite(v) ? "–" : v.toFixed(d) + unit);

  async function tick() {
    let s = null;
    try { s = (await sampleWebRTC()) || sampleWebSocket(); } catch {}
    if (!s) return;
    const { score, reasons } = judge(s);
    history.push(score); if (history.length > 4) history.shift();
    // smooth: show the worst of the last 2 samples so it doesn't flicker
    const shown = Math.max(...history.slice(-2));

    badge.className = CLS[shown] + (minimized ? " min" : "");
    const main = s.rtt != null ? `${Math.round(s.rtt)} ms` : s.mbps != null ? `${s.mbps.toFixed(1)} Mbps` : "";
    badge.querySelector(".mlx-net-text").textContent = `${LABEL[shown]}${main ? " · " + main : ""}`;
    badge.querySelector(".mlx-net-detail").innerHTML = [
      ["Connection", s.transport],
      ["Latency", fmt(s.rtt, " ms")],
      ["Packet loss", fmt(s.loss, "%", 1)],
      ["Jitter", fmt(s.jitter, " ms")],
      ["Frame rate", fmt(s.fps, " fps")],
      ["Data rate", fmt(s.mbps, " Mbps", 1)],
      s.stallMs != null ? ["Longest gap", fmt(s.stallMs, " ms")] : null,
      reasons.length ? ["Issue", reasons.join(", ")] : null,
    ].filter(Boolean).map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("");

    poorStreak = score === 2 ? poorStreak + 1 : 0;
    if (poorStreak >= 2) showAlert(reasons.join(" · "));
  }

  function mount() {
    document.body.appendChild(badge);
    document.body.appendChild(alertBox);
    setInterval(tick, INTERVAL);
  }
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
})();
