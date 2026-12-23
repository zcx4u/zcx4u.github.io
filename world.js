/* 一个世界:首页小屋的上方就是星图。往上滚、触屏往下拖、按 ↑,镜头从小屋一路升进星空;再往上是深空,
   一颗正在成形的原恒星,是还没写出来的下一篇。夜里点流星落下的那颗星,它会跟着镜头飞上去,
   落在最早一篇的位置,整片星空从这里按时间顺序点亮。
   三站:0 小屋 / 1 星空(#stars)/ 2 深空(#protostar),镜头位置 p 在它们之间连续变化。
   这里管 p 的动画与手势、天色(白天穿过越来越深的蓝天,夜里从灰蓝直接进夜空)、云和原恒星;
   小屋的下沉在 scene2d.js(env.rise),星空本身是 stars.js 的首页模式 */
import { mountSky, noise, fbm, TINT } from './stars.js';
import { createChime } from './chime.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const inOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const out3 = (t) => 1 - (1 - t) ** 3;
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/* ---------- 天色:三个色标(顶 / 中 / 底)随 p 变化,在 OKLab 里插值,米色到天蓝之间不发灰 ---------- */
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const gam = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function lab(hex) {
  const n = parseInt(hex.slice(1), 16), r = lin(n >> 16), g = lin((n >> 8) & 255), b = lin(n & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function css([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `rgb(${rgb.map((v) => Math.round(clamp(gam(clamp(v, 0, 1)), 0, 255))).join(',')})`;
}
// p = 0 是首页现在的底色(白天米色 / 夜里灰蓝),房间插画的四周就淡进这个颜色里;p = 1 和星图页的夜空一致
const SKY = {
  day: [[0, '#eae3db', '#eae3db', '#eae3db'], [0.3, '#a8c9e4', '#cbdcea', '#ece3d7'], [0.6, '#3d6ca5', '#6b96c4', '#b3cbe1'], [0.85, '#0f1e44', '#1c335e', '#385783'], [1, '#060c20', '#0b1733', '#172a4b'], [2, '#020409', '#040816', '#081024']],
  night: [[0, '#58617a', '#58617a', '#58617a'], [0.3, '#2c3451', '#404963', '#58617a'], [0.6, '#111a36', '#1b2645', '#36415e'], [0.85, '#080f27', '#111c3a', '#22314f'], [1, '#060c20', '#0b1733', '#172a4b'], [2, '#020409', '#040816', '#081024']],
};
const KEYS = Object.fromEntries(Object.entries(SKY).map(([k, list]) => [k, list.map(([at, ...hex]) => [at, hex.map(lab)])]));
function skyAt(list, p) {
  let i = 0;
  while (i < list.length - 2 && p > list[i + 1][0]) i++;
  const [a, A] = list[i], [b, B] = list[i + 1], t = clamp((p - a) / (b - a), 0, 1);
  return A.map((c, j) => c.map((v, k) => lerp(v, B[j][k], t)));
}

/* ---------- 深空里的原恒星:尘埃包层、暖光、吸积盘、两道喷流 ---------- */
const TILT = -0.21, FLAT = 0.24;
const CORE_PAD = { freqs: [55, 82.41, 110.6], level: 0.07, lfo: 0.05 };

export function createWorld(env) {
  const html = document.documentElement, body = document.body;
  const heaven = document.getElementById('heaven');
  const hero = document.getElementById('hero'), nav = document.querySelector('body > nav');
  const chime = createChime();
  let p = 0, goal = 0, tween = null, flight = null, raf = 0, scrub = null;
  let nightT = html.classList.contains('night') ? 1 : 0, nightTo = nightT, nightTw = null;
  let mx = 0, my = 0, lastLevel = -1, lastInput = performance.now();

  const sky = mountSky({
    world: true, chime, underlay, overlay,
    edge: { wheel, move: dragMove, end: dragEnd },
    onEscape: () => step(-1),
  });
  if (!sky) return null;

  /* ---------- 深空的提示与卡片:星图界面在深空里是收起的,这里单独放一组 ---------- */
  const deep = body.appendChild(document.createElement('div'));
  deep.className = 'sky-ui deep-ui';
  deep.innerHTML = '<div class="tip" hidden></div><section class="card" aria-live="polite" hidden></section>' +
    '<header class="head"><p class="eyebrow">Protostar / 原恒星</p><h1>毫末之光</h1><blockquote class="tl-quote">合抱之木,生于毫末;九层之台,起于累土。<cite>——《老子》第六十四章</cite></blockquote></header>' +
    '<div class="ruler deep-acts"><button type="button" class="back">↓ 回到星空</button><button type="button" class="cock" aria-pressed="false">驾驶舱</button><a class="rss">订阅 RSS</a></div>';
  const deepTip = deep.querySelector('.tip'), deepCard = deep.querySelector('.card');
  let cockpit = null, cockOn = false; // 驾驶舱视角,见下方 setCockpit
  let coreFade = 1, coreFadeTo = 1;
  deep.inert = true;

  /* ---------- 镜头位置 p 带动的一切 ---------- */
  const atSky = () => goal === 1 && !tween && !scrub && Math.abs(p - 1) < 0.002;
  const atDeep = () => goal === 2 && !tween && !scrub && Math.abs(p - 2) < 0.002;
  function apply() {
    const H = innerHeight, q = clamp(p, 0, 2), r = Math.min(p, 1);
    env.rise(r);
    // 介绍卡片跟着房间一起往下沉、淡出,导航栏淡出;夜里落下的那颗星也跟着房间走(除非它正飞上天)
    const down = r * H * 1.1;
    hero.style.translate = r ? `0 ${down.toFixed(1)}px` : '';
    hero.style.opacity = r > 0 ? String(clamp(1 - r * 2.6, 0, 1)) : '';
    nav.style.opacity = r > 0 ? String(clamp(1 - r * 3, 0, 1)) : '';
    const shoot = env.shoot;
    if (shoot && !flight && !shoot.classList.contains('flown')) {
      shoot.style.translate = r > 0 ? `0 ${down.toFixed(1)}px` : '';
      shoot.style.opacity = r > 0 ? String(clamp(1 - r * 2.2, 0, 1)) : '';
    }
    // inert 只在变了的时候写,免得每帧都去动无障碍树
    const away = Math.abs(p) > 0.3, here = atSky();
    if (hero.inert !== away) hero.inert = nav.inert = away;
    if (heaven.inert === here) heaven.inert = !here;
    body.classList.toggle('in-world', Math.abs(p) > 0.003);
    body.classList.toggle('at-sky', here);
    const there = atDeep();
    // 驾驶舱的雷达和星尘只在停在深空时画
    if (deep.inert === there) { deep.inert = !there; cockpit?.run(there); }
    body.classList.toggle('at-deep', there);
    heaven.style.opacity = (q <= 1 ? smooth(0.72, 1, q) : 1 - smooth(1, 1.25, q)).toFixed(3);
    sky.setActive(here);
    setView();
    // 小屋的环境音随镜头升高远去
    const lv = 1 - smooth(0.05, 0.6, q);
    if (lv !== lastLevel && (Math.abs(lv - lastLevel) > 0.04 || lv === 0 || lv === 1)) { lastLevel = lv; env.ambience?.(lv); }
  }
  // 星空从上方降下来;再往深空走时,星图往下退场,背景星留着。离开小屋越远,鼠标视差越弱
  let shownX = 0, shownY = 0;
  function setView() {
    const H = innerHeight, q = clamp(p, 0, 2), par = 1 - smooth(0, 0.5, q);
    shownX = -mx * 7 * par;
    shownY = -my * 5 * par;
    sky.setView({
      y: q <= 1 ? -(1 - out3(q)) * H * 0.42 : (q - 1) * H * 0.95,
      bg: q <= 1 ? lerp(0.3 * nightT, 1, smooth(lerp(0.4, 0.2, nightT), 0.9, q)) : 1,
      neb: q <= 1 ? smooth(0.4, 1, q) : 1 - 0.55 * smooth(1, 1.9, q),
      a: q <= 1 ? smooth(0.5, 0.97, q) : 1 - smooth(1.1, 1.75, q),
      px: shownX,
      py: shownY,
    });
  }

  /* ---------- 镜头动画 ---------- */
  const wake = () => { raf ||= requestAnimationFrame(loop); };
  function loop(now) {
    raf = 0;
    if (nightTw) {
      const t = clamp((now - nightTw.t0) / 1200, 0, 1);
      nightT = lerp(nightTw.from, nightTw.to, inOut(t));
      if (t >= 1) nightTw = null;
    }
    let arrived = false;
    if (tween) {
      const t = tween.dur ? clamp((now - tween.t0) / tween.dur, 0, 1) : 1;
      p = lerp(tween.from, tween.to, tween.ease(t));
      if (t >= 1) { tween = null; p = goal; arrived = true; }
    }
    if (flight) fly(now);
    apply();
    if (arrived) arrive();
    // 深空里原恒星一直在转:停在那儿、40 秒内有过操作时才继续画
    const alive = p > 1.02 && now - lastInput < 40000 && !REDUCED;
    if (alive) sky.dirty(80);
    if (tween || flight || nightTw || alive) wake();
  }
  function go(to, { instant = false, dur, ease = inOut } = {}) {
    to = clamp(Math.round(to), 0, 2);
    if (goal === 1 && to !== 1) sky.leave();
    if (goal === 2 && to !== 2) hideNext();
    goal = to;
    scrub = null;
    if (instant || REDUCED || Math.abs(p - to) < 0.001) {
      tween = null;
      p = to;
      apply();
      arrive();
      return;
    }
    tween = { from: p, to, t0: performance.now(), dur: dur ?? 650 + 950 * Math.min(1.2, Math.abs(to - p)), ease };
    apply();
    wake();
  }
  function arrive() {
    lastInput = performance.now();
    if (goal === 0) {
      // 回到小屋:飞上天的那颗星回到原处,接着在夜里闪
      const shoot = env.shoot;
      if (shoot) { shoot.classList.remove('flown', 'go'); shoot.style.translate = shoot.style.scale = shoot.style.opacity = ''; }
    }
    if (goal === 1) {
      if (!flight) sky.ignite();
      // 键盘升上来时焦点还在已经收起的介绍卡片上,挪到星图界面
      const a = document.activeElement;
      if (!a || a === body || hero.contains(a) || nav.contains(a)) heaven.focus({ preventScroll: true });
    }
    chime.drone('core', goal === 2, CORE_PAD);
    if (goal === 2) wake();
  }
  // 换站。星空记在 #stars,深空记在 #protostar,后退键能一站站回去
  const HASH = ['', '#stars', '#protostar'];
  function commit(to, opts) {
    to = clamp(to, 0, 2);
    if (location.hash !== HASH[to] && (to || location.hash)) location.hash = HASH[to];
    go(to, opts);
  }
  const step = (d) => { if (goal + d >= 0 && goal + d <= 2) commit(goal + d); };

  /* ---------- 手势:镜头跟着手指 / 触控板走,推过一小段就换站,松手不够就弹回 ----------
     per:推多远算一屏;at:推过多少就换站;fling:松手时朝推的方向的速度超过它也换站(每毫秒多少个 p)。
     手指拖动比触控板短而快,门槛放低一些 */
  const TOUCH = { per: 1.1, at: 0.11, fling: 0.0005 }, PAD = { per: 0.85, at: 0.16, fling: 0.0011 };
  function push(dy, { per, at }) {
    lastInput = performance.now();
    if (tween) { tween = null; }
    const now = performance.now();
    if (!scrub) scrub = { base: goal, t: now, v: 0 };
    let d = dy / (innerHeight * per);
    // 两头回弹:小屋往下、深空往上都只能推动一点点
    if ((p <= 0 && d < 0) || (p >= 2 && d > 0)) d *= 0.25;
    p = clamp(p + d, -0.06, 2.06);
    const dt = Math.max(8, now - scrub.t);
    scrub.v = lerp(scrub.v, d / dt, 0.5);
    scrub.t = now;
    const k = p - scrub.base, to = scrub.base + Math.sign(k);
    if (Math.abs(k) > at && to >= 0 && to <= 2) {
      scrub = null;
      commit(to, { ease: out3 });
      return true;
    }
    apply();
    return false;
  }
  function settle({ fling }) {
    if (!scrub) return;
    const { base, v } = scrub, to = base + Math.sign(v);
    scrub = null;
    // 甩一下也算:朝推的方向甩得够快就换站
    if (Math.abs(v) > fling && Math.sign(v) === Math.sign(p - base) && to >= 0 && to <= 2) commit(to, { ease: out3 });
    else go(base, { dur: 420, ease: out3 });
  }
  // 滚轮:传统鼠标一格就换一站;触控板跟手,停下 160 毫秒还没推够就弹回。换站之后这一次滑动剩下的惯性都不要
  const notch = (e) => {
    if (e.deltaMode !== 0) return true;
    const d = Math.abs(e.deltaY);
    if (!d || e.deltaX) return false;
    const m = d / 4.000244140625;
    return Math.abs(m - Math.round(m)) < 1e-4 || (Number.isInteger(d) && d >= 100);
  };
  let wheelT = 0, wheelLock = false, settleT = 0;
  function wheel(e) {
    const now = performance.now();
    if (now - wheelT > 200) wheelLock = false;
    wheelT = now;
    if (wheelLock) return;
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? innerHeight : 1, dy = -e.deltaY * unit;
    if (!dy) return;
    if (notch(e)) { wheelLock = true; step(dy > 0 ? 1 : -1); return; }
    clearTimeout(settleT);
    if (push(dy, PAD)) { wheelLock = true; return; }
    settleT = setTimeout(() => settle(PAD), 160);
  }
  // 拖拽(触屏在小屋、深空里;或者星图在天上没放大时交过来的):手指往下拖,镜头往上升,房间跟着手指走
  let dragLock = false;
  function dragMove(dy) {
    if (dragLock) return;
    if (push(dy, TOUCH)) dragLock = true;
  }
  function dragEnd() {
    if (!dragLock) settle(TOUCH);
    dragLock = false;
  }
  const blocked = (e) => {
    const term = document.getElementById('term');
    return body.classList.contains('open') || (term && !term.hidden) || !!e.target.closest?.('.drawer, #term, input, textarea, select, .card, .ruler, .tools');
  };
  addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey || blocked(e)) return;
    if (sky.active && e.target === sky.canvas) return;   // 星图自己处理,没放大时再交回来
    if (goal === 1 && !e.target.closest?.('#scene')) return;
    e.preventDefault();
    wheel(e);
  }, { passive: false });
  let touch = null;
  addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary || blocked(e)) return;
    if (sky.active && e.target === sky.canvas) return;
    if (!e.target.closest?.('#scene, #hero')) return;
    touch = { id: e.pointerId, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false };
  });
  addEventListener('pointermove', (e) => {
    if (!touch || e.pointerId !== touch.id) return;
    const dy = e.clientY - touch.y;
    touch.y = e.clientY;
    if (!touch.moved) {
      const ax = Math.abs(e.clientX - touch.x0), ay = Math.abs(e.clientY - touch.y0);
      if (ay < 10) return;
      if (ax > ay) { touch = null; return; }   // 横着划的不算
      touch.moved = true;
    }
    dragMove(dy);
  });
  const lift = (e) => {
    if (!touch || e.pointerId !== touch.id) return;
    if (touch.moved) dragEnd();
    touch = null;
  };
  addEventListener('pointerup', lift);
  addEventListener('pointercancel', lift);
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || blocked(e) || e.target.closest?.('[contenteditable]')) return;
    if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); step(-1); }
    else if (e.key === 'Escape' && goal === 2) { if (!deepCard.hidden) hideNext(); else if (!cockpit?.escape()) step(-1); }
    else if ((e.key === 'c' || e.key === 'C') && goal === 2) setCockpit(!cockOn);
  });
  addEventListener('resize', () => apply());

  /* ---------- 夜里那颗流星:跟着镜头飞上天,落在最早一篇的位置,星空从这里开始点亮 ---------- */
  function launch(el) {
    if (goal !== 0 || REDUCED) { commit(1); return; }
    const r = el.getBoundingClientRect(), to = sky.firstStar();
    el.classList.add('go');
    el.style.opacity = '';
    flight = { el, x0: r.left + r.width / 2, y0: r.top + r.height / 2, x1: to.x, y1: to.y, t0: performance.now(), dur: 1750 };
    commit(1, { dur: 1750 });
  }
  function fly(now) {
    const f = flight, t = clamp((now - f.t0) / f.dur, 0, 1), e = inOut(t);
    // 先往上冲一段,再随着降下来的星空落到位
    const cx = lerp(f.x0, f.x1, 0.35), cy = Math.min(f.y0, f.y1) - innerHeight * 0.22;
    const x = (1 - e) ** 2 * f.x0 + 2 * (1 - e) * e * cx + e * e * f.x1;
    const y = (1 - e) ** 2 * f.y0 + 2 * (1 - e) * e * cy + e * e * f.y1;
    f.el.style.translate = `${(x - f.x0).toFixed(1)}px ${(y - f.y0).toFixed(1)}px`;
    f.el.style.scale = lerp(1, 0.6, e).toFixed(3);
    if (t >= 1) {
      f.el.classList.add('flown');
      flight = null;
      sky.ignite();
    }
  }

  /* ---------- 画:天色、云(在星空下面 / 上面) ---------- */
  let skyKey = '', skyCols = null;
  function colors() {
    const q = clamp(p, 0, 2), key = q.toFixed(4) + nightT.toFixed(3);
    if (key === skyKey) return skyCols;
    skyKey = key;
    // 停在小屋时就是原来的底色,一点不差
    if (q === 0 && (nightT === 0 || nightT === 1)) skyCols = Array(3).fill(nightT ? SKY.night[0][1] : SKY.day[0][1]);
    else {
      const d = skyAt(KEYS.day, q), n = skyAt(KEYS.night, q);
      skyCols = d.map((c, i) => css(c.map((v, k) => lerp(v, n[i][k], nightT))));
    }
    return skyCols;
  }
  // 首页原来的底色(白天米色 / 夜里灰蓝),晨昏切换时按 nightT 混合
  const BASE = [[234, 227, 219], [88, 97, 122]];
  const base = (a) => `rgba(${BASE[0].map((v, i) => Math.round(lerp(v, BASE[1][i], nightT))).join(',')},${a})`;
  function underlay(ctx, now, W, H) {
    const [c0, c1, c2] = colors();
    if (c0 === c1 && c1 === c2) ctx.fillStyle = c0;
    else {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, c0);
      g.addColorStop(0.55, c1);
      g.addColorStop(1, c2);
      ctx.fillStyle = g;
    }
    ctx.fillRect(0, 0, W, H);
    // 房间插画四周是一圈和底色一样的背景,靠它淡进页面。升空时这圈底色跟着房间一起往下沉,
    // 上沿是一道很宽的渐变,天色变了也看不出插画的矩形边
    const room = env.room;
    if (room && p > 0 && p < 1) {
      const edge = room.top - 4, from = edge - H * 0.32;
      if (from < H) {
        // 透明度按 smoothstep 走,两端斜率为零,渐变的起止处不会被眼睛看成一条线
        const g = ctx.createLinearGradient(0, from, 0, edge);
        for (let i = 0; i <= 8; i++) { const t = i / 8; g.addColorStop(t, base((t * t * (3 - 2 * t)).toFixed(3))); }
        ctx.fillStyle = g;
        ctx.fillRect(0, Math.max(0, from), W, H);
      }
    }
    // 夜里刚离开小屋时,下方还映着屋里的灯光
    const q = clamp(p, 0, 1), warm = nightT * smooth(0.03, 0.3, q) * (1 - smooth(0.5, 0.95, q));
    if (warm > 0.01) {
      const R = Math.max(W, H) * 0.7, g = ctx.createRadialGradient(W * 0.6, H * 1.08, 0, W * 0.6, H * 1.08, R);
      g.addColorStop(0, `rgba(242,180,95,${0.2 * warm})`);
      g.addColorStop(1, 'rgba(242,180,95,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }
  function overlay(ctx, now, W, H) {
    drawClouds(ctx, now, W, H);
    drawCore(ctx, now, W, H);
  }

  // 云:几团在不同高度、不同远近,升空时从上往下穿过镜头,近的走得快、显得大
  const CLOUDS = [
    { alt: 0.26, x: 0.16, s: 1.05, k: 1.7 }, { alt: 0.34, x: 0.8, s: 1.45, k: 2.2 }, { alt: 0.42, x: 0.47, s: 0.8, k: 1.35 },
    { alt: 0.5, x: 0.04, s: 1.2, k: 1.9 }, { alt: 0.58, x: 0.68, s: 1.3, k: 2.05 }, { alt: 0.66, x: 0.3, s: 0.75, k: 1.3 },
  ];
  // 每团云:几个圆顶拼成的包络(底边较平)乘上分形噪声,上沿亮、下沿暗。低分辨率生成再放大,边缘自然是软的;
  // 一次只算一张,放在空闲时间里,升空时直接用
  const PW = 240, PH = 100, puffs = [];
  function puff(seed, night) {
    const cv = document.createElement('canvas'), r = rng(seed), n = noise(seed);
    cv.width = PW; cv.height = PH;
    const c = cv.getContext('2d'), img = c.createImageData(PW, PH), px = img.data;
    const lobes = Array.from({ length: 4 }, (_, i) => ({ x: 0.24 + 0.52 * (i / 3) + (r() - 0.5) * 0.1, y: 0.64 - 0.16 * r(), rx: 0.16 + 0.08 * r(), ry: 0.32 + 0.2 * r() }));
    for (let j = 0; j < PH; j++) {
      for (let i = 0; i < PW; i++) {
        const u = i / PW, v = j / PH;
        let e = 0;
        for (const l of lobes) {
          const dx = (u - l.x) / l.rx, dy = (v - l.y) / (v > l.y ? l.ry * 0.42 : l.ry);
          e = Math.max(e, 1 - dx * dx - dy * dy);
        }
        if (e < -0.6) continue;
        const f = fbm(n, i / 26, j / 19, 5), d = clamp((e * 0.85 + f * 0.8 - 0.72) * 2.4, 0, 1);
        if (d <= 0) continue;
        const lit = clamp(1.1 - v * 0.8 + (f - 0.5) * 0.5, 0, 1), o = (j * PW + i) * 4;
        if (night) { px[o] = 84 + 64 * lit; px[o + 1] = 94 + 64 * lit; px[o + 2] = 128 + 60 * lit; px[o + 3] = 230 * d; }
        else { px[o] = 188 + 67 * lit; px[o + 1] = 200 + 55 * lit; px[o + 2] = 222 + 33 * lit; px[o + 3] = 255 * d; }
      }
    }
    c.putImageData(img, 0, 0);
    return cv;
  }
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
  const bake = () => {
    const i = puffs.length;
    if (i >= 6) return;
    puffs.push(puff(41 + (i >> 1) * 23, i % 2 === 1));
    idle(bake, { timeout: 3000 });
  };
  idle(bake, { timeout: 3000 });
  function drawClouds(ctx, now, W, H) {
    const q = clamp(p, 0, 1), vis = smooth(0.06, 0.2, q) * (1 - smooth(0.82, 0.97, q));
    if (vis <= 0.003) return;
    while (puffs.length < 6) puffs.push(puff(41 + (puffs.length >> 1) * 23, puffs.length % 2 === 1));
    const t = REDUCED ? 0 : now;
    CLOUDS.forEach((c, i) => {
      const w = Math.min(W, 1000) * 0.5 * c.s, h = (w * PH) / PW;
      const y = H / 2 + (q - c.alt) * H * c.k - h / 2;
      if (y > H || y + h < 0) return;
      const x = c.x * W - w / 2 + Math.sin(t / 23000 + i * 1.7) * 26 - mx * 10 * c.k;
      const day = puffs[(i % 3) * 2], night = puffs[(i % 3) * 2 + 1];
      if (nightT < 1) { ctx.globalAlpha = vis * (1 - nightT) * 0.95; ctx.drawImage(day, x, y, w, h); }
      if (nightT > 0) { ctx.globalAlpha = vis * nightT * 0.55; ctx.drawImage(night, x, y, w, h); }
    });
    ctx.globalAlpha = 1;
  }

  // 原恒星:吸积盘上的物质绕着它转,里圈快外圈慢;两极喷出细长的喷流
  const disk = [], fall = [];
  {
    const r = rng(2027), MOBILE = innerWidth <= 640;
    for (let i = 0; i < (MOBILE ? 320 : 560); i++) {
      const rr = 0.3 + 1.45 * r() ** 1.6, warm = clamp((rr - 0.3) / 1.45, 0, 1);
      disk.push({ r: rr, a: r() * Math.PI * 2, w: 0.00062 * rr ** -1.5, s: 0.6 + r() * 1.1, k: 0.45 + r() * 0.55,
        c: warm < 0.5 ? [255, Math.round(lerp(240, 170, warm * 2)), Math.round(lerp(210, 110, warm * 2))] : [Math.round(lerp(255, 205, warm * 2 - 1)), Math.round(lerp(170, 80, warm * 2 - 1)), Math.round(lerp(110, 90, warm * 2 - 1))] });
    }
    for (let i = 0; i < 36; i++) fall.push({ a: r() * Math.PI * 2, ph: r(), sp: 0.6 + r() * 0.8 });
  }
  // 灵感光点:还在想、没写成的题目(posts/_sparks.md),落在吸积盘上绕着原恒星转。
  // 越靠前离核心越近、越亮,像是被吸得更多、快要成形;颜色轮流取星图里的星座色
  const sparks = [];
  {
    const r = rng(1009), hues = Object.values(TINT);
    let list = [];
    try { list = JSON.parse(document.getElementById('sparks')?.textContent || '[]'); } catch {}
    list.forEach((s, i, all) => sparks.push({ t: s.t, d: s.d,
      r: 1.9 + (all.length > 1 ? i / (all.length - 1) : 0) * 1.5 + r() * 0.15,
      c: hues[i % hues.length].join(','), k: 0.45 + 0.55 * Math.sqrt(1 - i / all.length) }));
    // 同一圈上均匀错开,免得挤在一起
    sparks.forEach((s, i) => { s.a = 0.4 + ((i + (r() - 0.5) * 0.5) / sparks.length) * Math.PI * 2; s.w = 0.00012 * s.r ** -1.5; });
  }
  let hotSpark = null;
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  // 手机竖屏的驾驶舱整个转了 90°,原恒星和光点也绕自己的中心转 90°,横过手机看才是正的
  const coreRot = () => cockOn && body.classList.contains('cockpit-rot');
  const sparkXY = (s, x, y, R, t) => {
    const [px, py] = onDisk(x, y, R, s.r, s.a + s.w * t);
    return coreRot() ? [x - (py - y), y + (px - x)] : [px, py];
  };
  // 驾驶舱里每次跃迁后,离原恒星的远近和方位都会变:range.z 是远近(越大越近),dx / dy 是偏到舷窗哪一侧
  const range = { z: 1, dx: 0, dy: 0, to: { z: 1, dx: 0, dy: 0 } };
  function corePos(W, H) {
    const wide = W > 760, z = range.z;
    // 偏移按看的人的左右上下算:手机竖屏的驾驶舱转了 90°,左右偏移要落到屏幕的纵向上;
    // 舷窗矮(手机)时偏得少,上下几乎不偏,免得原恒星躲到舱框后面
    const rot = cockOn && body.classList.contains('cockpit-rot');
    const vw = rot ? H : W, vh = rot ? W : H, short = vh < 520;
    const ox = range.dx * vw * (short ? 0.55 : 1), oy = range.dy * vh * (short ? 0.3 : 1);
    return {
      x: W * (wide ? 0.56 : 0.5) + (rot ? -oy : ox),
      y: H * 0.46 - (2 - clamp(p, 0, 2)) * H * 0.72 + (rot ? ox : oy),
      R: Math.min(W, H) * (wide ? 0.11 : 0.14) * z,
    };
  }
  function setRange(z, dx = 0, dy = 0) {
    range.to = { z, dx, dy };
    if (REDUCED) Object.assign(range, range.to);
    cockpit?.setDist(3.2 / z);
    lastInput = performance.now(); sky.dirty(); wake();
  }
  const onDisk = (x, y, R, rr, a) => {
    const lx = Math.cos(a) * rr * R, ly = Math.sin(a) * rr * R * FLAT;
    return [x + lx * Math.cos(TILT) - ly * Math.sin(TILT), y + lx * Math.sin(TILT) + ly * Math.cos(TILT)];
  };
  // 包层和喷流预先烘成贴图(空闲时算一次):包层是分形噪声做的尘埃丝缕,沿喷流方向掏空两个锥形的空腔,
  // 一张压暗背后星光的暗尘、一张被核心照亮的暖色反光;喷流是一束边缘柔和、带细丝明暗的冷光
  let shell = null, glowMap = null, jetMap = null;
  function bakeCore() {
    if (shell) return;
    const S = 300, n = noise(77), dust = document.createElement('canvas'), lit = document.createElement('canvas');
    dust.width = dust.height = lit.width = lit.height = S;
    const dc = dust.getContext('2d'), lc = lit.getContext('2d'), di = dc.createImageData(S, S), li = lc.createImageData(S, S);
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const u = (i / S) * 2 - 1, v = (j / S) * 2 - 1, r = Math.hypot(u, v);
        if (r > 1) continue;
        const cone = Math.abs(Math.atan2(u, Math.abs(v) + 1e-3));
        const f = fbm(n, u * 3.4 + 7, v * 3.4 + 3, 5);
        const d = smooth(0.1, 0.42, r) * (1 - smooth(0.6, 1, r)) * smooth(0.2, 0.62, cone) * clamp((f - 0.36) * 2.4, 0, 1);
        const o = (j * S + i) * 4;
        di.data[o] = 14; di.data[o + 1] = 8; di.data[o + 2] = 18; di.data[o + 3] = 255 * 0.82 * d;
        // 离核心越近、越在空腔的壁上,被照得越亮
        const g = clamp(d ** 0.7 * Math.exp(-r * 2.6) * 1.5 + smooth(0.1, 0.24, r) * (1 - smooth(0.24, 0.5, r)) * f * 0.5 * smooth(0.2, 0.5, cone), 0, 1);
        li.data[o] = 255 * g; li.data[o + 1] = 128 * g; li.data[o + 2] = 84 * g; li.data[o + 3] = 255 * g;
      }
    }
    dc.putImageData(di, 0, 0);
    lc.putImageData(li, 0, 0);
    const JW = 40, JH = 300, jet = document.createElement('canvas'), jn = noise(91);
    jet.width = JW; jet.height = JH;
    const jc = jet.getContext('2d'), ji = jc.createImageData(JW, JH);
    for (let j = 0; j < JH; j++) {
      const v = j / JH, w = 0.12 + 0.88 * v ** 0.85, I = (1 - v) ** 1.3 * (0.5 + 0.5 * fbm(jn, v * 16, 0.5, 4)) * smooth(0, 0.04, v);
      for (let i = 0; i < JW; i++) {
        const x = (i / JW) * 2 - 1, a = I * Math.exp(-((x / w) ** 2) * 2.4), o = (j * JW + i) * 4;
        ji.data[o] = 190; ji.data[o + 1] = 212; ji.data[o + 2] = 255; ji.data[o + 3] = 255 * a;
      }
    }
    jc.putImageData(ji, 0, 0);
    shell = dust; glowMap = lit; jetMap = jet;
  }
  idle(bakeCore, { timeout: 5000 });
  function drawCore(ctx, now, W, H) {
    if (!coreRot()) return drawCoreUpright(ctx, now, W, H);
    const { x, y } = corePos(W, H);
    ctx.save();
    ctx.translate(x, y); ctx.rotate(Math.PI / 2); ctx.translate(-x, -y);
    drawCoreUpright(ctx, now, W, H);
    ctx.restore();
  }
  function drawCoreUpright(ctx, now, W, H) {
    const { x, y, R } = corePos(W, H);
    if (y + R * 4.5 < 0) return;
    // glow:星空那一站在上沿只透出一点暖光;vis:包层、盘、喷流,往深空走才出现
    // 驾驶舱锁定了天体时,背后的原恒星和光点退成暗影,免得和特写叠在一起
    coreFade += (coreFadeTo - coreFade) * (REDUCED ? 1 : 0.08);
    for (const k of ['z', 'dx', 'dy']) range[k] += (range.to[k] - range[k]) * (REDUCED ? 1 : 0.06);
    if (Math.abs(range.to.z - range.z) > 0.002 || Math.abs(range.to.dx - range.dx) > 0.001) sky.dirty();
    if (Math.abs(coreFadeTo - coreFade) > 0.004) sky.dirty();
    const t = REDUCED ? 0 : now, glow = smooth(0.75, 1.05, p) * coreFade, vis = smooth(1.15, 1.7, p) * coreFade, breath = 1 + 0.05 * Math.sin(t / 1300);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    let g = ctx.createRadialGradient(x, y, 0, x, y, R * 4.4 * breath);
    g.addColorStop(0, `rgba(255,132,72,${0.16 * glow})`);
    g.addColorStop(0.42, `rgba(176,62,92,${0.06 * glow})`);
    g.addColorStop(1, 'rgba(120,40,90,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - R * 4.6, y - R * 4.6, R * 9.2, R * 9.2);
    if (vis <= 0.002) { ctx.restore(); return; }
    bakeCore();
    // 包层:暗尘压在背后的星上,反光叠在上面;整团极慢地转
    const D = R * 7.2;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(TILT + t * 0.000004);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = vis;
    ctx.drawImage(shell, -D / 2, -D / 2, D, D);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = vis * (0.75 + 0.1 * Math.sin(t / 1300));
    ctx.drawImage(glowMap, -D / 2, -D / 2, D, D);
    ctx.globalAlpha = 1;
    ctx.restore();
    // 盘面的柔光,亮环在内侧
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(TILT);
    ctx.scale(1, FLAT);
    g = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 1.9);
    g.addColorStop(0, 'rgba(255,190,120,0)');
    g.addColorStop(0.18, `rgba(255,200,140,${0.3 * vis})`);
    g.addColorStop(0.45, `rgba(255,140,80,${0.12 * vis})`);
    g.addColorStop(1, 'rgba(255,120,70,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const particles = (front) => {
      for (const d of disk) {
        const a = d.a + d.w * t, sn = Math.sin(a);
        if ((sn > 0) !== front) continue;
        const [px, py] = onDisk(x, y, R, d.r, a);
        ctx.globalAlpha = vis * d.k * (front ? 0.95 : 0.5) * (1 - (d.r - 0.3) / 1.9);
        ctx.fillStyle = `rgb(${d.c[0]},${d.c[1]},${d.c[2]})`;
        ctx.fillRect(px - d.s / 2, py - d.s / 2, d.s, d.s);
      }
      ctx.globalAlpha = 1;
      for (const sp of sparks) {
        const a = sp.a + sp.w * t;
        if ((Math.sin(a) > 0) !== front) continue;
        const [px, py] = onDisk(x, y, R, sp.r, a), hot = sp === hotSpark;
        const k = sp.k, rad = (hot ? 60 : 44) * (0.6 + 0.4 * k), f = vis * (front ? 1 : 0.7), h = f * (0.55 + 0.45 * k);
        const sg = ctx.createRadialGradient(px, py, 0, px, py, rad);
        const c = sp.c;
        sg.addColorStop(0, `rgba(255,255,255,${f})`);
        sg.addColorStop(0.07, `rgba(${c},${f})`);
        sg.addColorStop(0.2, `rgba(${c},${h * 0.6})`);
        sg.addColorStop(0.5, `rgba(${c},${h * 0.16})`);
        sg.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = sg;
        ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
      }
      ctx.globalAlpha = 1;
    };
    particles(false);
    // 核心
    g = ctx.createRadialGradient(x, y, 0, x, y, R * 1.15 * breath);
    g.addColorStop(0, `rgba(255,250,240,${vis})`);
    g.addColorStop(0.09, `rgba(255,214,160,${0.9 * vis})`);
    g.addColorStop(0.3, `rgba(255,140,76,${0.32 * vis})`);
    g.addColorStop(1, 'rgba(255,110,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - R * 1.3, y - R * 1.3, R * 2.6, R * 2.6);
    // 喷流:沿盘面法线一上一下,带细丝的冷光,微微闪动;几团亮结顺着往外跑
    const L = R * 3.3, JW = R * 0.55;
    for (const dir of [-1, 1]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(TILT + (dir < 0 ? Math.PI : 0));
      ctx.globalAlpha = vis * (0.8 + 0.2 * Math.sin(t / 190 + dir * 2));
      ctx.drawImage(jetMap, -JW / 2, R * 0.04, JW, L);
      for (let k = 0; k < 3; k++) {
        const f = (t / 4200 + k / 3 + (dir > 0 ? 0.17 : 0)) % 1, ky = R * 0.1 + L * 0.85 * f, kr = R * (0.06 + 0.08 * f);
        const kg = ctx.createRadialGradient(0, ky, 0, 0, ky, kr);
        kg.addColorStop(0, `rgba(214,228,255,${0.45 * (1 - f)})`);
        kg.addColorStop(1, 'rgba(214,228,255,0)');
        ctx.fillStyle = kg;
        ctx.fillRect(-kr, ky - kr, kr * 2, kr * 2);
      }
      ctx.restore();
    }
    particles(true);
    // 提示跟着悬停的那颗光点走
    if (hotSpark && !deepTip.hidden) {
      const [hx, hy] = sparkXY(hotSpark, x, y, R, t);
      deepTip.style.left = `${Math.round(hx)}px`;
      deepTip.style.top = `${Math.round(hy - 6)}px`;
    }
    // 外面的物质沿螺线落向盘面
    for (const f of fall) {
      const ph = (f.ph + (t / 9000) * f.sp) % 1, rr = 3.2 - ph * 2.8, a = f.a + ph * 2.6;
      const [px, py] = onDisk(x, y, R, rr, a);
      ctx.globalAlpha = vis * 0.5 * Math.sin(Math.PI * ph);
      ctx.fillStyle = 'rgb(255,170,120)';
      ctx.fillRect(px - 0.7, py - 0.7, 1.4, 1.4);
    }
    ctx.restore();
  }

  /* ---------- 深空:悬停原恒星显示「下一篇」,点开一张卡片 ---------- */
  const latest = sky.latest;
  const dateText = (d) => { const [y, m, dd] = String(d).split(/[.\-/]/).map(Number); return `${y} 年${m ? ` ${m} 月` : ''}${dd ? ` ${dd} 日` : ''}`; };
  const hitCore = (cx, cy, k = 1.35) => { const { x, y, R } = corePos(innerWidth, innerHeight); return Math.hypot(cx - x, cy - y) < R * k; };
  function showNext() {
    deepTip.hidden = true;
    deepCard.innerHTML =
      '<p class="bayer">Protostar</p><h2>下一篇</h2>' +
      `<p class="dated">还在成形。上一篇写于 ${dateText(latest.d)}。</p>` +
      `<div class="acts"><a class="go" href="${new URL('rss.xml', import.meta.url).href}">订阅 RSS</a></div>` +
      '<button class="x" type="button" aria-label="关闭">×</button>';
    deepCard.querySelector('.x').addEventListener('click', hideNext);
    deepCard.hidden = false;
    if (innerWidth > 640) {
      const { x, y, R } = corePos(innerWidth, innerHeight), w = deepCard.offsetWidth, h = deepCard.offsetHeight;
      let left = x + R * 2;
      if (left + w > innerWidth - 16) left = x - R * 2 - w;
      deepCard.style.transform = `translate(${Math.round(clamp(left, 16, innerWidth - w - 16))}px,${Math.round(clamp(y - h * 0.45, 16, innerHeight - h - 16))}px)`;
    }
    chime.bell({ f: 130.81, g: 0.12, d: 4 });
  }
  function hideNext() { deepCard.hidden = true; deepTip.hidden = true; hotSpark = null; }
  deep.querySelector('.rss').href = new URL('rss.xml', import.meta.url).href;
  deep.querySelector('.back').addEventListener('click', () => step(-1));

  /* ---------- 宇航服小熊:在星云里漂,隔一阵钻进虫洞,从屏幕另一处钻出来 ---------- */
  const scene = (n) => new URL(`scene/astro-${n}.webp`, import.meta.url).href;
  const astro = deep.appendChild(document.createElement('div'));
  astro.className = 'astro';
  astro.innerHTML = `<div class="astro-in">${['float', 'wave', 'tumble'].map((n) => `<img data-pose="${n}" src="${scene(n)}" alt="" draggable="false">`).join('')}</div>`;
  // 虫洞:科幻片里那种球形透镜。球里是另一头的星空,越靠边压得越扁;轮廓一圈很细的亮环;
  // 周围的星光被拉成绕着球的弧线
  function makeHole(seed) {
    const cv = deep.appendChild(document.createElement('canvas'));
    cv.className = 'hole';
    const g = cv.getContext('2d'), r = rng(seed), inner = [], arcs = [];
    for (let i = 0; i < 260; i++) {
      const warm = r() < 0.25;
      inner.push({ a: r() * Math.PI * 2, d: Math.sqrt(r()), s: 0.4 + r() * 1.3 * r(), c: warm ? '255,214,170' : r() < 0.5 ? '200,220,255' : '255,255,255' });
    }
    for (let i = 0; i < 110; i++) arcs.push({ a: r() * Math.PI * 2, k: 1.04 + 0.9 * r() ** 1.8, w: 0.5 + r(), sp: (r() < 0.5 ? -1 : 1) * (0.00004 + r() * 0.00008) });
    const tint = r() < 0.5 ? ['70,110,210', '150,90,200'] : ['60,150,190', '200,110,150'];
    let raf = 0, size = 0;
    function draw(now) {
      const S = Math.round(cv.clientWidth * Math.min(devicePixelRatio, 2));
      if (S !== size) { size = cv.width = cv.height = S; }
      const C = S / 2, R = S * 0.24;
      g.clearRect(0, 0, S, S);
      // 背景被引力透镜扭曲:把虫洞周围那片真实的星空一圈圈重画,越靠近球被推得越开、越扭,
      // 透镜方程 源半径 = 像半径 - R²/像半径;往外慢慢淡回原样
      const src = sky.canvas, k = src.width / innerWidth, q = S / cv.clientWidth, edge = S * 0.5;
      for (let i = 0, N = 30; i < N; i++) {
        const r0 = R + (edge - R) * (i / N) ** 1.5, r1 = R + (edge - R) * ((i + 1) / N) ** 1.5, rd = (r0 + r1) / 2;
        const rs = Math.max(rd - (R * R) / rd, 1), m = rd / rs;
        g.save();
        g.beginPath(); g.arc(C, C, r1 + 0.5, 0, Math.PI * 2); g.arc(C, C, r0, 0, Math.PI * 2, true); g.clip();
        g.translate(C, C);
        g.rotate(0.6 * (R / rd) ** 2 + now * 0.00025 * (R / rd) ** 3);
        g.scale((m * q) / k, (m * q) / k);
        g.drawImage(src, -cv.cx * k, -cv.cy * k);
        g.restore();
      }
      g.globalCompositeOperation = 'destination-in';
      let fade = g.createRadialGradient(C, C, edge * 0.62, C, C, edge);
      fade.addColorStop(0, '#000'); fade.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = fade; g.fillRect(0, 0, S, S);
      g.globalCompositeOperation = 'lighter';
      // 被引力拉弯的背景星:离球越近,弧拉得越长越亮
      for (const s of arcs) {
        const rr = R * s.k, a = s.a + now * s.sp * (2.2 - s.k), len = Math.min(1.1, 0.06 / (s.k - 1));
        g.strokeStyle = `rgba(220,232,255,${Math.min(0.9, 0.18 / (s.k - 0.98))})`;
        g.lineWidth = s.w * S / 400;
        g.beginPath(); g.arc(C, C, rr, a, a + len); g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
      // 球里:另一头的星云和星空,慢慢转;越靠边被压得越挤
      g.save();
      g.beginPath(); g.arc(C, C, R, 0, Math.PI * 2); g.clip();
      g.fillStyle = '#03040c'; g.fillRect(0, 0, S, S);
      let gr = g.createRadialGradient(C - R * 0.3, C - R * 0.2, 0, C, C, R);
      gr.addColorStop(0, `rgba(${tint[0]},.55)`); gr.addColorStop(0.55, `rgba(${tint[1]},.25)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
      g.globalCompositeOperation = 'lighter';
      const turn = now * 0.00006;
      for (const s of inner) {
        const d = Math.sin(s.d * Math.PI / 2), a = s.a + turn, px = C + Math.cos(a) * d * R, py = C + Math.sin(a) * d * R, z = (1 - s.d * 0.7) * s.s * S / 400;
        g.fillStyle = `rgba(${s.c},${0.5 + 0.5 * (1 - s.d)})`;
        g.fillRect(px - z, py - z, z * 2, z * 2);
      }
      g.globalCompositeOperation = 'source-over';
      // 边缘变暗,像透过一块厚玻璃
      gr = g.createRadialGradient(C, C, R * 0.55, C, C, R);
      gr.addColorStop(0, 'rgba(2,3,10,0)'); gr.addColorStop(0.85, 'rgba(2,3,10,.55)'); gr.addColorStop(1, 'rgba(2,3,10,.9)');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
      g.restore();
      // 爱因斯坦环:贴着轮廓一圈很细的亮光,外面再一圈淡的
      g.globalCompositeOperation = 'lighter';
      gr = g.createRadialGradient(C, C, R * 0.96, C, C, R * 1.45);
      gr.addColorStop(0, 'rgba(200,220,255,.5)'); gr.addColorStop(0.15, 'rgba(160,190,255,.16)'); gr.addColorStop(1, 'rgba(120,150,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(C, C, R * 1.45, 0, Math.PI * 2); g.arc(C, C, R * 0.96, 0, Math.PI * 2, true); g.fill();
      const flick = 0.85 + 0.15 * Math.sin(now / 160);
      g.strokeStyle = `rgba(245,250,255,${0.95 * flick})`; g.lineWidth = S / 260;
      g.beginPath(); g.arc(C, C, R, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(200,220,255,.35)'; g.lineWidth = S / 500;
      g.beginPath(); g.arc(C, C, R * 1.07, 0, Math.PI * 2); g.stroke();
      g.globalCompositeOperation = 'source-over';
      raf = requestAnimationFrame(draw);
    }
    cv.start = () => { if (!raf) raf = requestAnimationFrame(draw); };
    cv.stop = () => { cancelAnimationFrame(raf); raf = 0; };
    return cv;
  }
  const holes = [makeHole(77), makeHole(313)];
  let bx = innerWidth <= 640 ? 0.2 : 0.27, by = innerWidth <= 640 ? 0.7 : 0.62, warping = false, warpTimer = 0;
  // 失重里没有上下:当前朝向记着,穿完虫洞随机停在一个角度
  let ang = -30 + Math.random() * 60;
  astro.style.rotate = `${ang}deg`;
  // 惯性旋转:角速度 w(度/秒)按摩擦指数衰减,慢到几乎不动就停
  let spinRaf = 0;
  function spin(w) {
    cancelAnimationFrame(spinRaf);
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ang = (ang + w * dt) % 360;
      w *= Math.exp(-dt / 1.4);
      astro.style.rotate = `${ang}deg`;
      spinRaf = Math.abs(w) > 2 ? requestAnimationFrame(tick) : 0;
    };
    spinRaf = requestAnimationFrame(tick);
  }
  const pose = (n) => astro.querySelectorAll('img').forEach((im) => im.classList.toggle('on', im.dataset.pose === n));
  const place = () => { astro.style.left = `${bx * 100}%`; astro.style.top = `${by * 100}%`; };
  pose('float');
  place();
  // 出口挑一处空地:避开左上标题、中间的原恒星和底部按钮,离开原处够远
  function pickSpot() {
    const W = innerWidth, H = innerHeight, { x, y, R } = corePos(W, H), near = Math.random() < 0.4;
    for (let i = 0; i < 40; i++) {
      let nx = 0.08 + Math.random() * 0.84, ny = 0.24 + Math.random() * 0.56;
      // 四成的时候贴着原恒星张开,让星云和喷流被透镜扭弯
      if (near) { const a = Math.random() * Math.PI * 2, d = R * (1.6 + Math.random()); nx = (x + Math.cos(a) * d) / W; ny = (y + Math.sin(a) * d) / H; }
      if (nx < 0.06 || nx > 0.94 || ny < 0.12 || ny > 0.86) continue;
      const px = nx * W, py = ny * H;
      if (Math.hypot(px - x, py - y) < R * (near ? 1.5 : 3)) continue;
      if (px < 480 && py < 220) continue;
      if (Math.hypot((nx - bx) * W, (ny - by) * H) < Math.min(W, H) * (near ? 0.15 : 0.35)) continue;
      return [nx, ny];
    }
    return [1 - bx, by];
  }
  const openHole = (h, nx, ny) => {
    h.style.left = `${nx * 100}%`;
    h.style.top = `${ny * 100}%`;
    h.cx = nx * innerWidth;
    h.cy = ny * innerHeight;
    h.start();
    return h.animate([{ opacity: 0, scale: 0.1 }, { opacity: 1, scale: 1 }], { duration: 650, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' }).finished;
  };
  // 驾驶舱的「前进四」:舷窗正中张开一个大虫洞,停一会儿让人看清透镜扭曲,再迎面冲进去
  async function lensJump(onPlunge) {
    const h = holes[0];
    h.getAnimations().forEach((a) => a.cancel());
    h.classList.add('big');
    await openHole(h, 0.5, 0.5);
    await new Promise((ok) => setTimeout(ok, 900));
    onPlunge?.();
    await h.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 3.2 }], { duration: 800, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' }).finished;
    h.stop();
    h.classList.remove('big');
  }
  const closeHole = (h) => h.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.1 }], { duration: 700, easing: 'ease-in', fill: 'forwards' }).finished.then(() => h.stop());
  async function warp() {
    if (warping || !atDeep() || REDUCED || cockOn) return;
    warping = true;
    const [nx, ny] = pickSpot(), [inH, outH] = holes;
    await openHole(inH, bx, by);
    cancelAnimationFrame(spinRaf);
    astro.getAnimations().forEach((a) => a.cancel());
    // 先带着当前朝向转起来,缩小一些再换成翻滚的图,免得换图那一下看得出跳
    setTimeout(() => pose('tumble'), 320);
    await astro.animate([{ scale: 1, rotate: `${ang}deg`, opacity: 1 }, { scale: 0.04, rotate: `${ang + 600}deg`, opacity: 0 }], { duration: 950, easing: 'cubic-bezier(.6,0,.9,.5)', fill: 'forwards' }).finished;
    closeHole(inH);
    await new Promise((ok) => setTimeout(ok, 350));
    bx = nx; by = ny; place();
    await openHole(outH, bx, by);
    // 出来时还很小、转得飞快,这时换回漂浮的图;之后靠惯性慢慢转停,停在哪就是哪
    astro.getAnimations().forEach((a) => a.cancel());
    pose('float');
    spin((Math.random() < 0.5 ? -1 : 1) * (380 + Math.random() * 320));
    await astro.animate([{ scale: 0.04, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 1000, easing: 'cubic-bezier(.15,.6,.3,1)', fill: 'forwards' }).finished;
    closeHole(outH);
    pose('float');
    warping = false;
    later();
  }
  // 停在深空时,每隔 14~28 秒穿一次
  function later() { clearTimeout(warpTimer); warpTimer = setTimeout(() => (atDeep() && !cockOn ? warp() : later()), 14000 + Math.random() * 14000); }
  later();
  astro.addEventListener('pointerenter', () => {
    if (warping) return;
    pose('wave');
    const r = astro.getBoundingClientRect();
    deepTip.textContent = '自然选择，前进四！';
    deepTip.style.left = `${Math.round(r.left + r.width / 2)}px`;
    deepTip.style.top = `${Math.round(r.top + r.height * 0.1)}px`;
    deepTip.hidden = false;
  });
  astro.addEventListener('pointerleave', () => { deepTip.hidden = true; if (!warping) pose('float'); });
  astro.addEventListener('click', () => {
    deepTip.hidden = true; chime.bell({ f: 523.25, g: 0.08, d: 2 }); warp(); });

  /* ---------- 驾驶舱视角(cockpit.js):底部开关或按 C 切换,记在本地 ---------- */
  const cockBtn = deep.querySelector('.cock');
  // 手机竖屏放不下 16:9 的驾驶舱:整个驾驶舱转 90°,横过手机来看
  const PORTRAIT = matchMedia('(max-width: 640px) and (orientation: portrait)');
  const rotate = () => { body.classList.toggle('cockpit-rot', cockOn && PORTRAIT.matches); sky.dirty(); };
  PORTRAIT.addEventListener('change', rotate);
  async function setCockpit(on) {
    cockOn = on;
    rotate();
    try { localStorage.setItem('fb-cockpit', on ? '1' : ''); } catch {}
    cockBtn.setAttribute('aria-pressed', String(on));
    body.classList.toggle('cockpit-on', on);
    if (on) hideNext();
    if (on && !cockpit) {
      const { mountCockpit } = await import('./cockpit.js');
      cockpit = mountCockpit({
        host: deep, latest, chime, lens: lensJump,
        // 跃迁去原恒星:飞到它跟前;去别的天体:退到远处,原恒星偏到舷窗一侧
        onTravel: (id) => {
          if (id === 'protostar') setRange(1.55, 0, 0.02);
          else { const side = Math.random() < 0.5 ? -1 : 1; setRange(0.38 + Math.random() * 0.22, side * (0.12 + Math.random() * 0.1), -0.06 + Math.random() * 0.1); }
        },
        // 锁定时背后的原恒星压暗;它在跟前(和特写重叠)压得更狠
        onLock: (id) => {
          coreFadeTo = !id ? 1 : range.to.z > 1 ? 0.12 : 0.35; lastInput = performance.now(); sky.dirty(); wake(); },
        ideas: sparks,
        rss: new URL('rss.xml', import.meta.url).href,
      });
      cockpit.run(atDeep());
    }
    cockpit?.show(cockOn);
    if (!cockOn) setRange(1);
    sky.dirty();
  }
  cockBtn.addEventListener('click', () => setCockpit(!cockOn));
  try { if (localStorage.getItem('fb-cockpit')) setCockpit(true); } catch {}
  // 原恒星正中优先:光点转到核心正前方时,点在核心上还是算点原恒星
  const sparkAt = (cx, cy) => {
    if (hitCore(cx, cy, 0.5)) return null;
    const { x, y, R } = corePos(innerWidth, innerHeight), t = REDUCED ? 0 : performance.now();
    let best = null, bd = 30;
    for (const sp of sparks) {
      const [px, py] = sparkXY(sp, x, y, R, t), d = Math.hypot(cx - px, cy - py);
      if (d < bd) { bd = d; best = sp; }
    }
    return best;
  };
  function showSpark(sp) {
    const { x, y, R } = corePos(innerWidth, innerHeight), [px, py] = sparkXY(sp, x, y, R, REDUCED ? 0 : performance.now());
    deepTip.innerHTML = `${esc(sp.t)}<i>灵感${sp.d ? ` · ${esc(sp.d)}` : ''}</i>`;
    deepTip.style.left = `${Math.round(px)}px`;
    deepTip.style.top = `${Math.round(py - 6)}px`;
    deepTip.hidden = false;
  }
  sky.canvas.addEventListener('pointermove', (e) => {
    lastInput = performance.now();
    if (!atDeep()) return;
    const sp = e.pointerType === 'mouse' ? sparkAt(e.clientX, e.clientY) : null;
    if (sp !== hotSpark) { hotSpark = sp; sky.dirty(); }
    if (sp) {
      sky.canvas.style.cursor = 'default';
      showSpark(sp);
      wake();
      return;
    }
    const hit = e.pointerType === 'mouse' && hitCore(e.clientX, e.clientY);
    sky.canvas.style.cursor = hit ? 'pointer' : '';
    if (hit && deepCard.hidden) {
      const { x, y, R } = corePos(innerWidth, innerHeight);
      deepTip.innerHTML = '下一篇<i>正在成形</i>';
      deepTip.style.left = `${Math.round(x)}px`;
      deepTip.style.top = `${Math.round(y - R * 0.9)}px`;
      deepTip.hidden = false;
    } else deepTip.hidden = true;
    wake();
  });
  sky.canvas.addEventListener('click', (e) => {
    if (!atDeep()) return;
    const sp = sparkAt(e.clientX, e.clientY);
    if (sp) { hideNext(); hotSpark = sp; showSpark(sp); sky.dirty(); return; }
    // 驾驶舱里不弹「下一篇」卡片:点原恒星就锁定它,点空白什么都不做
    if (cockOn) { if (cockpit && hitCore(e.clientX, e.clientY)) cockpit.lockId('protostar'); return; }
    if (hitCore(e.clientX, e.clientY)) showNext(); else hideNext();
  });

  /* ---------- 晨昏切换时天色跟着房间一起变 ---------- */
  new MutationObserver(() => {
    const want = html.classList.contains('night') ? 1 : 0;
    if (want === nightTo) return;
    nightTo = want;
    nightTw = REDUCED ? null : { from: nightT, to: want, t0: performance.now() };
    if (REDUCED) nightT = want;
    sky.dirty();
    wake();
  }).observe(html, { attributes: true, attributeFilter: ['class'] });

  // 直接打开 /#stars(或从文章返回时页面被重新加载):首帧就在天上
  if (HASH.indexOf(location.hash) > 0) go(HASH.indexOf(location.hash), { instant: true });
  else apply();

  return {
    route(name) {
      const to = Math.max(0, HASH.indexOf('#' + name));
      if (to !== goal) go(to);
    },
    launch,
    // 首页「环境音」开关:AudioContext 由 scene2d.js 在点击里建好传进来
    sound(on, ctx) {
      if (ctx) chime.use(ctx);
      chime.setOn(on);
      chime.drone('core', on && atDeep(), CORE_PAD);
    },
    // 鼠标 / 陀螺仪的视差,-1 ~ 1。白天停在小屋时天空只是一片底色,挪了也看不出来,不用重画;
    // 变化不到半个像素也不画(手机拿在手里时陀螺仪一直有细小的抖动)
    parallax(x, y) {
      mx = x;
      my = y;
      if (p >= 0.5 || (p <= 0 && nightT === 0)) return;
      const par = 1 - smooth(0, 0.5, clamp(p, 0, 2));
      if (Math.abs(-mx * 7 * par - shownX) < 0.4 && Math.abs(-my * 5 * par - shownY) < 0.4) return;
      setView();
    },
  };
}
