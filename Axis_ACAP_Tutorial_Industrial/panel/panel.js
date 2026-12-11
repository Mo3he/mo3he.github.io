// A machine's control panel, drawn on a canvas, for a camera to look at: a
// stack light tower, a pressure gauge, pilot lights, buttons, an emergency
// stop and a 7-segment display, on a light gray cabinet door.
//
//   Panel.draw(canvas, state)   draws it, the size of the canvas
//
// state (any left out take the defaults in Panel.defaults):
//   show     light, gauge or both: the stack light, the gauge, or both
//   light    the lit lamp: red, amber, green or off
//   blink    flashes a second, 0 for steady
//   gauge    the needle, 0 to 100 on a scale of 0 to 10 bar; -5 to 105 goes past the ends
//   display  up to 4 characters on the 7-segment display: digits, "-", "."
//   panel    the cabinet's color; unlit (0 to 1) how much color an unlit lens shows
//   glare    0 to 1, a reflection on the gauge's glass
//   flicker  flashes a second of lit LEDs, 0 for none
//   tilt     degrees, as a camera mounted slightly crooked sees the panel
//
// The same file draws the learners' panel page and the test screen in front
// of our test camera, so what the lessons show is what is tested.
(function () {
  let g, state;
  const defaults = {show: "both", light: "green", blink: 0, gauge: 50, display: "", panel: "#b9bdb8", unlit: 0.12,
                    glare: 0, flicker: 0, tilt: 0};

  // Each lamp's lit color. Unlit, a tinted lens: dim but visible, as on a real
  // stack light; `unlit` (0 to 1) is how much of its color shows.
  const LAMPS = [["red", [255, 30, 20]], ["amber", [255, 165, 0]], ["green", [30, 225, 40]]];
  const rgb = (c, k = 1) => `rgb(${c.map((v) => Math.round(Math.min(255, v * k))).join(",")})`;
  const now = () => Date.now() / 1000;
  // LED flicker (flicker=Hz): lit lamps dim for half of each period, as a cheap
  // LED driver or a camera's shutter against mains light can make them look.
  const flickerDim = () => (state.flicker > 0 && (now() * state.flicker) % 1 >= 0.5 ? 0.35 : 1);

  function roundRect(x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  // A cylinder seen from the side: darker at the edges, a highlight left of center.
  function cylinder(x, y, w, h, color, k) {
    const grad = g.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, rgb(color, k * 0.55)); grad.addColorStop(0.3, rgb(color, k * 1.05));
    grad.addColorStop(0.55, rgb(color, k)); grad.addColorStop(1, rgb(color, k * 0.45));
    g.fillStyle = grad; g.fillRect(x, y, w, h);
  }

  function panel(w, h) {
    // A cabinet door: light gray (RAL 7035), a little lighter at the top, with screws.
    const grad = g.createLinearGradient(0, 0, 0, h);
    const base = state.panel;
    grad.addColorStop(0, base); grad.addColorStop(1, shade(base, 0.9));
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.strokeStyle = shade(base, 0.75); g.lineWidth = Math.max(2, h * 0.004);
    g.strokeRect(h * 0.02, h * 0.02, w - h * 0.04, h - h * 0.04);
    for (const [x, y] of [[0.04, 0.05], [0.96, 0.05], [0.04, 0.95], [0.96, 0.95]]) {
      const r = h * 0.012;
      g.fillStyle = shade(base, 0.7); g.beginPath(); g.arc(x * w, y * h, r, 0, 2 * Math.PI); g.fill();
      g.strokeStyle = shade(base, 0.45); g.lineWidth = r * 0.3;
      g.beginPath(); g.moveTo(x * w - r * 0.7, y * h); g.lineTo(x * w + r * 0.7, y * h); g.stroke();
    }
    // The nameplate.
    const pw = h * 0.5, ph = h * 0.07, px = (w - pw) / 2, py = h * 0.045;
    g.fillStyle = "#1d1f22"; roundRect(px, py, pw, ph, ph * 0.12); g.fill();
    g.fillStyle = "#e8e8e8"; g.font = `bold ${ph * 0.5}px sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("LINE 2   FILLER", w / 2, py + ph / 2);
  }

  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    return rgb([(n >> 16) & 255, (n >> 8) & 255, n & 255], k);
  }

  function tower(cx, top, bottom) {
    // A stack light: three round lens segments, top to bottom red, amber, green,
    // between a cap and a base, on a pole.
    const segH = (bottom - top) * 0.2, segW = segH * 0.95, x = cx - segW / 2;
    let y = top;
    g.fillStyle = "#2b2d30"; roundRect(x + segW * 0.08, y, segW * 0.84, segH * 0.35, segH * 0.15); g.fill();  // cap
    y += segH * 0.3;
    for (const [name, color] of LAMPS) {
      // blink: flashes per second; the lamp is lit for the first half of each.
      const lit = state.light === name && (!state.blink || (now() * state.blink) % 1 < 0.5);
      const k = lit ? flickerDim() : state.unlit;
      if (lit) { g.save(); g.shadowColor = rgb(color); g.shadowBlur = segW * 0.25; }
      // Unlit, the lens is tinted plastic in the room's light: its color at
      // `unlit` strength over a pale gray, as the frosted lens scatters light.
      const frosted = color.map((v) => v * state.unlit + 45 * (1 - state.unlit));
      cylinder(x, y, segW, segH, lit ? color : frosted, lit ? k : 1);
      if (lit) g.restore();
      // The lens's ribs, and the ring between segments.
      g.strokeStyle = "rgba(0,0,0,0.12)"; g.lineWidth = segW * 0.01;
      for (let i = 1; i < 8; i++) { g.beginPath(); g.moveTo(x + segW * i / 8, y); g.lineTo(x + segW * i / 8, y + segH); g.stroke(); }
      g.fillStyle = "#3a3c40"; g.fillRect(x - segW * 0.02, y + segH - segH * 0.04, segW * 1.04, segH * 0.08);
      y += segH;
    }
    cylinder(x - segW * 0.04, y, segW * 1.08, segH * 0.55, [45, 47, 50], 1);  // base
    y += segH * 0.55;
    cylinder(cx - segW * 0.12, y, segW * 0.24, bottom - y + segH * 0.9, [150, 152, 155], 1);  // pole
    g.fillStyle = "#55585c"; g.fillRect(cx - segW * 0.45, bottom + segH * 0.85, segW * 0.9, segH * 0.12);  // bracket
  }

  function gauge(cx, cy, R) {
    // A pressure gauge: a dark metal bezel, a white face, 0 to 10 bar over 270
    // degrees from bottom left, clockwise. The `gauge` state is the needle's
    // place on the scale, 0 to 100, so 50 is 5 bar.
    const r = R * 0.86;  // the face
    const bezel = g.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    bezel.addColorStop(0, "#6d7176"); bezel.addColorStop(0.5, "#2c2f33"); bezel.addColorStop(1, "#56595e");
    g.fillStyle = bezel; g.beginPath(); g.arc(cx, cy, R, 0, 2 * Math.PI); g.fill();
    g.fillStyle = "#f6f6f2"; g.beginPath(); g.arc(cx, cy, r, 0, 2 * Math.PI); g.fill();
    const angle = (v) => (135 + 270 * v / 100) * Math.PI / 180;
    // The red zone, 8 to 10 bar, at the edge of the scale.
    g.strokeStyle = "#d42a1e"; g.lineWidth = r * 0.06;
    g.beginPath(); g.arc(cx, cy, r * 0.88, angle(80), angle(100)); g.stroke();
    g.strokeStyle = "#000"; g.fillStyle = "#000"; g.textAlign = "center"; g.textBaseline = "middle";
    for (let v = 0; v <= 100; v += 2) {
      const a = angle(v), big = v % 10 === 0, mid = v % 5 === 0, r1 = r * (big ? 0.78 : mid ? 0.82 : 0.86);
      g.lineWidth = r * (big ? 0.025 : 0.012);
      g.beginPath(); g.moveTo(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a));
      g.lineTo(cx + r * 0.92 * Math.cos(a), cy + r * 0.92 * Math.sin(a)); g.stroke();
      if (big) {
        g.font = `bold ${r * 0.12}px sans-serif`;
        g.fillText(v / 10, cx + r * 0.65 * Math.cos(a), cy + r * 0.65 * Math.sin(a));
      }
    }
    g.font = `${r * 0.11}px sans-serif`; g.fillText("bar", cx, cy + r * 0.42);
    g.font = `${r * 0.06}px sans-serif`; g.fillText("CL 1.0", cx, cy + r * 0.56);
    // A little past both ends, as a gauge without a stop pin shows a value off its scale.
    const a = angle(Math.max(-5, Math.min(105, state.gauge)));
    g.lineWidth = r * 0.035; g.lineCap = "round"; g.strokeStyle = "#111";
    g.beginPath(); g.moveTo(cx - r * 0.12 * Math.cos(a), cy - r * 0.12 * Math.sin(a));
    g.lineTo(cx + r * 0.85 * Math.cos(a), cy + r * 0.85 * Math.sin(a)); g.stroke(); g.lineCap = "butt";
    g.fillStyle = "#222"; g.beginPath(); g.arc(cx, cy, r * 0.07, 0, 2 * Math.PI); g.fill();
    // The glass: a faint reflection always; glare=0..1 adds a strong one.
    g.save(); g.beginPath(); g.arc(cx, cy, r, 0, 2 * Math.PI); g.clip();
    g.fillStyle = `rgba(255,255,255,${0.08 + 0.75 * state.glare})`;
    g.beginPath(); g.ellipse(cx - r * 0.25, cy - r * 0.35, r * 0.75, r * 0.28, -0.6, 0, 2 * Math.PI); g.fill();
    g.restore();
  }

  function pilot(x, y, r, color, lit, label) {
    // A 22 mm pilot light: a chrome ring and a domed lens.
    g.fillStyle = "#8d9095"; g.beginPath(); g.arc(x, y, r * 1.25, 0, 2 * Math.PI); g.fill();
    const lens = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
    lens.addColorStop(0, rgb(color, lit ? 1.4 : 0.55)); lens.addColorStop(1, rgb(color, lit ? 0.9 : 0.3));
    g.fillStyle = lens; g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.fill();
    label && plate(x, y + r * 2.1, r * 3, label);
  }

  function button(x, y, r, color, label) {
    g.fillStyle = "#2a2c30"; g.beginPath(); g.arc(x, y, r * 1.25, 0, 2 * Math.PI); g.fill();
    const top = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
    top.addColorStop(0, rgb(color, 1.15)); top.addColorStop(1, rgb(color, 0.75));
    g.fillStyle = top; g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.fill();
    plate(x, y + r * 2.1, r * 3, label);
  }

  function estop(x, y, r) {
    // An emergency stop: a red mushroom head on a yellow plate.
    g.fillStyle = "#f2c500"; g.beginPath(); g.arc(x, y, r * 1.7, 0, 2 * Math.PI); g.fill();
    g.fillStyle = "#222"; g.font = `bold ${r * 0.28}px sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("EMERGENCY STOP", x, y - r * 1.42);
    const head = g.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
    head.addColorStop(0, "#ff5a4a"); head.addColorStop(1, "#a50f05");
    g.fillStyle = head; g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.fill();
  }

  function plate(x, y, w, label) {
    const h = w * 0.28;
    g.fillStyle = "#f4f4f0"; g.fillRect(x - w / 2, y - h / 2, w, h);
    g.strokeStyle = "#555"; g.lineWidth = 1; g.strokeRect(x - w / 2, y - h / 2, w, h);
    g.fillStyle = "#111"; g.font = `bold ${h * 0.6}px sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(label, x, y);
  }

  // Seven segments: a, b, c, d, e, f, g, lit for each character.
  const SEGMENTS = {"0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg", "5": "acdfg", "6": "acdefg",
                    "7": "abc", "8": "abcdefg", "9": "abcdfg", "-": "g", " ": "", "E": "adefg", "r": "eg", "o": "cdeg"};

  function display(x, y, w, h, text) {
    // A 4-digit red LED display in a black window, such as a counter.
    g.fillStyle = "#111214"; roundRect(x, y, w, h, h * 0.08); g.fill();
    const digits = [];
    for (const ch of String(text)) {
      if (ch === "." && digits.length) digits[digits.length - 1].dot = true;
      else digits.push({ch, dot: false});
    }
    while (digits.length < 4) digits.unshift({ch: " ", dot: false});
    const shown = digits.slice(-4), dw = w * 0.2, dh = h * 0.7, gap = (w - 4 * dw) / 5, t = dw * 0.14;
    shown.forEach((d, i) => {
      const dx = x + gap + i * (dw + gap), dy = y + (h - dh) / 2, on = SEGMENTS[d.ch] ?? "";
      const seg = {a: [dx + t, dy, dw - 2 * t, t], d: [dx + t, dy + dh - t, dw - 2 * t, t], g: [dx + t, dy + (dh - t) / 2, dw - 2 * t, t],
                   f: [dx, dy + t, t, dh / 2 - 1.5 * t], b: [dx + dw - t, dy + t, t, dh / 2 - 1.5 * t],
                   e: [dx, dy + dh / 2 + t / 2, t, dh / 2 - 1.5 * t], c: [dx + dw - t, dy + dh / 2 + t / 2, t, dh / 2 - 1.5 * t]};
      for (const [name, [sx, sy, sw, sh]] of Object.entries(seg)) {
        g.fillStyle = on.includes(name) ? "#ff2a1a" : "#2a1210"; g.fillRect(sx, sy, sw, sh);
      }
      g.fillStyle = d.dot ? "#ff2a1a" : "#2a1210"; g.fillRect(dx + dw + gap * 0.25, dy + dh - t, t, t);
    });
  }

  function drawAll(w, h) {
    g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
    g.save();
    // tilt: degrees, as a camera mounted slightly crooked would see the panel.
    g.translate(w / 2, h / 2); g.rotate((state.tilt || 0) * Math.PI / 180); g.translate(-w / 2, -h / 2);
    panel(w, h);
    const showLight = state.show === "light" || state.show === "both", showGauge = state.show === "gauge" || state.show === "both";
    // The tower on the left, the gauge on the right, the controls along the bottom.
    if (showLight) tower(w * 0.25, h * 0.15, h * 0.62);
    if (showGauge) gauge(w * 0.7, h * 0.42, Math.min(w * 0.5, h) * 0.3);
    const y = h * 0.8, r = h * 0.032;
    pilot(w * 0.12, y, r, [30, 225, 40], true, "RUN");
    pilot(w * 0.22, y, r, [255, 30, 20], false, "FAULT");
    button(w * 0.32, y, r * 1.15, [30, 170, 60], "START");
    button(w * 0.42, y, r * 1.15, [200, 30, 25], "STOP");
    estop(w * 0.54, y, r * 1.5);
    display(w * 0.66, y - h * 0.06, w * 0.2, h * 0.12, state.display === "" || state.display == null ? "" : state.display);
    g.restore();
  }

  window.Panel = {
    defaults,
    draw(canvas, s) {
      g = canvas.getContext("2d");
      state = {...defaults, ...s};
      drawAll(canvas.width, canvas.height);
    },
  };
})();
