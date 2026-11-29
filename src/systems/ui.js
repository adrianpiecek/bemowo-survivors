import { config } from '../config.js';

// Drawn UI shared by every screen: text style, panels, bars, buttons. Numbers and colours in config.ui.

export const font = (size, extra = {}) => ({ fontFamily: config.ui.font, fontSize: `${size}px`, ...extra });

// Phones and tablets (a coarse main pointer) get no keyboard hints: no keys to press, they only clutter the screen.
export const touch = window.matchMedia('(pointer: coarse)').matches;
// "Wróć [Esc]" with a keyboard, "Wróć" on touch; keyHint('', '[1]') is '[1]' or ''.
// The privacy policy (privacy.html) in a new tab, and a small text that opens it (title screen, menu corner).
// The policy in a new tab; where the browser still blocks the tab, in this one (privacy.html links back to the game).
export function openPrivacy() {
  const url = './privacy.html', tab = window.open(url, '_blank');
  if (tab) tab.opener = null;
  else location.href = url;
}
export function privacyLink(scene, x, y, label, size, extra = {}) {
  const t = scene.add.text(x, y, label, font(size, { color: config.ui.privacyColor, ...extra })), p = config.ui.linkPad;
  // The tap area reaches linkPad px past the small text, so a finger on a phone hits it. It opens on the release:
  // phones only let a page open a tab from a finished tap, not from the finger touching down.
  let pressed = false;
  return t.setInteractive({ hitArea: new Phaser.Geom.Rectangle(-p, -p, t.width + 2 * p, t.height + 2 * p),
    hitAreaCallback: Phaser.Geom.Rectangle.Contains, useHandCursor: true })
    .on('pointerdown', () => { pressed = true; })
    .on('pointerout', () => { pressed = false; })
    .on('pointerup', () => { if (pressed) openPrivacy(); pressed = false; });
}

export const keyHint = (label, key) => (touch ? label : [label, key].filter(Boolean).join(' '));

// Dark veil over the screen under a window or the cards, three screens wide around the middle so it still covers all
// when Wielkość menu zooms the scene out.
export function dim(scene) {
  const { width, height } = scene.scale;
  return scene.add.rectangle(width / 2, height / 2, width * 3, height * 3, 0x000000, config.ui.dimAlpha);
}

// A rounded rectangle as a polygon, config.ui.cornerSteps segments a corner; r is a number or { tl, tr, br, bl }.
// Phaser's own fillRoundedRect and strokeRoundedRect cost about 27 times as much in WebGL: every frame they turn each
// corner into 100 points and triangulate them again, so the HUD alone took longer than the whole street (step 110).
function roundedPoints(x, y, w, h, r) {
  const n = config.ui.cornerSteps, max = Math.min(w, h) / 2, pts = [];
  const rr = typeof r === 'number' ? { tl: r, tr: r, br: r, bl: r } : r;
  const corners = [[rr.tl, x, y, Math.PI], [rr.tr, x + w, y, -Math.PI / 2], [rr.br, x + w, y + h, 0], [rr.bl, x, y + h, Math.PI / 2]];
  const add = (px, py) => {
    const last = pts[pts.length - 1];
    if (!last || Math.abs(last.x - px) > 0.01 || Math.abs(last.y - py) > 0.01) pts.push({ x: px, y: py }); // no zero-length side
  };
  for (const [r0, px, py, a0] of corners) { // clockwise from the top left
    const cr = Math.min(Math.max(r0, 0), max), cx = px + (px === x ? cr : -cr), cy = py + (py === y ? cr : -cr);
    for (let i = 0; i <= (cr > 0 ? n : 0); i++) {
      const a = a0 + (Math.PI / 2) * (i / n);
      add(cx + Math.cos(a) * cr, cy + Math.sin(a) * cr);
    }
  }
  if (pts.length > 1 && Math.abs(pts[0].x - pts.at(-1).x) < 0.01 && Math.abs(pts[0].y - pts.at(-1).y) < 0.01) pts.pop();
  return pts;
}
export const fillRounded = (g, x, y, w, h, r) => g.fillPoints(roundedPoints(x, y, w, h, r), true);
export const strokeRounded = (g, x, y, w, h, r) => g.strokePoints(roundedPoints(x, y, w, h, r), true, true);
// A circle the same way, cornerSteps x 4 sides.
function circlePoints(x, y, r) {
  const n = config.ui.cornerSteps * 4;
  return Array.from({ length: n }, (_, i) => ({ x: x + Math.cos((i / n) * Math.PI * 2) * r, y: y + Math.sin((i / n) * Math.PI * 2) * r }));
}
export const fillDisc = (g, x, y, r) => g.fillPoints(circlePoints(x, y, r), true);
export const strokeDisc = (g, x, y, r) => g.strokePoints(circlePoints(x, y, r), true, true);

