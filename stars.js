// 星图:每篇文章是一颗星。数据由 build.js 内联在页面的 #data 里
// 编码:亮度 = 篇幅,色温 = 新旧(老文章暖橙,新文章冷白),星座 = 分组,α β γ = 星座内按篇幅排名,
//      十字星芒 = 首页精选,虚线 = 系列的阅读顺序;每颗星还有一个音(chime.js)。纯 Canvas 2D,不依赖第三方库
// 两处用到:星图页(body[data-sky=page],本文件加载后自动挂上)和首页小屋上方的那片天(world.js 调 mountSky)
import { createChime, voiceOf } from './chime.js';
const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mix = (a, b, t) => a.map((v, i) => Math.round(lerp(v, b[i], t)));
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const MOON = [233, 237, 246], LAMP = [242, 180, 95], INK = '#050a18';
const GREEK = 'αβγδεζηθικλμνξοπρστυφχψω';
export const TINT = { iOS: [106, 168, 255], Agent: [179, 145, 255], Testing: [79, 214, 180], Tools: [240, 154, 138] };
const SPARE = [[159, 208, 255], [255, 210, 122], [195, 232, 141], [255, 156, 194]];

/* ---------- 工具:随机数以文章 / 分组名为种子,每次打开形状都一样 ---------- */
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
// 色温 → RGB(Tanner Helland 的近似公式)
function kelvin(k) {
  const t = k / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * (t - 60) ** -0.1332; g = 288.12 * (t - 60) ** -0.0755; b = 255; }
  return [r, g, b].map((v) => Math.round(clamp(v, 0, 255)));
}
// 值噪声 + 分形叠加,画星云和银河(首页的云也用它)
export function noise(seed) {
  const h = (x, y) => {
    let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi;
    const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
  };
}
export const fbm = (n, x, y, oct = 5) => {
  let s = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += amp * n(x * f, y * f); f *= 2.03; amp *= 0.5; }
  return s / (1 - 0.5 ** oct);
};

/* ---------- 数据 ---------- */
const toYear = (d) => {
  const [y, m, dd] = String(d || '').split(/[.\-/]/).map(Number);
  return (y || 2000) + ((m || 6) - 1) / 12 + ((dd || 15) - 1) / 365;
};
if (document.body.dataset.sky === 'page') mountSky();

/* opt.world:挂在首页。这时星图是小屋上方的那片天,镜头由 world.js 推着走:
     underlay / overlay(ctx, now, W, H)  在星空下面 / 上面画首页自己的东西(天色、云、深空)
     edge.wheel(e) / edge.move(dy) / edge.end()  没放大时的滚轮和上下拖拽交给首页去升降镜头
     onEscape()  没有选中、没有在长曝光时按 Esc
     chime  首页「环境音」那套声音
   返回控制接口;星图页返回 null */
