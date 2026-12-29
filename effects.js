// Effects page. All drawing is done on a 720×1280 canvas in the visitor's browser.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const canvas = $("stage"), ctx = canvas.getContext("2d");
  const W = 720, H = 1280, LENGTH = 12, TAU = Math.PI * 2;
  const MONO = "ui-monospace, Menlo, Consolas, monospace";

  const make = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const rand = (a, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);

  let photo = null, clip = null, clipNode = null, clipGain = null, memories = [], scene = null, current = null, start = 0, busy = false;
  let audio = null, analyser = null, levels = null, beat = 0;
  const pointer = { x: -999, y: -999 };

  const words = () => $("words").value.split(",").map((w) => w.trim()).filter(Boolean);
  const wordList = () => (words().length ? words() : ["love"]);
  const say = (t) => { $("status").textContent = t; };

  // ---------- Shared helpers ----------
  function background(top, bottom) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, top); g.addColorStop(1, bottom);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  // The uploaded photo or video, fitted whole inside the picture area (nothing is cut off).
  const AREA = 1150;
  const face = make(W, AREA), faceCtx = face.getContext("2d");
  let rect = { x: 0, y: 0, w: W, h: AREA }, version = 0;

  function fit(box) {
    const media = clip || photo;
    const mw = media ? media.videoWidth || media.naturalWidth : 3, mh = media ? media.videoHeight || media.naturalHeight : 4;
    const k = Math.min(box.w / mw, box.h / mh);
    return { x: Math.round(box.x + (box.w - mw * k) / 2), y: Math.round(box.y + (box.h - mh * k) / 2), w: Math.round(mw * k), h: Math.round(mh * k) };
  }

  function paintFace(box = { x: 0, y: 0, w: W, h: AREA }) {
    const g = faceCtx, media = clip || photo;
    rect = fit(box);
    version++;
    g.clearRect(0, 0, W, AREA);
    if (media) return g.drawImage(media, rect.x, rect.y, rect.w, rect.h);
    const { x, y, w, h } = rect;
    const bg = g.createRadialGradient(x + w / 2, y + h * 0.45, 10, x + w / 2, y + h / 2, h * 0.7);
    bg.addColorStop(0, "#f0a37c"); bg.addColorStop(1, "#2a1830");
    g.fillStyle = bg; g.fillRect(x, y, w, h);
    g.fillStyle = "#ffe0c4"; g.beginPath(); g.arc(x + w / 2, y + h * 0.4, w * 0.22, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(x + w / 2, y + h * 0.92, w * 0.4, h * 0.25, 0, 0, TAU); g.fill();
    g.fillStyle = "#3a2030"; g.font = `bold ${w * 0.065}px ${MONO}`; g.textAlign = "center";
    g.fillText("upload a photo", x + w / 2, y + h * 0.42);
  }

  // Colours of the picture on a grid. Videos are read again for every frame.
  function grid(cw, ch) {
    const cols = Math.max(1, Math.round(rect.w / cw)), rows = Math.max(1, Math.round(rect.h / ch));
    const c = make(cols, rows), g = c.getContext("2d", { willReadFrequently: true });
    let seen = -1, data;
    return {
      cols, rows, cw: rect.w / cols, ch: rect.h / rows,
      read() {
        if (seen !== version) { g.clearRect(0, 0, cols, rows); g.drawImage(face, rect.x, rect.y, rect.w, rect.h, 0, 0, cols, rows); data = g.getImageData(0, 0, cols, rows).data; seen = version; }
        return data;
      },
    };
  }
  const tone = (p, i, lift = 1) => `rgb(${Math.min(255, p[i] * lift) | 0},${Math.min(255, p[i + 1] * lift) | 0},${Math.min(255, p[i + 2] * lift) | 0})`;

  // The picture written in text: the words are a mask and the picture shows through them.
  function textPortrait(phrases, options = {}) {
    paintFace();
    const mask = make(W, AREA), m = mask.getContext("2d");
    m.font = `bold 14px ${MONO}`; m.textBaseline = "top"; m.fillStyle = "#fff";
    for (let row = 0, y = rect.y; y < rect.y + rect.h; row++, y += 13) {
      let x = rect.x - rand(row) * 90, i = row * 3;
      while (x < rect.x + rect.w) { const word = phrases[i++ % phrases.length] + " "; m.fillText(word, x, y); x += Math.max(8, m.measureText(word).width); }
    }
    const layer = make(W, AREA), g = layer.getContext("2d");
    const through = (filter) => {
      g.globalCompositeOperation = "source-over"; g.clearRect(0, 0, W, AREA);
      g.filter = filter; g.drawImage(face, 0, 0); g.filter = "none";
      g.globalCompositeOperation = "destination-in"; g.drawImage(mask, 0, 0);
    };
    return (t) => {
      background("#070509", "#120a12");
      ctx.globalAlpha = (options.ghost ?? 0.48) * clamp((t - 2) / 2.5, 0, 1); ctx.filter = options.filter || "none";
      ctx.drawImage(face, 0, 0); ctx.globalAlpha = 1; ctx.filter = "none";
      through(`${options.filter || ""} brightness(1.65)`);
      for (let y = rect.y, row = 0; y < rect.y + rect.h; y += 13, row++) {
        const p = ease((t - rand(row, 1) * 2) / 1.6), h = Math.min(13, rect.y + rect.h - y);
        if (p > 0) ctx.drawImage(layer, 0, y, W, h, (row % 2 ? 1 : -1) * (1 - p) * W, y, W, h);
      }
      if (options.touch && pointer.x > -900) {
        through("brightness(1.5) saturate(1.5)");
        ctx.save(); ctx.beginPath(); ctx.arc(pointer.x, pointer.y, 130, 0, TAU); ctx.clip();
        ctx.fillStyle = "rgba(10,6,10,.8)"; ctx.fillRect(0, 0, W, H); ctx.drawImage(layer, 0, 0); ctx.restore();
      }
      title(t);
    };
  }

  // Turn a drawing into points, each keeping its colour.
  function sample(draw, step) {
    const c = make(W, H), g = c.getContext("2d", { willReadFrequently: true });
    draw(g);
    const p = g.getImageData(0, 0, W, H).data, points = [];
    for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) {
      const i = ((y | 0) * W + (x | 0)) * 4;
      if (p[i + 3] > 120) points.push({ x, y, color: `rgb(${p[i]},${p[i + 1]},${p[i + 2]})`, n: points.length });
    }
    return points;
  }

  // Points fly in from outside and settle into the shape.
  function swarm(points, t, opts) {
    const pulse = opts.pulse ? 1 + opts.pulse(t) : 1;
    let style = "";
    for (const q of points) {
      const p = ease((t - rand(q.n, 1) * 2.2) / 2.6);
      if (p <= 0) continue;
      const a = rand(q.n, 2) * TAU, far = 700 + rand(q.n, 3) * 500;
      let x = W / 2 + (q.x - W / 2) * pulse, y = H / 2 + (q.y - H / 2) * pulse;
      x += Math.cos(a) * far * (1 - p) + Math.sin(t * 1.7 + q.n) * 1.6;
      y += Math.sin(a) * far * (1 - p) + Math.cos(t * 1.4 + q.n) * 1.6;
      const dx = x - pointer.x, dy = y - pointer.y, d = Math.hypot(dx, dy);
      if (d < 110) { x += (dx / (d || 1)) * (110 - d) * 0.5; y += (dy / (d || 1)) * (110 - d) * 0.5; }
      if (style !== q.color) { ctx.fillStyle = q.color; style = q.color; }
      opts.draw(q, x, y, t);
    }
  }

  const letters = (size) => {
    const text = wordList().join(" ♥ ") + " ♥ ";
    return (q, x, y) => ctx.fillText(text[q.n % text.length], x, y);
  };
  const dots = (r) => (q, x, y, t) => {
    const s = r * (0.7 + 0.5 * rand(q.n, 5)) * (rand(q.n, Math.floor(t * 4)) > 0.993 ? 2.4 : 1);
    ctx.fillRect(x - s / 2, y - s / 2, s, s);
  };

  function title(t) {
    ctx.save();
    ctx.globalAlpha = clamp((t - 2.5) / 1.5, 0, 1);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = "italic 600 46px Georgia, serif"; ctx.fillStyle = "#fff3ea";
    ctx.shadowColor = "rgba(0,0,0,.9)"; ctx.shadowBlur = 16;
    ctx.fillText($("message").value, W / 2, H - 90, W - 60);
    ctx.restore();
  }

  function setText(size) {
    ctx.font = `bold ${size}px ${MONO}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  }

  // ---------- Shapes used by several effects ----------
  function heartPath(g, cx, cy, s) {
    g.beginPath();
    for (let i = 0; i <= 120; i++) {
      const a = (i / 120) * TAU;
      const x = 16 * Math.sin(a) ** 3, y = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
      g[i ? "lineTo" : "moveTo"](cx + x * s, cy - y * s);
    }
    g.closePath();
  }

  function bloom(g, cx, cy, r, hue, petals, rings) {
    for (let k = rings; k > 0; k--) {
      const rr = (r * k) / rings;
      for (let i = 0; i < petals; i++) {
        const a = (i / petals) * TAU + k * 0.55;
        g.fillStyle = `hsl(${hue},72%,${34 + (rings - k) * (34 / rings) + (i % 2) * 7}%)`;
        g.beginPath();
        g.ellipse(cx + Math.cos(a) * rr * 0.55, cy + Math.sin(a) * rr * 0.55, rr * 0.55, rr * 0.34, a, 0, TAU);
        g.fill();
      }
    }
    g.fillStyle = `hsl(${hue + 35},90%,72%)`; g.beginPath(); g.arc(cx, cy, r * 0.11, 0, TAU); g.fill();
  }

  function stem(g, x1, y1, x2, y2) {
    g.strokeStyle = "#4f8a52"; g.lineWidth = 12; g.lineCap = "round";
    g.beginPath(); g.moveTo(x1, y1); g.quadraticCurveTo(x1, (y1 + y2) / 2, x2, y2); g.stroke();
  }

  function teddy(g) {
    const oval = (x, y, rx, ry, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); };
    const fur = "#c98a55", pale = "#f0cda2";
    oval(225, 340, 80, 80, fur); oval(495, 340, 80, 80, fur); oval(225, 340, 42, 42, pale); oval(495, 340, 42, 42, pale);
    oval(360, 800, 185, 215, fur); oval(190, 740, 65, 135, fur); oval(530, 740, 65, 135, fur);
    oval(250, 990, 100, 78, fur); oval(470, 990, 100, 78, fur); oval(250, 995, 55, 45, pale); oval(470, 995, 55, 45, pale);
    oval(360, 470, 175, 160, fur); oval(360, 530, 85, 68, pale); oval(360, 820, 100, 125, pale);
    oval(295, 440, 20, 24, "#2b1710"); oval(425, 440, 20, 24, "#2b1710"); oval(360, 500, 30, 22, "#2b1710");
    g.fillStyle = "#e0486c"; heartPath(g, 360, 800, 3.6); g.fill();
  }

  const pointsEffect = (draw, step, size, painter, extra = {}) => () => {
    const points = sample(draw, step);
    return (t) => {
      background(extra.top || "#0b0710", extra.bottom || "#160a18");
      if (extra.behind) extra.behind(t);
      setText(size);
      swarm(points, t, { draw: painter(), pulse: extra.pulse });
      title(t);
    };
  };

  // ---------- The effects ----------
  const EFFECTS = [
    {
      name: "ASCII art", hint: "Your photo or video drawn in characters.",
      build: () => {
        paintFace();
        const cells = grid(9, 12), ramp = " .:-=+*#%@";
        return (t) => {
          background("#050507", "#050507");
          const p = cells.read();
          ctx.globalAlpha = 0.38 * clamp((t - 1) / 2, 0, 1); ctx.drawImage(face, 0, 0); ctx.globalAlpha = 1;
          setText(14);
          for (let r = 0; r < cells.rows; r++) for (let c = 0; c < cells.cols; c++) {
            if (t < rand(c, r) * 1.5 + r / cells.rows) continue;
            const i = (r * cells.cols + c) * 4, light = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 2550;
            ctx.fillStyle = tone(p, i, 1.9);
            ctx.fillText(ramp[Math.min(9, 2 + Math.floor(light * 8))], rect.x + (c + 0.5) * cells.cw, rect.y + (r + 0.5) * cells.ch);
          }
          title(t);
        };
      },
    },
    {
      name: "Word portrait", hint: "Your photo, written in your own words. Touch it to light it up.",
      build: () => textPortrait(wordList().map((w) => w + " ♥"), { touch: true }),
    },
    {
      name: "Love letter", hint: "Your photo, written in “I love you” in many languages.",
      build: () => textPortrait(["I love you", "मैं तुमसे प्यार करता हूँ", "আমি তোমায় ভালোবাসি", "Te quiero", "Je t’aime", "Ti amo", "愛してる", "사랑해", "Ich liebe dich", "நான் உன்னை காதலிக்கிறேன்", "أحبك", "Eu te amo"], { touch: true }),
    },
    {
      name: "Sorry portrait", hint: "Black and white, written in “sorry”. Touch it to bring back the colour.",
      build: () => {
        const draw = textPortrait(["sorry", "माफ़ करना", "দুঃখিত", "lo siento", "désolé", "scusa", "ごめんね", "미안해", "对不起", "மன்னிக்கவும்", "معاف کرنا", "perdão"], { touch: true, filter: "grayscale(1)" });
        return (t) => {
          draw(t);
          if (t < 4) return;
          ctx.textAlign = "center"; ctx.font = `italic bold ${34 + Math.max(0, Math.sin(t * 5)) ** 6 * 6}px Georgia, serif`;
          ctx.fillStyle = "#ff6b7d"; ctx.shadowColor = "#000"; ctx.shadowBlur = 12; ctx.fillText("please forgive me", W / 2, H - 170);
        };
      },
    },
    {
      name: "Rose strings", hint: "Your photo appears on strings of words under a rose. Run your finger across them.",
      build: () => {
        paintFace({ x: 24, y: 290, w: W - 48, h: 860 });
        const cells = grid(13, 13);
        const strings = Array.from({ length: cells.cols }, (_, i) => ({ x: rect.x + (i + 0.5) * cells.cw, hit: -9, side: 1 }));
        let lastX = null;
        return (t) => {
          background("#120a0d", "#1d1013");
          const p = cells.read(), text = wordList().join("·") + "·";
          ctx.globalAlpha = 0.45 * clamp((t - 2) / 2, 0, 1); ctx.drawImage(face, 0, 0); ctx.globalAlpha = 1;
          setText(17);
          strings.forEach((s, c) => {
            if (lastX !== null && pointer.y > 240 && (lastX - s.x) * (pointer.x - s.x) < 0 && t - s.hit > 0.25) { s.hit = t; s.side = pointer.x > lastX ? 1 : -1; pluck(c % 11); }
            const age = t - s.hit, swing = age >= 0 ? Math.exp(-age * 2.2) * Math.sin(age * 24) * 26 * s.side : 0;
            const down = ease((t - rand(c, 3) * 1.2) / 2.8), end = rect.y + rect.h * down;
            const bend = (y) => swing * Math.sin(clamp((y - 180) / (rect.y + rect.h - 180), 0, 1) * Math.PI) + Math.sin(t * 1.3 + c * 0.5) * 1.2;
            ctx.strokeStyle = "rgba(214,190,170,.28)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(360 + (s.x - 360) * 0.15, 175);
            ctx.quadraticCurveTo(s.x, 200, s.x + bend(rect.y), rect.y); ctx.stroke();
            for (let r = 0; r < cells.rows; r++) {
              const y = rect.y + (r + 0.5) * cells.ch;
              if (y > end) break;
              ctx.fillStyle = age >= 0 && age < 0.5 ? "#ff5a6e" : tone(p, (r * cells.cols + c) * 4, 1.9);
              ctx.fillText(text[(r + c * 3) % text.length], s.x + bend(y), y);
            }
          });
          lastX = pointer.x > -900 ? pointer.x : null;
          bloom(ctx, 360, 165, 92 + ease(t / 4) * 24, 345, 8, 6);
          title(t);
        };
      },
    },
    {
      name: "Flower garden", hint: "Little flowers float together into your photo.",
      build: () => {
        paintFace();
        const cells = grid(19, 19);
        return (t) => {
          background("#05060f", "#0d0a1c");
          const p = cells.read();
          for (let r = 0; r < cells.rows; r++) for (let c = 0; c < cells.cols; c++) {
            const n = r * cells.cols + c, q = ease((t - rand(n, 1) * 3) / 3);
            const x0 = rand(n, 2) * W + Math.sin(t + n) * 30, y0 = H + 40 - ((t * 90 + rand(n, 3) * H) % (H + 80));
            const x = x0 + (rect.x + (c + 0.5) * cells.cw - x0) * q, y = y0 + (rect.y + (r + 0.5) * cells.ch - y0) * q;
            const size = cells.cw * (0.36 + 0.04 * Math.sin(t * 3 + n)), turn = rand(n, 4) * TAU;
            ctx.fillStyle = tone(p, n * 4, 1.2);
            ctx.beginPath();
            for (let k = 0; k < 5; k++) { const a = turn + (k / 5) * TAU; ctx.moveTo(x, y); ctx.arc(x + Math.cos(a) * size, y + Math.sin(a) * size, size * 0.72, 0, TAU); }
            ctx.fill();
            ctx.fillStyle = tone(p, n * 4, 1.7); ctx.fillRect(x - 2, y - 2, 4, 4);
          }
          title(t);
        };
      },
    },
    {
      name: "Stardust face", hint: "Thousands of dots gather into your photo.",
      build: () => {
        paintFace();
        const cells = grid(8, 8);
        return (t) => {
          background("#070509", "#120a12");
          const p = cells.read();
          for (let r = 0; r < cells.rows; r++) for (let c = 0; c < cells.cols; c++) {
            const n = r * cells.cols + c, q = ease((t - rand(n, 1) * 2.2) / 2.6), a = rand(n, 2) * TAU, far = 900 * (1 - q);
            let x = rect.x + (c + 0.5) * cells.cw + Math.cos(a) * far + Math.sin(t * 1.7 + n), y = rect.y + (r + 0.5) * cells.ch + Math.sin(a) * far;
            const dx = x - pointer.x, dy = y - pointer.y, d = Math.hypot(dx, dy);
            if (d < 110) { x += (dx / (d || 1)) * (110 - d) * 0.5; y += (dy / (d || 1)) * (110 - d) * 0.5; }
            ctx.fillStyle = tone(p, n * 4, 1.2); ctx.fillRect(x - 3.3, y - 3.3, 6.6, 6.6);
          }
          title(t);
        };
      },
    },
    {
      name: "Beating heart", hint: "A heart of light that beats. With a song, it beats to the music.",
      build: pointsEffect((g) => {
        const grad = g.createRadialGradient(360, 560, 20, 360, 600, 380);
        grad.addColorStop(0, "#ffd0dc"); grad.addColorStop(1, "#d81b60");
        g.fillStyle = grad; heartPath(g, 360, 590, 20); g.fill();
      }, 10, 10, () => dots(5), { pulse: (t) => (audio ? beat * 0.12 : Math.max(0, Math.sin(t * 5)) ** 6 * 0.07) }),
    },
    {
      name: "Rose bouquet", hint: "Roses made from your words.",
      build: pointsEffect((g) => {
        [[250, 500], [470, 520], [360, 350], [150, 690], [570, 700], [360, 640]].forEach(([x, y]) => stem(g, 360, 1100, x, y));
        [[250, 500, 105], [470, 520, 105], [360, 350, 115], [150, 690, 80], [570, 700, 80], [360, 640, 100]]
          .forEach(([x, y, r], i) => bloom(g, x, y, r, 345 + (i % 3) * 8, 7, 5));
        g.fillStyle = "#d9b48a"; g.beginPath(); g.moveTo(230, 860); g.lineTo(490, 860); g.lineTo(380, 1120); g.lineTo(340, 1120); g.fill();
      }, 10, 14, () => letters()),
    },
    {
      name: "Peony of words", hint: "One large flower, petal by petal.",
      build: pointsEffect((g) => { stem(g, 360, 1100, 360, 600); bloom(g, 360, 560, 320, 330, 11, 7); }, 10, 13, () => letters()),
    },
    {
      name: "Festive tree", hint: "A tree of greetings. Put your own greetings in the words box.",
      build: pointsEffect((g) => {
        for (let i = 0; i < 4; i++) {
          g.fillStyle = i % 2 ? "#2e9e62" : "#45bd74";
          g.beginPath(); g.moveTo(360, 230 + i * 170); g.lineTo(520 + i * 50, 520 + i * 170); g.lineTo(200 - i * 50, 520 + i * 170); g.fill();
        }
        g.fillStyle = "#8a5a33"; g.fillRect(325, 1030, 70, 90);
        for (let i = 0; i < 40; i++) {
          g.fillStyle = ["#ff5c6c", "#ffd166", "#7ee0ff"][i % 3];
          g.beginPath(); g.arc(360 + (rand(i, 1) - 0.5) * 2 * (60 + rand(i, 2) * 180), 420 + rand(i, 2) * 560, 11, 0, TAU); g.fill();
        }
        g.fillStyle = "#ffe27a"; heartPath(g, 360, 215, 3.4); g.fill();
      }, 11, 14, () => letters(), { top: "#04101c", bottom: "#0c1f2e", behind: (t) => snow(t) }),
    },
    {
      name: "Teddy surprise", hint: "An envelope opens and becomes a teddy made of your words.",
      build: () => {
        const bear = pointsEffect(teddy, 10, 14, () => letters())();
        return (t) => {
          if (t > 2.4) return bear(t - 2.4);
          background("#1a0c14", "#2b1220");
          const open = ease((t - 1) / 1);
          ctx.fillStyle = "#f3dcc0"; ctx.fillRect(130, 520, 460, 300);
          ctx.fillStyle = "#e6c7a4"; ctx.beginPath(); ctx.moveTo(130, 520); ctx.lineTo(360, 690 - open * 340); ctx.lineTo(590, 520); ctx.fill();
          ctx.fillStyle = "#d6336c"; heartPath(ctx, 360, 690 - open * 250, 3 + open * 2); ctx.fill();
          setText(34); ctx.fillStyle = "#6b3a2a"; ctx.fillText("FOR YOU", W / 2, 770);
        };
      },
    },
    {
      name: "Blossom tree", hint: "A cherry tree grows, then petals fall.",
      build: () => {
        const branches = [], tips = [];
        (function grow(x, y, angle, len, depth, born, seed) {
          const x2 = x + Math.cos(angle) * len, y2 = y + Math.sin(angle) * len;
          branches.push({ x, y, x2, y2, width: depth * depth * 0.55, born });
          if (depth <= 1) { tips.push({ x: x2, y: y2, born: born + 0.4 }); return; }
          [-1, 1].forEach((d, i) => grow(x2, y2, angle + d * (0.28 + rand(seed, i) * 0.42), len * (0.72 + rand(seed, i + 5) * 0.1), depth - 1, born + 0.45, seed * 2 + i + 1));
        })(360, 1100, -Math.PI / 2, 215, 8, 0, 1);
        return (t) => {
          background("#140d22", "#3a1c34");
          ctx.strokeStyle = "#5a3a34"; ctx.lineCap = "round";
          for (const b of branches) {
            const p = ease((t - b.born) / 0.5);
            if (p <= 0) continue;
            ctx.lineWidth = b.width; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x + (b.x2 - b.x) * p, b.y + (b.y2 - b.y) * p); ctx.stroke();
          }
          tips.forEach((tip, i) => {
            const p = ease((t - tip.born) / 0.8);
            for (let k = 0; k < 6 && p > 0; k++) {
              ctx.fillStyle = `hsl(${338 + rand(i, k) * 18},85%,${70 + rand(k, i) * 20}%)`;
              ctx.beginPath(); ctx.arc(tip.x + (rand(i, k + 1) - 0.5) * 44, tip.y + (rand(k + 2, i) - 0.5) * 44, 8 * p, 0, TAU); ctx.fill();
            }
          });
          for (let i = 0; i < 90 && t > 4; i++) {
            const age = (t - 4 + rand(i) * 8) % 8;
            const x = rand(i, 2) * W + Math.sin(age * 2 + i) * 40, y = 250 + rand(i, 3) * 350 + age * 120;
            ctx.fillStyle = "rgba(255,183,205,.85)"; ctx.beginPath(); ctx.ellipse(x, y, 8, 4, age * 2 + i, 0, TAU); ctx.fill();
          }
          title(t);
        };
      },
    },
    {
      name: "Little universe", hint: "Your words orbit your photo like planets.",
      build: () => {
        paintFace();
        return (t) => {
          background("#02030a", "#0b0820");
          for (let i = 0; i < 220; i++) {
            ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.6 * Math.abs(Math.sin(t * rand(i, 4) * 2 + i))})`;
            ctx.fillRect(rand(i, 1) * W, rand(i, 2) * H, 2.5, 2.5);
          }
          const list = wordList(), bodies = [];
          for (let ring = 0; ring < 5; ring++) for (let k = 0; k < 4 + ring * 2; k++) {
            const a = (k / (4 + ring * 2)) * TAU + t * (0.5 - ring * 0.07) + ring;
            bodies.push({ x: W / 2 + Math.cos(a) * (170 + ring * 55), y: 600 + Math.sin(a) * (80 + ring * 62), z: Math.sin(a), text: list[(k + ring) % list.length], ring });
          }
          const draw = (b) => {
            setText(18 + b.z * 6); ctx.globalAlpha = ease((t - b.ring * 0.5) / 1.5) * (0.65 + b.z * 0.35);
            ctx.fillStyle = `hsl(${320 + b.ring * 28},90%,76%)`; ctx.fillText(b.text, b.x, b.y); ctx.globalAlpha = 1;
          };
          bodies.filter((b) => b.z < 0).forEach(draw);
          const r = 130 * ease(t / 2) * (1 + beat * 0.08);
          ctx.save(); ctx.shadowColor = "#ffb46b"; ctx.shadowBlur = 70; ctx.fillStyle = "#ffb46b";
          ctx.beginPath(); ctx.arc(W / 2, 600, r, 0, TAU); ctx.fill(); ctx.restore();
          ctx.save(); ctx.beginPath(); ctx.arc(W / 2, 600, Math.max(0, r - 5), 0, TAU); ctx.clip();
          const side = Math.min(rect.w, rect.h); ctx.drawImage(face, rect.x + (rect.w - side) / 2, rect.y + (rect.h - side) * 0.3, side, side, W / 2 - r, 600 - r, r * 2, r * 2); ctx.restore();
          bodies.filter((b) => b.z >= 0).forEach(draw);
          title(t);
        };
      },
    },
    {
      name: "Lantern evening", hint: "Sunset, a river and lanterns carrying your words.",
      build: () => (t) => {
        background("#1c1446", "#f08a5d");
        ctx.fillStyle = "#ffd39a"; ctx.beginPath(); ctx.arc(360, 700 + t * 5, 110, 0, TAU); ctx.fill();
        [["#4a2a55", 690, 90], ["#2f1c3f", 780, 70], ["#1c1230", 870, 45]].forEach(([c, base, amp], i) => {
          ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(0, H);
          for (let x = 0; x <= W; x += 20) ctx.lineTo(x, base + Math.sin(x * 0.011 + i * 2) * amp + Math.sin(x * 0.031 + i) * amp * 0.3);
          ctx.lineTo(W, H); ctx.fill();
        });
        ctx.fillStyle = "#25305e"; ctx.fillRect(0, 940, W, 340);
        for (let i = 0; i < 90; i++) {
          ctx.fillStyle = `rgba(255,200,130,${0.15 + 0.25 * Math.abs(Math.sin(t * 2 + i))})`;
          ctx.fillRect(360 + (rand(i, 1) - 0.5) * (90 + rand(i, 2) * 420) + Math.sin(t + i) * 8, 950 + rand(i, 2) * 320, 26 + rand(i, 3) * 40, 3);
        }
        const list = wordList();
        for (let i = 0; i < 16; i++) {
          const rise = (t * (0.035 + rand(i, 5) * 0.03) + rand(i, 6)) % 1;
          const x = 50 + rand(i, 7) * 620 + Math.sin(t * 0.8 + i) * 22, y = 1050 - rise * 1100, s = 0.6 + rand(i, 8) * 0.6;
          ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
          ctx.shadowColor = "#ffb347"; ctx.shadowBlur = 35; ctx.fillStyle = "#ffcf7a";
          ctx.beginPath(); ctx.moveTo(-34, -46); ctx.lineTo(34, -46); ctx.lineTo(26, 40); ctx.lineTo(-26, 40); ctx.fill();
          ctx.shadowBlur = 0; setText(14); ctx.fillStyle = "#7a2f1d"; ctx.fillText(list[i % list.length], 0, -6, 56);
          ctx.restore();
        }
        title(t);
      },
    },
    {
      name: "Memory beat", hint: "Add a main photo and memory photos. Tiles land on the beat and form the picture.",
      build: () => {
        paintFace();
        const cells = grid(24, 24);
        return (t) => {
          background("#08060c", "#140b14");
          const p = cells.read();
          for (let n = 0; n < cells.cols * cells.rows; n++) {
            const q = ease((t - 0.5 - Math.floor(rand(n, 9) * 14) * 0.5) / 0.45);
            if (q <= 0) continue;
            const w = cells.cw * (1 + (1 - q) * 3), h = cells.ch * (1 + (1 - q) * 3);
            const x = rect.x + (n % cells.cols + 0.5) * cells.cw - w / 2, y = rect.y + (Math.floor(n / cells.cols) + 0.5) * cells.ch - h / 2 - (1 - q) * 260;
            ctx.globalAlpha = q;
            if (memories.length) {
              ctx.drawImage(memories[Math.floor(rand(n, 4) * 997) % memories.length], x, y, w, h);
              ctx.globalAlpha = q * 0.72; ctx.fillStyle = tone(p, n * 4); ctx.fillRect(x, y, w, h);
            } else { ctx.fillStyle = tone(p, n * 4); ctx.fillRect(x + 1, y + 1, w - 2, h - 2); }
          }
          ctx.globalAlpha = clamp((t - 8) / 2, 0, 0.45); ctx.drawImage(face, 0, 0);
          ctx.globalAlpha = 1;
          if (beat > 0.55) { ctx.fillStyle = `rgba(255,220,235,${(beat - 0.55) * 0.25})`; ctx.fillRect(0, 0, W, H); }
          title(t);
        };
      },
    },
  ];

  function snow(t) {
    ctx.fillStyle = "rgba(255,255,255,.75)";
    for (let i = 0; i < 140; i++) {
      const y = (rand(i, 2) * H + t * (30 + rand(i, 3) * 60)) % H;
      ctx.fillRect(rand(i, 1) * W + Math.sin(t + i) * 14, y, 3, 3);
    }
  }

  // ---------- Sound ----------
  let ac = null, out = null, songNode = null;
  function sound() {
    if (!ac) { ac = new AudioContext(); out = ac.createMediaStreamDestination(); }
    ac.resume();
    return ac;
  }
  function pluck(i) {
    if (!ac) return;
    const o = ac.createOscillator(), g = ac.createGain(), now = ac.currentTime;
    o.type = "triangle"; o.frequency.value = 196 * Math.pow(2, [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24][i] / 12);
    g.gain.setValueAtTime(0.16, now); g.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
    o.connect(g); g.connect(ac.destination); g.connect(out);
    o.start(now); o.stop(now + 1.4);
  }
  function setSong(file) {
    sound();
    if (audio) { audio.pause(); URL.revokeObjectURL(audio.src); songNode.disconnect(); }
    audio = new Audio(URL.createObjectURL(file)); audio.loop = true;
    songNode = ac.createMediaElementSource(audio);
    analyser = ac.createAnalyser(); analyser.fftSize = 256; levels = new Uint8Array(analyser.frequencyBinCount);
    songNode.connect(analyser); analyser.connect(ac.destination); analyser.connect(out);
    audio.play().catch(() => say("Tap Replay to start the song."));
  }

  // ---------- Running ----------
  let recording = null;
  function replay() {
    start = performance.now();
    if (audio) { audio.currentTime = 0; audio.play().catch(() => {}); }
    if (clip) { clip.currentTime = 0; clip.play().catch(() => {}); }
  }
  function select(effect) {
    current = effect;
    scene = effect.build();
    $("hint").textContent = effect.hint;
    document.querySelectorAll("#list button").forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === effect.name)));
    replay();
  }
  const rebuild = () => select(current);

  function loop(now) {
    requestAnimationFrame(loop);
    if (!scene) return;
    if (analyser && audio && !audio.paused) {
      analyser.getByteFrequencyData(levels);
      let bass = 0;
      for (let i = 0; i < 8; i++) bass += levels[i];
      beat = Math.max(bass / (8 * 255), beat * 0.9);
    } else beat *= 0.9;
    const t = (now - start) / 1000;
    if (clipGain) clipGain.gain.value = audio ? 0 : 1;
    if (clip && clip.readyState >= 2) { faceCtx.clearRect(rect.x, rect.y, rect.w, rect.h); faceCtx.drawImage(clip, rect.x, rect.y, rect.w, rect.h); version++; }
    ctx.save(); scene(t); ctx.restore();
    if (recording) recording(t);
  }

  for (const effect of EFFECTS) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = effect.name;
    b.addEventListener("click", () => { if (!busy) select(effect); });
    $("list").appendChild(b);
  }

  const loadImage = (file) => new Promise((done) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); done(img); };
    img.onerror = () => { URL.revokeObjectURL(url); done(null); };
    img.src = url;
  });
  function dropClip() {
    if (!clip) return;
    clip.pause(); URL.revokeObjectURL(clip.src); clipNode.disconnect(); clipGain.disconnect();
    clip = clipNode = clipGain = null;
  }
  const loadVideo = (file) => new Promise((done) => {
    const v = document.createElement("video");
    v.loop = true; v.playsInline = true; v.preload = "auto";
    v.onloadeddata = () => done(v.videoWidth ? v : null);
    v.onerror = () => done(null);
    v.src = URL.createObjectURL(file);
  });
  async function openMedia(file) {
    if (!file || busy) return;
    say("Opening…");
    const video = file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
    if (video) sound();
    const media = video ? await loadVideo(file) : await loadImage(file);
    if (!media) return say("That file could not be opened. Please try a JPG, PNG or MP4.");
    dropClip();
    if (video) {
      clip = media; photo = null;
      clipNode = ac.createMediaElementSource(clip); clipGain = ac.createGain();
      clipNode.connect(clipGain); clipGain.connect(ac.destination); clipGain.connect(out);
      await clip.play().catch(() => say("Tap Replay to start the video."));
    } else photo = media;
    say(video ? "Video added. Downloads follow the video, up to 60 seconds." : "Photo added.");
    rebuild();
  }
  $("photo").addEventListener("change", (e) => openMedia(e.target.files[0]));
  addEventListener("dragover", (e) => e.preventDefault());
  addEventListener("drop", (e) => { e.preventDefault(); openMedia(e.dataTransfer.files[0]); });
  $("memories").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files).slice(0, 300);
    memories = [];
    for (let i = 0; i < files.length; i++) {
      say(`Reading photo ${i + 1} of ${files.length}…`);
      const img = await loadImage(files[i]);
      if (!img) continue;
      const c = make(96, 96), s = Math.min(img.naturalWidth, img.naturalHeight);
      c.getContext("2d").drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) * 0.35, s, s, 0, 0, 96, 96);
      memories.push(c);
    }
    say(`${memories.length} memory photos added.`);
    select(EFFECTS.find((f) => f.name === "Memory beat"));
  });
  $("song").addEventListener("change", (e) => {
    if (!e.target.files[0]) return;
    setSong(e.target.files[0]); say("Song added. It will be in your MP4."); replay();
  });
  $("words").addEventListener("change", rebuild);
  $("replay").addEventListener("click", () => { sound(); rebuild(); });

  const move = (e) => {
    const r = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - r.left) / r.width) * W; pointer.y = ((e.clientY - r.top) / r.height) * H;
  };
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerdown", (e) => { sound(); move(e); });
  canvas.addEventListener("pointerleave", () => { pointer.x = pointer.y = -999; });

  function save(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function lock(on) {
    busy = on;
    document.querySelectorAll("aside button, aside input").forEach((el) => { el.disabled = on; });
  }

  $("jpeg").addEventListener("click", () => {
    canvas.toBlob((blob) => { save(blob, "memory.jpg"); say("JPEG of this moment saved."); }, "image/jpeg", 0.93);
  });

  const TYPES = ["video/mp4;codecs=avc1.4D401F", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const type = window.MediaRecorder && canvas.captureStream ? TYPES.find((t) => MediaRecorder.isTypeSupported(t)) : null;
  if (!type) $("video").hidden = true;
  else if (!type.startsWith("video/mp4")) $("video").textContent = "Download video (WebM)";

  $("video").addEventListener("click", () => {
    lock(true); sound(); rebuild();
    const seconds = clip && isFinite(clip.duration) ? Math.min(60, Math.max(3, clip.duration)) : LENGTH;
    const stream = canvas.captureStream(30);
    out.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 9000000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const ext = type.startsWith("video/mp4") ? "mp4" : "webm";
      save(new Blob(chunks, { type: "video/" + ext }), "memory." + ext);
      lock(false); say("Video saved.");
    };
    rec.start(500);
    recording = (t) => {
      say(`Recording ${Math.max(1, Math.ceil(seconds - t))}s… keep this tab open`);
      if (t >= seconds) { recording = null; rec.stop(); }
    };
  });

  select(EFFECTS[0]);
  requestAnimationFrame(loop);
})();