// Phaser draws a Text again (and sends it to the GPU) on every setColor and setFontSize, the size also measuring the
// font anew, even when nothing changes; these skip a call that would change nothing.
export const setColor = (t, color) => (t.style.color === color ? t : t.setColor(color));
export const setFontSize = (t, size) => (t.style.fontSize === `${size}px` ? t : t.setFontSize(size));

// Rounded panel with a drop shadow, drawn into g (the caller clears g when it redraws).
export function drawPanel(g, x, y, w, h, style = {}) {
  const p = { ...config.ui.panel, ...style };
  fillRounded(g.fillStyle(0x000000, p.shadowAlpha), x + p.shadow, y + p.shadow, w, h, p.radius);
  fillRounded(g.fillStyle(p.color, p.alpha), x, y, w, h, p.radius);
  if (p.borderWidth) strokeRounded(g.lineStyle(p.borderWidth, p.borderColor, p.borderAlpha), x, y, w, h, p.radius);
}

export function panel(scene, x, y, w, h, style) {
  const g = scene.add.graphics();
  drawPanel(g, x, y, w, h, style);
  return g;
}

// Rounded bar: dark track, coloured fill (0..1) with a light stripe on top, dark border.
export function drawBar(g, x, y, w, h, fill, color) {
  const b = config.ui.bar, r = Math.min(b.radius, h / 2), fw = w * Phaser.Math.Clamp(fill, 0, 1);
  fillRounded(g.fillStyle(b.bg, b.bgAlpha), x, y, w, h, r);
  if (fw > 0) {
    // A fill thinner than the corners is drawn as a plain rectangle, a rounded one would bulge out of the track.
    if (fw < r * 2) g.fillStyle(color).fillRect(x, y + 1, fw, h - 2);
    else fillRounded(g.fillStyle(color), x, y, fw, h, r);
    if (fw > r * 2) g.fillStyle(0xffffff, b.shineAlpha).fillRect(x + r, y + 2, fw - r * 2, Math.max(1, h * 0.25));
  }
  strokeRounded(g.lineStyle(b.borderWidth, b.borderColor), x, y, w, h, r);
}

// Rows of a window split into pages: as many as fit in `room` px (less the pager when one page is not enough).
// c: { rowHeight, rowGap, columns, gap, pagerHeight }. Returns the page (clamped), the page count, the rows shown and
// a full page's height (every page as tall, so what is under the rows stays put).
export function pageRows(list, page, room, c) {
  const step = c.rowHeight + c.rowGap, fit = (r) => Math.max(1, Math.floor((r + c.rowGap) / step)) * c.columns;
  let perPage = fit(room);
  if (perPage < list.length) perPage = fit(room - c.gap - c.pagerHeight);
  const pages = Math.ceil(list.length / perPage), p = Phaser.Math.Clamp(page, 0, pages - 1);
  return { page: p, pages, shown: list.slice(p * perPage, (p + 1) * perPage), height: Math.ceil((pages > 1 ? perPage : list.length) / c.columns) * step - c.rowGap };
}