export function mountSky(opt = {}) {
  const stars = (opt.data || JSON.parse($('#data')?.textContent || '[]'))
    // 数据里的 r 是阅读时长,挪到 read,r 留给星的半径
    .map((p) => ({ ...p, g: p.g || '其他', read: p.r, year: toYear(p.d) }))
    .sort((a, b) => a.year - b.year);
  if (!stars.length) return null;
  const WORLD = !!opt.world;
  const chime = WORLD ? opt.chime || null : createChime();
  const canvas = $('#sky'), ctx = canvas.getContext('2d');
  const card = $('#card'), tip = $('#tip'), say = $('#say'), empty = $('#empty');
  const timeInput = $('#time'), whenEl = $('#when'), qInput = $('#q'), find = $('.find'), expBtn = $('#exposure');
  // 一镜到底(templates/vt.js):这次导航带来的镜头。星图负责 ascend(飞来的星落定后才开场)和 surface(对准返回的那颗星)
  const VT = window.fatbruinVT, incoming = VT?.peek() || null;
  const revealable = 'onpagereveal' in window && !REDUCED;
  // 首页模式下整片星空在屏幕上的平移和显隐,由 world.js 设置(setView):y 升降时上下挪,px / py 随鼠标的视差,
  // bg / neb / a 分别是背景星、银河、文章星(连同连线、名字、流星)的不透明度。星图自己的镜头 cam 不受影响
  const view = { y: 0, px: 0, py: 0, bg: 1, neb: 1, a: 1 };
  // 首页模式下只有镜头停在天上时才响应悬停、点击和键盘
  let active = !WORLD;

  /* ---------- 星:颜色、大小、拜耳名 ---------- */
  const Y0 = stars[0].year, Y1 = stars[stars.length - 1].year;
  const T_MIN = Y0 - 0.12, T_MAX = Y1 + 0.06;
  for (const s of stars) {
    // 色温从 2900K 到 12000K,再往远离白色的方向推一把,让新旧一眼可辨
    const age = (s.year - Y0) / Math.max(0.01, Y1 - Y0);
    s.rgb = kelvin(2900 + age * 9100).map((v) => Math.round(clamp(255 + (v - 255) * 1.35, 0, 255)));
    const size = Math.sqrt(Math.min(s.n || 300, 21000) / 21000);
    s.r = 1.4 + 3.6 * size;
    s.voice = voiceOf(s.g, age, size);
    s.phase = ((hash(s.id) % 1000) / 1000) * Math.PI * 2;
    s.on = false; s.onAt = -1e9; s.lit = 0; s.match = true;
    s.sprite = sprite(s.rgb);
  }
  const groups = [...new Set(stars.map((s) => s.g))]
    .map((name, i) => {
      const list = stars.filter((s) => s.g === name);
      const tint = TINT[name] || SPARE[i % SPARE.length];
      [...list].sort((a, b) => (b.n || 0) - (a.n || 0)).forEach((s, k) => { s.bayer = GREEK[k] || String(k + 1); s.tint = tint; });
      return { name, list, tint, mean: list.reduce((a, s) => a + s.year, 0) / list.length };
    })
    .sort((a, b) => a.mean - b.mean);
  const series = new Map();
  for (const s of stars) if (s.se) (series.get(s.se) || series.set(s.se, []).get(s.se)).push(s);
  for (const list of series.values()) list.sort((a, b) => (a.si || 0) - (b.si || 0));

  function sprite(rgb) {
    const S = 96, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const c = cv.getContext('2d'), g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.06, rgba(mix([255, 255, 255], rgb, 0.3), 0.95));
    g.addColorStop(0.12, rgba(rgb, 0.8));
    g.addColorStop(0.3, rgba(rgb, 0.2));
    g.addColorStop(0.62, rgba(rgb, 0.045));
    g.addColorStop(1, rgba(rgb, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
    return cv;
  }

  /* ---------- 布局:星座按平均年代从左到右沿银河排开,组内老文章在中心、新文章向外旋出 ---------- */
  let edges = [], portrait = null;
  function layout(isPortrait) {
    portrait = isPortrait;
    const k = groups.length;
    groups.forEach((g, i) => {
      const t = k === 1 ? 0.5 : i / (k - 1);
      const cx = (i - (k - 1) / 2) * 470;
      const cy = k === 1 ? 0 : 30 - 60 * t + (i % 2 ? -1 : 1) * 175;
      const R = 70 + 46 * Math.sqrt(g.list.length);
      const rand = rng(hash(g.name)), rot = rand() * Math.PI * 2, an = 0.78 + rand() * 0.44;
      const c = (R / Math.sqrt(g.list.length + 0.5)) * 0.95;
      g.list.forEach((s, j) => {
        const rr = c * Math.sqrt(j + 0.6), th = j * 2.39996 + rot;
        s.wx = cx + Math.cos(th) * rr * an + (rand() - 0.5) * c * 0.55;
        s.wy = cy + (Math.sin(th) * rr) / an + (rand() - 0.5) * c * 0.55;
      });
      relax(g.list, c * 0.62);
      Object.assign(g, { cx, cy, R });
    });
    // 竖屏:整片天旋转 90°,老星座在上、新星座靠近地平线
    if (isPortrait) {
      for (const s of stars) [s.wx, s.wy] = [-s.wy, s.wx];
      for (const g of groups) [g.cx, g.cy] = [-g.cy, g.cx];
    }
    for (const g of groups) {
      let x0 = Infinity, y0 = Infinity;
      for (const s of g.list) { x0 = Math.min(x0, s.wx); y0 = Math.min(y0, s.wy); }
      g.lx = x0; g.ly = y0;
    }
    edges = groups.flatMap((g) => mst(g.list));
  }
  function relax(list, dmin) {
    for (let it = 0; it < 40; it++) {
      let moved = false;
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        const A = list[a], B = list[b];
        let dx = B.wx - A.wx, dy = B.wy - A.wy;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d >= dmin) continue;
        const push = (dmin - d) / 2;
        dx /= d; dy /= d;
        A.wx -= dx * push; A.wy -= dy * push; B.wx += dx * push; B.wy += dy * push;
        moved = true;
      }
      if (!moved) break;
    }
  }
  // 星座连线:最小生成树,形状最像真的星座
  function mst(list) {
    const n = list.length, inTree = new Array(n).fill(false), best = new Array(n).fill(Infinity), par = new Array(n).fill(-1), out = [];
    best[0] = 0;
    for (let k = 0; k < n; k++) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!inTree[i] && (u < 0 || best[i] < best[u])) u = i;
      inTree[u] = true;
      if (par[u] >= 0) out.push(list[par[u]].year <= list[u].year ? [list[par[u]], list[u]] : [list[u], list[par[u]]]);
      for (let v = 0; v < n; v++) {
        if (inTree[v]) continue;
        const d = Math.hypot(list[u].wx - list[v].wx, list[u].wy - list[v].wy);
        if (d < best[v]) { best[v] = d; par[v] = u; }
      }
    }
    return out;
  }
  function bounds(list = stars) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of list) { x0 = Math.min(x0, s.wx); x1 = Math.max(x1, s.wx); y0 = Math.min(y0, s.wy); y1 = Math.max(y1, s.wy); }
    return { x0: x0 - 50, y0: y0 - 60, x1: x1 + 50, y1: y1 + 40 };
  }

  /* ---------- 镜头 ---------- */
  let W = 0, H = 0, DPR = 1, groundH = 100, skyTop = 90, side = 24, fitZ = 1, userMoved = false;
  const cam = { x: 0, y: 0, z: 1 };
  const viewCY = () => skyTop + (H - groundH - skyTop) / 2;
  const sx = (wx) => W / 2 + (wx - cam.x) * cam.z + view.px;
  const sy = (wy) => viewCY() + (wy - cam.y) * cam.z + view.y + view.py;
  const toWorld = (x, y) => [cam.x + (x - view.px - W / 2) / cam.z, cam.y + (y - view.y - view.py - viewCY()) / cam.z];
  const zr = () => cam.z / fitZ;
  const rScale = () => clamp(Math.sqrt(zr()), 0.8, 2.6);
  // 缩放范围:最小是「刚好放下全部星座」的 0.8 倍,再小只剩空天
  const ZMIN = 0.8, ZMAX = 9;
  function fitTo(list = stars, pad = 1) {
    const b = bounds(list);
    const z = Math.min((W - side * 2) / (b.x1 - b.x0), (H - groundH - skyTop - 20) / (b.y1 - b.y0)) * pad;
    return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, z };
  }
  function zoomAt(x, y, f) {
    const [wx, wy] = toWorld(x, y);
    cam.z = clamp(cam.z * f, fitZ * ZMIN, fitZ * ZMAX);
    cam.x = wx - (x - W / 2) / cam.z;
    cam.y = wy - (y - viewCY()) / cam.z;
  }
  // 两条约束取交集:镜头中心落在星座范围内(放大后不会拖进一片空天),
  // 视野不越出星云铺到的范围 cover(缩小、拖到最边都不会露出没有背景的地方)
  function clampCam() {
    const b = bounds(), c = cover || b, hx = W / 2 / cam.z, top = viewCY() / cam.z, bot = (H - viewCY()) / cam.z;
    const x0 = Math.max(b.x0, c.x0 + hx), x1 = Math.min(b.x1, c.x1 - hx), y0 = Math.max(b.y0, c.y0 + top), y1 = Math.min(b.y1, c.y1 - bot);
    cam.x = x0 > x1 ? (x0 + x1) / 2 : clamp(cam.x, x0, x1);
    cam.y = y0 > y1 ? (y0 + y1) / 2 : clamp(cam.y, y0, y1);
  }
  let fly = null, inertia = null;
  // 目标先按 clampCam 收进范围,飞行路径的终点就是最终停下的位置,不会到头再被拽一下
  function flyTo(x, y, z, dur = 900) {
    const from = { ...cam };
    Object.assign(cam, { x, y, z: clamp(z, fitZ * ZMIN, fitZ * ZMAX) });
    clampCam();
    const to = { ...cam };
    Object.assign(cam, from);
    fly = { t0: performance.now(), dur: REDUCED ? 0 : dur, from, to };
    inertia = null;
  }
  function focusStar(s, dur = 900) {
    const z = Math.max(cam.z, fitZ * 2.2);
    const mobile = W <= 640;
    const fx = mobile ? W / 2 : W * 0.38, fy = mobile ? skyTop + (H * 0.5 - skyTop) * 0.55 : viewCY();
    flyTo(s.wx - (fx - W / 2) / z, s.wy - (fy - viewCY()) / z, z, dur);
    // 瞬时对准:当帧就把镜头放到位(从文章返回时,首帧就得是离开时的样子)
    if (!dur) { Object.assign(cam, fly.to); fly = null; }
  }

  /* ---------- 星云、银河与背景星 ---------- */
  let neb = null, nebRect = null, nebAt = 0, dust = [], bg = [], cover = null;
  // cover:缩到最小时整屏能看到的天空,四周再留 400 的余量供平移。星云按它铺,镜头也不许越出它
  function needCover() {
    const b = bounds(), minZ = fitZ * ZMIN, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, m = 400;
    const hx = W / 2 / minZ, top = viewCY() / minZ, bot = (H - viewCY()) / minZ;
    return { x0: Math.min(b.x0, cx - hx) - m, x1: Math.max(b.x1, cx + hx) + m, y0: Math.min(b.y0, cy - top) - m, y1: Math.max(b.y1, cy + bot) + m };
  }
  const contains = (a, b) => a && b.x0 >= a.x0 && b.x1 <= a.x1 && b.y0 >= a.y0 && b.y1 <= a.y1;
  function buildNebula() {
    const scale = 6, x0 = cover.x0, y0 = cover.y0;
    const w = Math.ceil((cover.x1 - x0) / scale), h = Math.ceil((cover.y1 - y0) / scale);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const c2 = cv.getContext('2d'), img = c2.createImageData(w, h), px = img.data;
    // 银河:穿过第一个和最后一个星座中心的一条带
    const A = groups[0], B = groups[groups.length - 1];
    let ux = B.cx - A.cx, uy = B.cy - A.cy;
    if (groups.length === 1) { ux = 1; uy = -0.4; }
    const L = Math.hypot(ux, uy) || 1;
    ux /= L; uy /= L;
    const nx = -uy, ny = ux, ox = (A.cx + B.cx) / 2, oy = (A.cy + B.cy) / 2;
    const n1 = noise(11), n2 = noise(23), n3 = noise(37);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const wx = x0 + i * scale, wy = y0 + j * scale;
        const t = (wx - ox) * ux + (wy - oy) * uy, d = (wx - ox) * nx + (wy - oy) * ny;
        const f1 = fbm(n1, wx / 260, wy / 260, 4), f2 = fbm(n2, wx / 110, wy / 110, 5);
        const bw = 220 * (0.65 + 0.7 * f1);
        let band = Math.exp(-((d / bw) ** 2)) * (0.35 + 0.65 * f2 * f2 * 1.4);
        if (band > 0.01) {
          const lane = Math.exp(-(((d - 46 * Math.sin(t / 360)) / 30) ** 2)) * (0.35 + 0.65 * fbm(n3, wx / 70, wy / 70, 4));
          band *= 1 - 0.75 * lane;
        }
        const warm = Math.exp(-((d / 130) ** 2));
        let r = band * lerp(118, 236, warm) * 0.34, g = band * lerp(146, 212, warm) * 0.34, bl = band * lerp(214, 190, warm) * 0.34;
        for (const gr of groups) {
          const dd = Math.hypot(wx - gr.cx, wy - gr.cy) / (gr.R * 1.4);
          if (dd > 2.4) continue;
          const q = Math.exp(-dd * dd) * (0.15 + f1 * f2 * 1.7) * 0.2;
          r += gr.tint[0] * q; g += gr.tint[1] * q; bl += gr.tint[2] * q;
        }
        // 最外 5% 渐隐到零:正常看不到这一圈,万一越界也只是慢慢变淡,不会出现一条硬边
        const e = Math.min(1, Math.min(i, w - 1 - i) / (w * 0.05), Math.min(j, h - 1 - j) / (h * 0.05)), fade = e * e * (3 - 2 * e);
        const o = (j * w + i) * 4;
        px[o] = r * fade; px[o + 1] = g * fade; px[o + 2] = bl * fade; px[o + 3] = 255;
      }
    }
    c2.putImageData(img, 0, 0);
    neb = cv;
    nebRect = { x0, y0, x1: x0 + w * scale, y1: y0 + h * scale, w: w * scale, h: h * scale, scale };
    nebAt = performance.now();
    // 银河里的细碎星尘,沿银河撒满整个 cover
    const rand = rng(99), T = Math.hypot(nebRect.w, nebRect.h) / 2;
    dust = [];
    for (let k = 0; k < 1800; k++) {
      const t = (rand() * 2 - 1) * T, d = gauss(rand) * 150, x = ox + ux * t + nx * d, y = oy + uy * t + ny * d;
      if (x > nebRect.x0 && x < nebRect.x1 && y > nebRect.y0 && y < nebRect.y1) dust.push({ x, y, a: 0.12 + rand() * 0.45, s: 0.4 + rand() * 0.6 });
    }
  }
  const BG_COLORS = [3400, 4800, 6200, 8000, 10500].map((k) => `rgb(${kelvin(k).join(',')})`);
  function makeBg() {
    const rand = rng(7), n = Math.round(clamp((W * H) / 850, 500, 1900));
    bg = Array.from({ length: n }, () => ({
      u: rand(), v: rand(), d: 0.15 + rand() * 0.5, s: 0.35 + rand() ** 3 * 1.25, a: 0.18 + rand() * 0.6,
      c: Math.floor(rand() * BG_COLORS.length), tw: rand() < 0.35 ? 0.6 + rand() * 2 : 0, ph: rand() * 6.28,
    }));
  }
  // 背景星在屏幕空间:先随缩放从屏幕中心轻微展开、加上平移视差,再折回比屏幕大一圈的瓦片里。
  // 先展开后折回,缩小时不会向中心收拢、在屏幕边上空出一条
  // 首页升降和视差的平移,背景星只跟一小部分:它们在更远处
  function bgPos(b) {
    const TW = W + 120, TH = H + 120, k = 1 + (zr() - 1) * b.d * 0.25;
    let x = (TW / 2 + (b.u - 0.5) * TW * k - cam.x * cam.z * b.d * 0.3 + view.px * b.d) % TW;
    let y = (TH / 2 + (b.v - 0.5) * TH * k - cam.y * cam.z * b.d * 0.3 + (view.y * 0.35 + view.py) * b.d) % TH;
    if (x < 0) x += TW;
    if (y < 0) y += TH;
    return [x - 60, y - 60];
  }

  /* ---------- 地平线:山、小屋、看星星的熊 ---------- */
  let skyCv = null, groundCv = null;
  const bear = { x: 0, y: 0, w: 0, h: 0, ang: -0.9 }, cabin = { x: 0, y: 0 };
  // 首页上方那片天没有地平线:小屋就在下面
  const bearImg = new Image();
  if (!WORLD) {
    bearImg.src = new URL('scene/mascot-idle.webp', import.meta.url).href;
    bearImg.onload = () => { if (W) { drawGround(); dirty(300); } };
  }
  const hill = (x, near) => H - groundH + (near ? 30 + 13 * Math.sin(x * 0.0031 + 2.2) + 6 * Math.sin(x * 0.012 + 0.5) : 12 + 15 * Math.sin(x * 0.0042 + 1) + 7 * Math.sin(x * 0.011));
  function placeGround() {
    bear.h = clamp(groundH * 0.62, 50, 80);
    bear.w = (bear.h * 340) / 373;
    bear.x = clamp(W * 0.06, 14, 110);
    bear.y = hill(bear.x + bear.w / 2, 1) + 8 - bear.h;
    cabin.x = W - clamp(W * 0.09, 44, 150);
    cabin.y = hill(cabin.x, 0);
  }
  function layer() {
    const cv = document.createElement('canvas');
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    const c = cv.getContext('2d');
    c.scale(DPR, DPR);
    return [cv, c];
  }
  function makeSky() {
    const [cv, c] = layer();
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#060c20');
    g.addColorStop(0.55, '#0c1934');
    g.addColorStop(1, '#203659');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    // 小屋窗口一带的暖光
    const r = c.createRadialGradient(cabin.x, H - groundH, 0, cabin.x, H - groundH, Math.max(W, H) * 0.42);
    r.addColorStop(0, 'rgba(242,180,95,.11)');
    r.addColorStop(1, 'rgba(242,180,95,0)');
    c.fillStyle = r;
    c.fillRect(0, 0, W, H);
    skyCv = cv;
  }
  function drawGround() {
    const [cv, c] = layer();
    const ridge = (near, color) => {
      c.beginPath();
      c.moveTo(0, H);
      for (let x = 0; x <= W + 8; x += 8) c.lineTo(x, hill(x, near));
      c.lineTo(W, H);
      c.closePath();
      c.fillStyle = color;
      c.fill();
    };
    ridge(0, '#0b1530');
    // 远山上的小屋,窗口亮着灯
    const s = clamp(groundH / 110, 0.75, 1.2);
    c.save();
    c.translate(cabin.x, cabin.y + 3);
    c.scale(s, s);
    const glow = c.createRadialGradient(-4, -15, 0, -4, -15, 54);
    glow.addColorStop(0, 'rgba(242,180,95,.5)');
    glow.addColorStop(1, 'rgba(242,180,95,0)');
    c.fillStyle = glow;
    c.fillRect(-60, -70, 120, 110);
    c.fillStyle = '#0b1530';
    c.beginPath();
    c.moveTo(-23, 0); c.lineTo(-23, -22); c.lineTo(0, -41); c.lineTo(23, -22); c.lineTo(23, 0);
    c.closePath();
    c.fill();
    c.fillRect(9, -40, 6, 13);
    c.fillStyle = '#f2b45f';
    c.fillRect(-10, -18, 9, 8);
    c.restore();
    ridge(1, INK);
    // 熊:看板娘的剪影,坐在近处的山坡上
    if (bearImg.complete && bearImg.naturalWidth) {
      const t = document.createElement('canvas');
      t.width = Math.ceil(bear.w * DPR); t.height = Math.ceil(bear.h * DPR);
      const tc = t.getContext('2d');
      tc.drawImage(bearImg, 0, 0, t.width, t.height);
      tc.globalCompositeOperation = 'source-in';
      tc.fillStyle = INK;
      tc.fillRect(0, 0, t.width, t.height);
      c.drawImage(t, bear.x, bear.y, bear.w, bear.h);
    }
    groundCv = cv;
  }
  // 望远镜对准鼠标悬停或选中的那颗星
  function scopeTarget() {
    const px = bear.x + bear.w * 0.72, py = bear.y + bear.h * 0.44;
    const t = exposure ? pole : selected || hovered ? { x: sx((selected || hovered).wx), y: sy((selected || hovered).wy) } : null;
    const want = t ? Math.atan2(t.y - py, t.x - px) : -0.9;
    return [px, py, clamp(want, -Math.PI + 0.35, -0.12)];
  }
  function drawScope() {
    if (!bearImg.naturalWidth) return;
    const [px, py] = scopeTarget();
    const L = bear.h * 0.56, w0 = bear.h * 0.06, w1 = bear.h * 0.1;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(bear.ang);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(-L * 0.22, -w0); ctx.lineTo(L, -w1); ctx.lineTo(L, w1); ctx.lineTo(-L * 0.22, w0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = rgba(LAMP, 0.85);
    ctx.beginPath();
    ctx.arc(L, 0, w1 * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /* ---------- 状态 ---------- */
  let tCut = -Infinity, play = null, hovered = null, selected = null, query = '', wished = false, diving = false, instantFocus = false;
  let exposure = null, meteors = [], nextMeteor = performance.now() + 6000 + Math.random() * 6000;
  let dirtyUntil = 0, flashUntil = 0, last = 0, lastDraw = 0, lastInput = 0, cardW = 340, cardH = 220, pending = null;
  const pole = { x: 0, y: 0 };
  const dirty = (ms = 400) => { lastInput = performance.now(); dirtyUntil = Math.max(dirtyUntil, lastInput + ms); };
  // 30 秒没有操作就停笔:不再闪烁、不放流星,主线程歇着,一动鼠标或按键再醒
  const IDLE_MS = 30000;
  const idle = (now) => now - lastInput > IDLE_MS;

  /* ---------- 声音:每颗星一个音(chime.js),没开声音时这些调用什么都不做 ---------- */
  const ring = (s, gain = 1, opts) => chime?.bell({ f: s.voice.f, g: s.voice.g * gain, d: s.voice.d * Math.min(1, 0.4 + gain) }, opts);

  /* ---------- 开场:按时间顺序逐颗点亮 ---------- */
  function startIntro(delay = 450) {
    if (exposure) toggleExposure();
    select(null);
    for (const s of stars) { s.on = false; s.lit = 0; s.onAt = -1e9; }
    play = { t0: performance.now() + delay, dur: clamp(stars.length * 135, 2600, 7500) };
    tCut = -Infinity;
    dirty();
  }
  function finishIntro() {
    if (!play) return;
    play = null;
    tCut = Infinity;
    const now = performance.now();
    for (const s of stars) if (!s.on) { s.on = true; s.onAt = now - 2000; }
    setTime(T_MAX, true);
    afterIntro();
  }
  function afterIntro() {
    if (pending) { select(pending, { instant: instantFocus }); pending = null; }
  }

  /* ---------- 时间刻度 ---------- */
  const t2v = (t) => clamp(((t - T_MIN) / (T_MAX - T_MIN)) * 1000, 0, 1000);
  function setTime(t, full) {
    timeInput.value = full ? 1000 : t2v(t);
    const text = full || t >= Y1 ? '至今' : `${Math.floor(t)} 年 ${Math.floor((t % 1) * 12) + 1} 月`;
    if (whenEl.textContent !== text) { whenEl.textContent = text; timeInput.setAttribute('aria-valuetext', text); }
  }
  (function ticks() {
    let html = '';
    for (let y = Math.ceil(T_MIN); y <= Math.floor(Y1); y++) html += `<span class="${y % 2 ? 'odd' : ''}" style="left:${((y - T_MIN) / (T_MAX - T_MIN)) * 100}%">${y}</span>`;
    $('#ticks').innerHTML = html;
  })();
  timeInput.addEventListener('input', () => {
    if (play) { play = null; afterIntro(); }
    const v = +timeInput.value;
    tCut = v >= 999 ? Infinity : lerp(T_MIN, T_MAX, v / 1000);
    setTime(tCut, v >= 999);
    dirty(900);
  });
  // 不能直接把 startIntro 当监听函数:点击事件会被当成 delay,开场时刻算成字符串,星全灭了再也不亮
  $('#replay').addEventListener('click', () => startIntro());

  /* ---------- 选中、悬停与卡片 ---------- */
  const dateText = (d) => {
    const [y, m, dd] = String(d).split(/[.\-/]/).map(Number);
    return `${y} 年${m ? ` ${m} 月` : ''}${dd ? ` ${dd} 日` : ''}`;
  };
  function select(s, opts = {}) {
    const was = selected;
    selected = s;
    wished = !!opts.wish;
    if (!s) {
      card.hidden = true;
      // 首页的锚点归小屋的路由管(#stars 是这片天),选星不碰它
      if (!WORLD && location.hash) history.replaceState(null, '', location.pathname + location.search);
      // 关掉卡片就把镜头拉回整片天(选星时推近过,卡片开着时滚轮又是锁住的)
      if (was && !opts.keep) { const f = fitTo(); flyTo(f.x, f.y, f.z, 700); userMoved = false; }
      dirty();
      return;
    }
    if (!opts.instant) ring(s, 1.25);
    tip.hidden = true;
    const ser = s.se ? `<p class="series">「${esc(s.se)}」第 ${s.si} 篇，共 ${s.sn} 篇。</p>` : '';
    card.innerHTML =
      (wished ? '<p class="wish">流星落在这里。</p>' : '') +
      `<p class="bayer"><b>${s.bayer}</b>${esc(s.g)}</p>` +
      `<h2>${esc(s.t)}</h2>` +
      `<p class="dated">写于 ${dateText(s.d)}，约 ${esc(s.read || '几分钟')}读完。</p>` +
      (s.s ? `<p class="sum">${esc(s.s)}</p>` : '') +
      ser +
      `<div class="acts"><a class="go" href="${esc(s.u)}">读这篇</a><span class="keys">← → 按时间换一颗</span></div>` +
      '<button class="x" type="button" aria-label="关闭">×</button>';
    card.querySelector('.x').addEventListener('click', () => select(null));
    // 读这篇:记下这颗星在屏幕上的位置,文章页以它为圆心展开(一镜到底 dive)
    card.querySelector('.go').addEventListener('click', () => {
      VT?.note({ k: 'dive', to: new URL(s.u, location.href).pathname, x: Math.round(sx(s.wx)), y: Math.round(sy(s.wy)) });
    });
    card.hidden = false;
    cardW = card.offsetWidth;
    cardH = card.offsetHeight;
    // 锚点没变就不碰历史记录:页面揭幕前改 URL 会让跨页过渡作废
    const hash = '#' + encodeURIComponent(s.id);
    if (!WORLD && location.hash !== hash) history.replaceState(null, '', hash);
    focusStar(s, opts.instant ? 0 : 900);
    dirty(1200);
  }
  function setHover(s) {
    if (s === hovered) return;
    hovered = s;
    canvas.style.cursor = s ? 'pointer' : '';
    if (s && s !== selected) { tip.innerHTML = `${esc(s.t)}<i>${esc(s.d)}</i>`; tip.hidden = false; ring(s, 0.45, { throttle: 90 }); }
    else tip.hidden = true;
    dirty(600);
  }
  function step(dir) {
    const vis = stars.filter((s) => s.on && s.match);
    if (!vis.length) return;
    let i = selected ? vis.indexOf(selected) : -1;
    i = i < 0 ? (dir > 0 ? 0 : vis.length - 1) : (i + dir + vis.length) % vis.length;
    select(vis[i]);
  }
  function randomStar(wish) {
    const vis = stars.filter((s) => s.on && s !== selected);
    if (vis.length) select(vis[Math.floor(Math.random() * vis.length)], { wish });
  }
  function hitStar(x, y) {
    let best = null, bd = Infinity;
    for (const s of stars) {
      if (s.lit < 0.5) continue;
      const d = Math.hypot(sx(s.wx) - x, sy(s.wy) - y);
      if (d < Math.max(16, s.r * rScale() * 3) && d < bd) { bd = d; best = s; }
    }
    return best;
  }
  const inBear = (x, y) => bearImg.naturalWidth && x > bear.x && x < bear.x + bear.w && y > bear.y && y < bear.y + bear.h * 0.9;

  /* ---------- 熊说话:解释星图怎么读 ---------- */
  const LINES = ['这片天上的每颗星，都是我写下的一篇。', 'α 是一个星座里最亮的那颗，也就是写得最长的那篇。', '带十字光芒的，是挂在小屋首页的那几篇。', '按「长曝光」，我给你拍一张星轨。'];
  let line = 0, sayTimer = 0;
  function bearSay(next) {
    if (next) line = (line + 1) % LINES.length;
    say.textContent = LINES[line];
    say.style.left = `${Math.round(bear.x + bear.w * 0.35)}px`;
    say.style.top = `${Math.round(bear.y - 10)}px`;
    say.hidden = false;
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => { say.hidden = true; }, 4200);
  }

  /* ---------- 搜索 ---------- */
  function applyQuery(v) {
    query = v.trim().toLowerCase();
    let n = 0;
    for (const s of stars) {
      s.match = !query || `${s.t} ${s.s || ''} ${s.g} ${s.se || ''}`.toLowerCase().includes(query);
      if (query && s.match) n++;
    }
    empty.hidden = !query || n > 0;
    dirty(700);
  }
  qInput.addEventListener('input', () => applyQuery(qInput.value));
  $('.find-btn').addEventListener('click', () => { find.classList.add('open'); qInput.focus(); });
  qInput.addEventListener('blur', () => { if (!qInput.value) find.classList.remove('open'); });

  /* ---------- 长曝光:快门打开后星空绕天极转,地平线不动 ---------- */
  const trail = document.createElement('canvas'), tctx = trail.getContext('2d');
  const EXPO_SECONDS = 24;
  function toggleExposure() {
    if (play) finishIntro();
    if (!exposure || exposure.closing) {
      select(null);
      setHover(null);
      trail.width = canvas.width; trail.height = canvas.height;
      tctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      tctx.clearRect(0, 0, W, H);
      const f = fitTo();
      flyTo(f.x, f.y, f.z, 700);
      userMoved = false;
      exposure = { t0: performance.now() + 760, phi: 0, closing: 0, sec: -1 };
      document.body.classList.add('exposing');
      expBtn.setAttribute('aria-pressed', 'true');
      chime?.drone('expo', true);
    } else {
      exposure.closing = performance.now();
      exposure.from = exposure.phi;
      chime?.drone('expo', false);
      document.body.classList.remove('exposing');
      expBtn.setAttribute('aria-pressed', 'false');
      expBtn.textContent = '长曝光';
    }
    dirty();
  }
  expBtn.addEventListener('click', toggleExposure);
  const spin = (x, y, a) => {
    const c = Math.cos(a), s = Math.sin(a), dx = x - pole.x, dy = y - pole.y;
    return [pole.x + dx * c - dy * s, pole.y + dx * s + dy * c];
  };
  function paintTrails(a0, a1) {
    const c = tctx;
    c.globalCompositeOperation = 'lighter';
    // 平头线帽:相邻两帧的线段不重叠,轨迹不会一节一节地发亮
    c.lineCap = 'butt';
    const seg = (x, y) => { const [x0, y0] = spin(x, y, -a0), [x1, y1] = spin(x, y, -a1); c.moveTo(x0, y0); c.lineTo(x1, y1); };
    // 背景星只取较亮的一半,按亮度分三档各画一条路径;太密会糊成一片,盖住星座的彩色星轨
    for (const [lo, hi, lw, al] of [[0.45, 0.6, 0.55, 0.16], [0.6, 0.7, 0.7, 0.26], [0.7, 1, 0.9, 0.4]]) {
      c.beginPath();
      for (const b of bg) if (b.a >= lo && b.a < hi) { const [x, y] = bgPos(b); seg(x, y); }
      c.strokeStyle = `rgba(222,230,255,${al})`;
      c.lineWidth = lw;
      c.stroke();
    }
    c.beginPath();
    for (const d of dust) seg(sx(d.x), sy(d.y));
    c.strokeStyle = 'rgba(235,225,210,.07)';
    c.lineWidth = 0.5;
    c.stroke();
    for (const s of stars) {
      if (!s.on) continue;
      c.beginPath();
      seg(sx(s.wx), sy(s.wy));
      c.strokeStyle = rgba(s.rgb, 0.95);
      c.lineWidth = s.r * 1.1;
      c.stroke();
    }
  }
  function expoPhi(now) {
    if (!exposure) return 0;
    if (exposure.closing) return exposure.from * (1 - ease(clamp((now - exposure.closing) / 900, 0, 1)));
    return exposure.phi;
  }

  /* ---------- 输入 ---------- */
  const pointers = new Map();
  let drag = null, pinch = null;
  // 结束拖拽:松开、取消、右键菜单、丢失指针捕获、窗口失焦都走这里
  function endDrag() {
    if (drag?.world) opt.edge?.end();
    drag = null;
    pinch = null;
    pointers.clear();
    canvas.classList.remove('dragging');
  }
  // 首页:没放大时这片天像一页纸,上下拖动和滚动都交给首页升降镜头;放大以后才在星图里平移
  const fitted = () => cam.z <= fitZ * 1.05;
  canvas.addEventListener('pointerdown', (e) => {
    if (!active) return;
    // 只认鼠标左键拖拽:右键会弹系统菜单,菜单吞掉松开事件,拖拽就一直挂着,星图跟着鼠标跑
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (play) finishIntro();
    if (exposure && !exposure.closing) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: cam.z };
      if (drag?.world) opt.edge?.end();
      drag = null;
      return;
    }
    drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), vx: 0, vy: 0, moved: false };
    inertia = null;
    fly = null;
  });
  canvas.addEventListener('pointermove', (e) => {
    lastInput = performance.now();
    // 拖拽中却发现左键已经没按着(松开事件丢了):当场结束,不再跟着鼠标平移
    if (drag && e.pointerType === 'mouse' && !(e.buttons & 1)) endDrag();
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, (pinch.z * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d / cam.z);
      userMoved = true;
      dirty();
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 5) {
        drag.moved = true;
        drag.world = WORLD && fitted();
        canvas.classList.add('dragging');
        setHover(null);
        if (drag.world) opt.edge?.move(e.clientY - drag.sy);
      } else if (drag.world) opt.edge?.move(dy);
      else if (drag.moved) {
        cam.x -= dx / cam.z;
        cam.y -= dy / cam.z;
        const now = performance.now(), dt = Math.max(8, now - drag.t);
        drag.vx = dx / dt; drag.vy = dy / dt; drag.t = now;
        userMoved = true;
        dirty();
      }
      drag.x = e.clientX; drag.y = e.clientY;
      return;
    }
    if (active && e.pointerType === 'mouse' && !(exposure && !exposure.closing)) {
      const s = hitStar(e.clientX, e.clientY);
      setHover(s);
      if (!s) canvas.style.cursor = inBear(e.clientX, e.clientY) ? 'pointer' : '';
    }
  });
  function release(e) {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (!drag) return;
    canvas.classList.remove('dragging');
    if (drag.world) opt.edge?.end();
    else if (!drag.moved) click(e.clientX, e.clientY);
    else if (performance.now() - drag.t < 80 && Math.hypot(drag.vx, drag.vy) > 0.05) inertia = { vx: drag.vx, vy: drag.vy };
    drag = null;
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('contextmenu', endDrag);
  // 正常松开时 release 已清掉拖拽,这里只兜住松开事件没来、捕获却被收走的情况
  canvas.addEventListener('lostpointercapture', () => { if (drag || pinch) endDrag(); });
  addEventListener('blur', endDrag);
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !drag) setHover(null); });
  // 滚轮手势分两类。缩放(以光标为中心):双指捏合(浏览器带 ctrlKey)、Ctrl / ⌘ + 滚轮、普通鼠标滚轮一格一格地滚;
  // 平移:触控板双指滑动、妙控鼠标的细碎增量。以前一律缩放,在触控板上轻轻一滑,星图就朝光标飞
  function notchWheel(e) {
    if (e.deltaMode !== 0) return true;   // 按行 / 按页滚动:传统滚轮
    const d = Math.abs(e.deltaY);
    if (!d || e.deltaX) return false;
    const m = d / 4.000244140625;   // Chrome / macOS 下传统滚轮每格是它的整数倍
    return Math.abs(m - Math.round(m)) < 1e-4 || (Number.isInteger(d) && d >= 100);
  }
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    // 星卡开着时滚轮不起作用,首页里也不带着镜头升降;关掉卡片再滚
    if (active && selected) { e.stopPropagation(); return; }
    // 首页:镜头不在天上时不管,事件照常冒泡给 world.js;在天上但没放大时,除了往上滚轮放大,都交给它升降
    if (!active) return;
    if (WORLD && !e.ctrlKey && !e.metaKey && fitted() && !(notchWheel(e) && e.deltaY < 0)) {
      e.stopPropagation();
      opt.edge?.wheel(e);
      return;
    }
    if (play) finishIntro();
    if (exposure && !exposure.closing) return;
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? H : 1;
    if (e.ctrlKey || e.metaKey || notchWheel(e)) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0016)));
    else { cam.x += (e.deltaX * unit) / cam.z; cam.y += (e.deltaY * unit) / cam.z; }
    userMoved = true;
    fly = null;
    inertia = null;
    dirty();
  }, { passive: false });
  canvas.addEventListener('dblclick', (e) => {
    if (exposure || !active) return;
    const [wx, wy] = toWorld(e.clientX, e.clientY), z = cam.z * 2;
    flyTo(wx - (e.clientX - W / 2) / z, wy - (e.clientY - viewCY()) / z, z, 500);
    userMoved = true;
  });
  function click(x, y) {
    if (inBear(x, y)) { bearSay(!say.hidden); return; }
    const now = performance.now();
    for (const m of meteors) {
      const t = now - m.t0;
      if (Math.hypot(m.x + m.vx * t - x, m.y + m.vy * t - y) < 40) { meteors = []; randomStar(true); return; }
    }
    for (const g of groups) {
      if (g.box && x > g.box[0] && x < g.box[0] + g.box[2] && y > g.box[1] && y < g.box[1] + g.box[3]) {
        const f = fitTo(g.list, 0.8);
        flyTo(f.x, f.y, f.z);
        userMoved = true;
        return;
      }
    }
    const s = hitStar(x, y);
    if (s) select(s);
    else if (selected) select(null);
  }
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // 首页:只在镜头停在天上时响应;↑ ↓ 留给首页升降镜头
    if (!active || (WORLD && (e.key === 'ArrowUp' || e.key === 'ArrowDown'))) return;
    if (play) finishIntro();
    const inSearch = e.target === qInput;
    if (e.key === 'Escape') {
      if (inSearch) { qInput.value = ''; applyQuery(''); qInput.blur(); }
      else if (exposure && !exposure.closing) toggleExposure();
      else if (selected) select(null);
      else if (WORLD) opt.onEscape?.();
      return;
    }
    if (inSearch) {
      if (e.key === 'Enter') { const m = stars.filter((s) => s.match && s.on).pop(); if (m) { select(m); qInput.blur(); } }
      return;
    }
    if (e.target.closest?.('input, textarea, select')) return;
    if (e.key === '/') { e.preventDefault(); find.classList.add('open'); qInput.focus(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.key === 'l' || e.key === 'L') toggleExposure();
    else if (e.key === 'r' || e.key === 'R') randomStar(false);
    else if (e.key === '+' || e.key === '=') { zoomAt(W / 2, viewCY(), 1.4); userMoved = true; }
    else if (e.key === '-') { zoomAt(W / 2, viewCY(), 1 / 1.4); userMoved = true; }
    else if (e.key === '0') { const f = fitTo(); flyTo(f.x, f.y, f.z); userMoved = false; }
    dirty();
  });

  /* ---------- 每帧更新 ---------- */
  function update(now, dt) {
    if (play && now >= play.t0) {
      const p = clamp((now - play.t0) / play.dur, 0, 1), f = (1 - (1 - p) ** 1.7) * stars.length, k = Math.floor(f);
      tCut = k <= 0 ? -Infinity : stars[Math.min(k, stars.length) - 1].year + 1e-6;
      setTime(k <= 0 ? T_MIN : k >= stars.length ? Y1 : lerp(stars[k - 1].year, stars[k].year, f - k), false);
      if (p >= 1) { play = null; tCut = Infinity; setTime(T_MAX, true); afterIntro(); }
    }
    let rung = 0;
    for (const s of stars) {
      const want = s.year <= tCut;
      if (want && !s.on) {
        s.on = true; s.onAt = now; flashUntil = now + 1100;
        // 开场按时间点亮:一颗一个音,连成一串往上走的旋律。拖时间轴时一帧亮好几颗,只响前几颗,错开一点
        if (rung < 3) ring(s, play ? 1 : 0.7, { when: rung++ * 0.05, throttle: play ? 0 : 45 });
      }
      else if (!want && s.on) { s.on = false; flashUntil = now + 300; }
      s.lit = s.on ? clamp((now - s.onAt) / 380, 0, 1) : Math.max(0, s.lit - dt / 220);
    }
    if (selected && !selected.on) select(null);
    if (fly) {
      const p = fly.dur ? clamp((now - fly.t0) / fly.dur, 0, 1) : 1, e = ease(p);
      cam.z = Math.exp(lerp(Math.log(fly.from.z), Math.log(fly.to.z), e));
      cam.x = lerp(fly.from.x, fly.to.x, e);
      cam.y = lerp(fly.from.y, fly.to.y, e);
      if (p >= 1) fly = null;
    }
    if (inertia) {
      cam.x -= (inertia.vx * dt) / cam.z;
      cam.y -= (inertia.vy * dt) / cam.z;
      const k = 0.93 ** (dt / 16);
      inertia.vx *= k; inertia.vy *= k;
      if (Math.hypot(inertia.vx, inertia.vy) < 0.01) inertia = null;
    }
    clampCam();
    if (active && !REDUCED && !play && !exposure && !idle(now) && now > nextMeteor) {
      chime?.whoosh(0.035);
      const dir = Math.random() < 0.5 ? -1 : 1, a = ((18 + Math.random() * 20) * Math.PI) / 180, v = 0.7 + Math.random() * 0.35;
      meteors.push({ x: W * (0.2 + Math.random() * 0.6), y: skyTop + Math.random() * (H - groundH - skyTop) * 0.4, vx: Math.cos(a) * v * dir, vy: Math.sin(a) * v, t0: now, life: 850 + Math.random() * 350, len: 110 + Math.random() * 90 });
      nextMeteor = now + 8000 + Math.random() * 10000;
    }
    meteors = meteors.filter((m) => now - m.t0 < m.life);
    if (exposure) {
      if (exposure.closing) { if (now - exposure.closing > 900) { exposure = null; tctx.clearRect(0, 0, W, H); } }
      else if (now >= exposure.t0) {
        const t = Math.min((now - exposure.t0) / 1000, EXPO_SECONDS);
        const prev = exposure.phi;
        exposure.phi = 0.13 * (t < 1.2 ? (t * t) / 2.4 : t - 0.6);
        if (exposure.phi > prev) paintTrails(prev, exposure.phi);
        const sec = Math.floor(t);
        if (sec !== exposure.sec) { exposure.sec = sec; expBtn.textContent = `曝光 ${sec} 秒`; }
      }
    }
    if (!WORLD) {
      const [, , want] = scopeTarget();
      bear.ang += (want - bear.ang) * clamp(dt / 120, 0, 1);
    }
  }

  /* ---------- 每帧绘制 ---------- */
  function draw(now) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (WORLD) opt.underlay(ctx, now, W, H);
    else ctx.drawImage(skyCv, 0, 0, W, H);
    const phi = expoPhi(now);
    if (phi) { ctx.save(); ctx.translate(pole.x, pole.y); ctx.rotate(-phi); ctx.translate(-pole.x, -pole.y); }
    ctx.globalCompositeOperation = 'lighter';
    drawNebula(now);
    if (!exposure) drawBg(now);
    if (phi) ctx.restore();
    if (exposure) {
      ctx.globalAlpha = exposure.closing ? 1 - clamp((now - exposure.closing) / 900, 0, 1) : 1;
      ctx.drawImage(trail, 0, 0, W, H);
      ctx.globalAlpha = 1;
      if (phi) { ctx.save(); ctx.translate(pole.x, pole.y); ctx.rotate(-phi); ctx.translate(-pole.x, -pole.y); }
      drawStars(now, true);
      if (phi) ctx.restore();
    } else if (view.a > 0.002) {
      ctx.globalCompositeOperation = 'source-over';
      drawLines(now);
      drawSeries();
      ctx.globalCompositeOperation = 'lighter';
      drawStars(now, false);
      ctx.globalCompositeOperation = 'source-over';
      drawLabels(now);
      drawSelection();
      ctx.globalCompositeOperation = 'lighter';
      drawMeteors(now);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (WORLD) opt.overlay(ctx, now, W, H);
    else { ctx.drawImage(groundCv, 0, 0, W, H); drawScope(); }
    placeOverlays();
  }
  function drawNebula(now) {
    const a = (REDUCED ? 1 : clamp((now - nebAt) / 1600, 0, 1)) * view.neb;
    if (!neb || a <= 0.002) return;
    // 只取视野内的那一块,避免放大时把整张图拉成巨幅
    // 长曝光时画面在旋转,多取一圈,免得转出空角
    const [wx0, wy0] = toWorld(0, 0), [wx1, wy1] = toWorld(W, H), m = nebRect.scale * 4 + (exposure ? Math.max(W, H) / cam.z : 0);
    const ix0 = clamp((wx0 - nebRect.x0 - m) / nebRect.scale, 0, neb.width), iy0 = clamp((wy0 - nebRect.y0 - m) / nebRect.scale, 0, neb.height);
    const ix1 = clamp((wx1 - nebRect.x0 + m) / nebRect.scale, 0, neb.width), iy1 = clamp((wy1 - nebRect.y0 + m) / nebRect.scale, 0, neb.height);
    if (ix1 > ix0 && iy1 > iy0) {
      ctx.globalAlpha = a;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(neb, ix0, iy0, ix1 - ix0, iy1 - iy0, sx(nebRect.x0 + ix0 * nebRect.scale), sy(nebRect.y0 + iy0 * nebRect.scale), (ix1 - ix0) * nebRect.scale * cam.z, (iy1 - iy0) * nebRect.scale * cam.z);
    }
    ctx.fillStyle = 'rgb(236,228,214)';
    const k = clamp(Math.sqrt(zr()), 1, 2);
    for (const d of dust) {
      const x = sx(d.x), y = sy(d.y);
      if (x < -2 || y < -2 || x > W + 2 || y > H + 2) continue;
      ctx.globalAlpha = d.a * a;
      ctx.fillRect(x, y, d.s * k, d.s * k);
    }
    ctx.globalAlpha = 1;
  }
  function drawBg(now) {
    if (view.bg <= 0.002) return;
    const floor = WORLD ? H + 2 : H - groundH * 0.4;
    for (const b of bg) {
      const [x, y] = bgPos(b);
      if (x < -2 || y < -2 || x > W + 2 || y > floor) continue;
      ctx.globalAlpha = (b.tw && !REDUCED ? b.a * (0.6 + 0.4 * Math.sin(now * 0.001 * b.tw + b.ph)) : b.a) * view.bg;
      ctx.fillStyle = BG_COLORS[b.c];
      ctx.fillRect(x, y, b.s, b.s);
    }
    ctx.globalAlpha = 1;
  }
  function gapLine(a, b, ga, gb) {
    const x1 = sx(a.wx), y1 = sy(a.wy), x2 = sx(b.wx), y2 = sy(b.wy), len = Math.hypot(x2 - x1, y2 - y1);
    if (len <= ga + gb + 2) return null;
    const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    return [x1 + ux * ga, y1 + uy * ga, x2 - ux * gb, y2 - uy * gb];
  }
  function drawLines(now) {
    const k = rScale();
    ctx.lineWidth = 0.8;
    for (const [a, b] of edges) {
      if (!a.on || !b.on) continue;
      const p = clamp((now - Math.max(a.onAt, b.onAt) - 140) / 560, 0, 1);
      if (p <= 0) continue;
      const g = gapLine(a, b, a.r * k * 2.6, b.r * k * 2.6);
      if (!g) continue;
      const focus = (hovered && hovered.g === a.g) || (selected && selected.g === a.g);
      const dim = query && !(a.match && b.match) ? 0.25 : 1;
      ctx.strokeStyle = rgba(mix(a.tint, MOON, 0.55), (focus ? 0.46 : 0.17) * Math.min(a.lit, b.lit) * dim * view.a);
      ctx.beginPath();
      ctx.moveTo(g[0], g[1]);
      ctx.lineTo(lerp(g[0], g[2], ease(p)), lerp(g[1], g[3], ease(p)));
      ctx.stroke();
    }
  }
  // 系列:悬停或选中系列里的一篇时,用虚线按阅读顺序串起来
  function drawSeries() {
    const s = selected || hovered;
    if (!s || !s.se) return;
    const list = series.get(s.se).filter((x) => x.on);
    const k = rScale();
    ctx.save();
    ctx.setLineDash([3, 5]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(LAMP, 0.6 * view.a);
    for (let i = 1; i < list.length; i++) {
      const g = gapLine(list[i - 1], list[i], list[i - 1].r * k * 3, list[i].r * k * 3);
      if (!g) continue;
      ctx.beginPath();
      ctx.moveTo(g[0], g[1]);
      ctx.lineTo(g[2], g[3]);
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawStars(now, heads) {
    const k = rScale();
    for (const s of stars) {
      if (s.lit <= 0.002) continue;
      const x = sx(s.wx), y = sy(s.wy);
      if (x < -80 || y < -80 || x > W + 80 || y > H + 80) continue;
      const since = now - s.onAt, flash = since < 1000 ? 1 - since / 1000 : 0;
      const tw = REDUCED ? 1 : 0.9 + 0.1 * Math.sin(now / 650 + s.phase);
      const dim = query && !s.match ? 0.16 : 1;
      const rs = s.r * k * (heads ? 0.6 : 1 + flash * 0.9);
      const a = s.lit * dim * (heads ? 1 : tw) * view.a, G = rs * 9;
      ctx.globalAlpha = a;
      ctx.drawImage(s.sprite, x - G, y - G, G * 2, G * 2);
      if (heads) continue;
      if (s.f) spikes(x, y, rs, s.rgb, a);
      // 点亮的瞬间:光晕涨开再收回,外加一圈很淡的环
      if (flash > 0) {
        const B = G * (1 + (1 - flash) * 1.2);
        ctx.globalAlpha = flash * 0.55 * dim * view.a;
        ctx.drawImage(s.sprite, x - B, y - B, B * 2, B * 2);
        ctx.globalAlpha = flash * flash * 0.35 * dim * view.a;
        ctx.strokeStyle = rgba(s.rgb, 1);
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.arc(x, y, rs * (2.5 + (1 - flash) * 7), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }
  function spikes(x, y, rs, rgb, a) {
    const L = rs * 12;
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(0.7, rs * 0.18);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const g = ctx.createLinearGradient(x - dx * L, y - dy * L, x + dx * L, y + dy * L);
      g.addColorStop(0, rgba(rgb, 0));
      g.addColorStop(0.5, `rgba(255,255,255,${0.8 * a})`);
      g.addColorStop(1, rgba(rgb, 0));
      ctx.strokeStyle = g;
      ctx.beginPath();
      ctx.moveTo(x - dx * L, y - dy * L);
      ctx.lineTo(x + dx * L, y + dy * L);
      ctx.stroke();
    }
  }
  function drawLabels(now) {
    const z = zr(), fs = clamp(22 * z ** 0.3, 17, 34);
    ctx.font = `italic ${fs}px "IM Fell English", "Noto Serif SC", serif`;
    ctx.textBaseline = 'alphabetic';
    for (const g of groups) {
      const lit = g.list.filter((s) => s.on);
      if (!lit.length) { g.box = null; continue; }
      const since = now - Math.min(...lit.map((s) => s.onAt));
      const focus = (hovered && hovered.g === g.name) || (selected && selected.g === g.name);
      const a = clamp(since / 900, 0, 1) * (query ? 0.4 : focus ? 1 : 0.82) * view.a;
      // 星座名写在最左、最上两颗星围出的角上,偏移按屏幕像素算,缩放时离星的距离不变
      const x = sx(g.lx) - 10, y = sy(g.ly) - 22;
      ctx.fillStyle = rgba(mix(g.tint, MOON, 0.25), a);
      ctx.fillText(g.name, x, y);
      g.box = [x - 6, y - fs, ctx.measureText(g.name).width + 12, fs + 8];
    }
    // 再放大一些(比选中星时的自动放大更近),每颗星旁边写上篇名;选中的那颗已有卡片,不重复写
    if (z > 2.6) {
      const a = clamp((z - 2.6) / 0.8, 0, 1) * 0.78 * view.a, k = rScale();
      ctx.font = '12px "Noto Serif SC", serif';
      for (const s of stars) {
        if (s.lit < 0.5 || s === selected || (query && !s.match)) continue;
        const x = sx(s.wx), y = sy(s.wy);
        if (x < -240 || x > W + 10 || y < skyTop || y > H - groundH) continue;
        ctx.fillStyle = `rgba(233,237,246,${a * s.lit})`;
        // 放在右上方,避开精选星的横竖星芒
        ctx.fillText(s.t.length > 18 ? s.t.slice(0, 17) + '…' : s.t, x + s.r * k * 2.2 + 5, y - s.r * k * 2.2 - 3);
      }
    }
  }
  // 选中:寻星镜式的十字准星,再从星引一条线到卡片
  function drawSelection() {
    if (!selected || card.hidden) return;
    const x = sx(selected.wx), y = sy(selected.wy), R = Math.max(12, selected.r * rScale() * 3.4);
    ctx.strokeStyle = rgba(LAMP, 0.9 * view.a);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + dx * (R + 3), y + dy * (R + 3)); ctx.lineTo(x + dx * (R + 9), y + dy * (R + 9)); }
    ctx.stroke();
    // 推进文章时卡片已藏起,只留准星
    if (diving) return;
    const box = cardBox();
    const ex = W <= 640 ? clamp(x, box.left + 24, box.left + box.w - 24) : box.left > x ? box.left : box.left + box.w;
    const ey = W <= 640 ? box.top : clamp(y, box.top + 20, box.top + box.h - 20);
    const g = Math.hypot(ex - x, ey - y);
    if (g < R + 12) return;
    ctx.strokeStyle = rgba(LAMP, 0.5 * view.a);
    ctx.beginPath();
    ctx.moveTo(x + ((ex - x) / g) * (R + 10), y + ((ey - y) / g) * (R + 10));
    ctx.lineTo(ex, ey);
    ctx.stroke();
  }
  function drawMeteors(now) {
    for (const m of meteors) {
      const t = now - m.t0, p = t / m.life, a = Math.sin(Math.PI * p) * view.a;
      const hx = m.x + m.vx * t, hy = m.y + m.vy * t, v = Math.hypot(m.vx, m.vy), len = m.len * Math.min(1, t / 220);
      const tx = hx - (m.vx / v) * len, ty = hy - (m.vy / v) * len;
      const g = ctx.createLinearGradient(hx, hy, tx, ty);
      g.addColorStop(0, `rgba(255,255,255,${0.9 * a})`);
      g.addColorStop(1, 'rgba(200,215,255,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }
  }

  /* ---------- 浮层定位:卡片、提示 ---------- */
  function cardBox() {
    if (W <= 640) { const r = card.getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height }; }
    const x = sx(selected.wx), y = sy(selected.wy), gap = 58;
    let left = x + gap;
    if (left + cardW > W - 16) left = x - gap - cardW;
    left = clamp(left, 16, W - cardW - 16);
    const top = clamp(y - cardH * 0.35, skyTop, Math.max(skyTop, H - groundH - cardH + 30));
    return { left, top, w: cardW, h: cardH };
  }
  function placeOverlays() {
    if (selected && !card.hidden && W > 640) {
      const b = cardBox(), tr = `translate(${Math.round(b.left)}px,${Math.round(b.top)}px)`;
      if (card.style.transform !== tr) card.style.transform = tr;
    }
    if (hovered && !tip.hidden) {
      const l = `${Math.round(sx(hovered.wx))}px`, t = `${Math.round(sy(hovered.wy) - hovered.r * rScale() * 2)}px`;
      if (tip.style.left !== l) tip.style.left = l;
      if (tip.style.top !== t) tip.style.top = t;
    }
  }

  /* ---------- 尺寸与主循环 ---------- */
  function resize() {
    DPR = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    // 首页那片天没有地平线,底下只给时间轴留位置
    groundH = WORLD ? clamp(H * 0.1, 72, 96) : clamp(H * 0.13, 92, 140);
    skyTop = $('.head').getBoundingClientRect().bottom + 14;
    side = W <= 640 ? 16 : 40;
    const isPortrait = W / Math.max(1, H - groundH - skyTop) < 1.1, flipped = isPortrait !== portrait;
    if (flipped) layout(isPortrait);
    if (!WORLD) { placeGround(); makeSky(); drawGround(); }
    makeBg();
    pole.x = W * 0.5; pole.y = skyTop * 0.45;
    const f = fitTo();
    fitZ = f.z;
    if (!userMoved) Object.assign(cam, f);
    else cam.z = clamp(cam.z, fitZ * ZMIN, fitZ * ZMAX);
    // 窗口变大、现有星云铺不满新的可见范围时重算(几十毫秒,只在尺寸稳定后做一次)
    cover = needCover();
    if (neb && (flipped || !contains(nebRect, cover))) buildNebula();
    if (exposure && !exposure.closing) toggleExposure();
    if (selected) { cardW = card.offsetWidth; cardH = card.offsetHeight; }
    dirty(500);
  }
  let resizeTimer = 0;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 120); });
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(64, now - (last || now));
    last = now;
    const exposing = exposure && (exposure.closing || now - exposure.t0 < EXPO_SECONDS * 1000 + 200);
    const busy = play || fly || drag || pinch || inertia || exposing || meteors.length || now < dirtyUntil || now < flashUntil || (!WORLD && Math.abs(scopeTarget()[2] - bear.ang) > 0.003);
    // 静止时降到约 14 帧,只为星星闪烁;闲置太久或减弱动效时不重绘。首页镜头不在天上时,背景星不闪,只在有变化时重画
    if (!busy && (REDUCED || idle(now) || !active || now - lastDraw < 70)) return;
    lastDraw = now;
    update(now, dt);
    draw(now);
  }

  /* ---------- 启动 ---------- */
  resize();
  const byHash = () => stars.find((s) => s.id === decodeURIComponent(location.hash.slice(1))) || null;
  if (!WORLD) {
    pending = byHash();
    addEventListener('hashchange', () => {
      const s = byHash();
      if (!s || s === selected) return;
      if (play) finishIntro();
      select(s);
    });
  }
  requestAnimationFrame(frame);
  document.fonts?.load('italic 22px "IM Fell English"').then(() => dirty(300), () => {});

  /* ---------- 一镜到底 ---------- */
  let hold = !WORLD && revealable && incoming?.k === 'ascend', flyIn = null;
  instantFocus = incoming?.k === 'surface';
  function allOn() {
    for (const s of stars) { s.on = true; s.onAt = -1e9; s.lit = 1; }
    tCut = Infinity;
    setTime(T_MAX, true);
    afterIntro();
  }
  function boot() {
    buildNebula();
    if (incoming) nebAt = -1e9;   // 有镜头要播:首帧就要完整的星云,不做淡入
    document.body.classList.add('ready');
    if (REDUCED || pending) allOn();
    else if (!hold) startIntro();
    dirty();
  }
  // 飞来的星落定:撤掉它,从最早一篇开始点亮,第一颗正好亮在它落下的地方。
  // 别叫 release:同一作用域里已有处理指针松开的 release,同名函数声明会把它覆盖掉
  function landed() {
    if (!hold) return;
    hold = false;
    flyIn?.remove();
    flyIn = null;
    startIntro(0);
  }
  if (hold && incoming.star) {
    const s0 = stars[0];
    flyIn = document.body.appendChild(document.createElement('i'));
    flyIn.className = 'vt-star';
    flyIn.style.cssText = `left:${Math.round(sx(s0.wx))}px;top:${Math.round(sy(s0.wy))}px;--c:${s0.rgb.join(',')}`;
  }
  // 有镜头要播时同步准备首帧;平时先画出夜空,下一个任务里再算星云(几十到一两百毫秒)。
  // 首页不在这里开场:等镜头升到天上,由 world.js 调 ignite;星云在空闲时先算好
  const ensureNebula = () => { if (!neb) buildNebula(); };
  if (WORLD) (window.requestIdleCallback || ((f) => setTimeout(f, 1200)))(ensureNebula, { timeout: 4000 });
  else if (incoming && revealable) boot();
  else setTimeout(boot, 40);
  // 保险:一直没等到过渡(没触发 pagereveal)也照常开场。等到了就取消:过渡中的新画面是实时的,
  // 提前撤掉那颗参与过渡的星会让整段镜头作废
  const holdTimer = hold ? setTimeout(landed, 2500) : 0;
  function onReveal({ kind, transition }) {
    clearTimeout(holdTimer);
    if (kind === 'surface') {
      document.documentElement.classList.remove('vt-out');
      diving = false;
      const s = selected;
      VT.setVars(Math.round(s ? sx(s.wx) : W / 2), Math.round(s ? sy(s.wy) : viewCY()));
      draw(performance.now());
    }
    if (hold) {
      if (kind === 'ascend' && transition) transition.finished.finally(landed);
      else landed();
    }
  }
  addEventListener('fatbruin:vt', (e) => onReveal(e.detail));
  // 本次导航的揭幕已经发生过(脚本跑晚了):直接接手
  if (VT?.revealed && incoming) onReveal(VT.revealed);
  // 推进文章前:旧画面只留夜空和准星
  addEventListener('pageswap', (e) => {
    if (!e.viewTransition || VT?.read()?.k !== 'dive') return;
    document.documentElement.classList.add('vt-out');
    diving = true;
    draw(performance.now());
  });
  // 从往返缓存回来却没播镜头时(比如被跳过),把界面还原
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    document.documentElement.classList.remove('vt-out');
    diving = false;
    dirty();
  });
  // 回到小屋:是从小屋点进来的就直接后退,小屋从往返缓存里原样回来,降落镜头才完整(重新加载会先出 loading 遮罩)
  if (!WORLD) $('.home').addEventListener('click', (e) => {
    const to = new URL(e.currentTarget.href);
    VT?.note({ k: 'descend', to: to.pathname });
    let from = null;
    try { from = document.referrer ? new URL(document.referrer) : null; } catch {}
    if (history.length > 1 && from && from.origin === location.origin && from.pathname === to.pathname) {
      e.preventDefault();
      history.back();
    }
  });

  /* ---------- 星图页的声音开关:和首页「环境音」记在同一个键上 ---------- */
  const sndBtn = WORLD ? null : $('#sound');
  if (sndBtn) {
    const KEY = 'fatbruin-sound';
    const setSound = (on, replay) => {
      try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {}
      sndBtn.setAttribute('aria-pressed', on);
      if (on) chime.ensure();
      chime.setOn(on);
      if (on && exposure && !exposure.closing) chime.drone('expo', true);
      // 刚打开声音:重放一遍点亮,把这几年的旋律完整听一遍
      if (on && replay && !play && !selected && !exposure) startIntro(300);
    };
    sndBtn.addEventListener('click', () => setSound(sndBtn.getAttribute('aria-pressed') !== 'true', true));
    let stored = null;
    try { stored = localStorage.getItem(KEY); } catch {}
    // 上次开着:浏览器不许自动出声,等这次访问的第一次点击或按键
    if (stored === '1') {
      sndBtn.setAttribute('aria-pressed', 'true');
      chime.setOn(true);
      const unlock = (e) => {
        if (e.target === sndBtn) return;
        removeEventListener('pointerdown', unlock);
        removeEventListener('keydown', unlock);
        chime.ensure();
      };
      addEventListener('pointerdown', unlock);
      addEventListener('keydown', unlock);
    }
    // 切到后台标签页时静音(长曝光的持续音不会一直响)
    document.addEventListener('visibilitychange', () => chime.pause(document.hidden));
  }
  if (!WORLD) return null;

  /* ---------- 首页的控制接口(world.js) ---------- */
  let ignited = false;
  return {
    canvas,
    latest: stars[stars.length - 1],
    get active() { return active; },
    setActive(on) {
      if (active === on) return;
      active = on;
      if (!on) {
        setHover(null);
        // 从天上拖着往下滑时镜头已经离开,但这次拖拽还要接着交给首页,不能断
        if (!drag?.world) endDrag();
      }
      dirty();
    },
    setView(v) {
      Object.assign(view, v);
      dirty(200);
    },
    // 第一次升到天上:按时间顺序点亮;之后再来,星都还亮着
    ignite() {
      ensureNebula();
      if (ignited) return;
      ignited = true;
      if (REDUCED) allOn(); else startIntro(0);
    },
    // 最早那篇在天上的屏幕位置(镜头停稳、没有升降偏移时),流星那颗星落到这里
    firstStar() {
      const s = stars[0];
      return { x: W / 2 + (s.wx - cam.x) * cam.z, y: viewCY() + (s.wy - cam.y) * cam.z };
    },
    // 离开天上:收起卡片、搜索和长曝光,镜头复位,下次升上来还是整片天
    leave() {
      if (play) finishIntro();
      if (exposure && !exposure.closing) toggleExposure();
      if (qInput.value) { qInput.value = ''; applyQuery(''); }
      find.classList.remove('open');
      select(null, { keep: true });
      setHover(null);
      if (!drag?.world) endDrag();
      const f = fitTo();
      Object.assign(cam, f);
      fly = null;
      inertia = null;
      userMoved = false;
      dirty();
    },
    dirty,
  };
}