// "<  Strona 1/3  >" centred on (cx, y), the arrow keys too; turn(-1 | 1) changes the page.
// c: { pagerHeight, pagerButton, pagerFontSize, padding }. Returns what it drew (windows move it with their panel).
export function pager(scene, cx, y, page, pages, turn, c) {
  const pw = c.pagerButton, opts = (on) => ({ width: pw, height: c.pagerHeight, fontSize: c.pagerFontSize, variant: on ? 'secondary' : 'disabled' });
  const label = scene.add.text(cx, y, `Strona ${page + 1}/${pages}`, font(c.pagerFontSize, { fontStyle: 'bold' })).setOrigin(0.5);
  const prev = button(scene, cx - label.width / 2 - c.padding - pw / 2, y, '<', () => turn(-1), opts(page > 0));
  const next = button(scene, cx + label.width / 2 + c.padding + pw / 2, y, '>', () => turn(1), opts(page < pages - 1));
  scene.input.keyboard.on('keydown-LEFT', () => turn(-1));
  scene.input.keyboard.on('keydown-RIGHT', () => turn(1));
  return [label, prev, next];
}

// Button: a container at (x, y) (its middle) with a rounded face, a shadow and a label.
// variant: 'primary' (green, the main action), 'secondary' (dark, the rest: Wróć, side screens) or 'disabled' (grey, not clickable). Hover lightens, a press squashes it.
// opts: { width, height, fontSize, variant, onRelease }. onRelease: onClick on the finger's release instead of the press,
// for a button that opens a window (the privacy page, Google's sign-in): phones block windows opened on the press.
// The container gets setLabel(text) and setVariant(variant).
export function button(scene, x, y, label, onClick, opts = {}) {
  const b = config.ui.button, size = opts.fontSize ?? b.fontSize;
  const text = scene.add.text(0, 0, label, font(size, { fontStyle: 'bold', align: 'center' })).setOrigin(0.5); // a label may have two lines
  const w = opts.width ?? text.width + b.padX * 2, h = opts.height ?? text.height + b.padY * 2;
  const g = scene.add.graphics();
  const c = scene.add.container(x, y, [g, text]).setSize(w, h);
  let variant = opts.variant ?? 'primary', hover = false, pressed = false;
  const look = () => (variant === 'primary' ? b : b[variant]);
  const draw = () => {
    const l = look();
    g.clear();
    fillRounded(g.fillStyle(0x000000, 0.4), -w / 2 + b.shadow, -h / 2 + b.shadow, w, h, b.radius);
    fillRounded(g.fillStyle(hover ? l.hover : l.color), -w / 2, -h / 2, w, h, b.radius);
    fillRounded(g.fillStyle(0xffffff, 0.15), -w / 2 + 3, -h / 2 + 3, w - 6, h / 2 - 3, { tl: b.radius - 3, tr: b.radius - 3, bl: 0, br: 0 });
    strokeRounded(g.lineStyle(2, l.border), -w / 2, -h / 2, w, h, b.radius);
    setColor(text, l.text);
  };
  c.setInteractive({ useHandCursor: true })
    .on('pointerover', () => { hover = variant !== 'disabled'; draw(); })
    .on('pointerout', () => { hover = pressed = false; draw(); })
    .on('pointerdown', () => {
      if (variant === 'disabled') return;
      scene.tweens.add({ targets: c, scaleX: b.pressScale, scaleY: b.pressScale, duration: b.pressMs, yoyo: true });
      if (opts.onRelease) pressed = true;
      else onClick();
    })
    .on('pointerup', () => {
      if (pressed && variant !== 'disabled') onClick();
      pressed = false;
    });
  c.setLabel = (s) => { text.setText(s); return c; };
  c.setVariant = (v) => {
    variant = v;
    c.input.cursor = v === 'disabled' ? 'default' : 'pointer';
    draw();
    return c;
  };
  c.setVariant(variant);
  return c;
}
