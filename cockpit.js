/* 深空的驾驶舱视角:全息 HUD 浮在舷窗外的原恒星上。
   雷达中心是原恒星,周围是四个真实天体,「前进四」跃迁后随机锁定一个,
   锁定时展开全息特写和扫描读数。world.js 在第一次打开驾驶舱时才加载这个文件。 */

const PROTOSTAR = { id: 'protostar', name: '下一篇', kind: '原恒星', file: 'protostar', c: '255,170,110' };
// 雷达上的天体:r 是离中心多远(占雷达半径的比例),a 是起始方位;读数都是这个天体自己的
const BODIES = [
  { id: 'rigel', name: '参宿七', code: 'β ORI', kind: '蓝超巨星', file: 'blue-giant', c: '106,168,255', r: 0.34, a: 0.5,
    facts: [['光谱型', 'B8 Ia'], ['表面温度', '约 12,000 K'], ['距离', '约 860 光年']] },
  { id: 'crab', name: '蟹状星云脉冲星', code: 'PSR B0531+21', kind: '脉冲星', file: 'pulsar', c: '179,145,255', r: 0.48, a: 2.1,
    facts: [['自转周期', '33 毫秒'], ['距离', '约 6,500 光年'], ['来历', '1054 年超新星留下的中子星,宋人记为「客星」']] },
  { id: 'cats-eye', name: '猫眼星云', code: 'NGC 6543', kind: '行星状星云', file: 'nebula', c: '79,214,180', r: 0.61, a: 3.7,
    facts: [['中心星温度', '约 80,000 K'], ['距离', '约 3,300 光年'], ['所在', '天龙座']] },
  { id: 'betelgeuse', name: '参宿四', code: 'α ORI', kind: '红超巨星', file: 'red-giant', c: '240,154,138', r: 0.73, a: 5.2,
    facts: [['光谱型', 'M1–M2 Ia'], ['表面温度', '约 3,600 K'], ['距离', '约 550 光年']] },
];
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const scene = (n) => new URL(`scene/${n}`, import.meta.url).href;
const days = (d) => {
  const [y, m = 1, dd = 1] = String(d).split(/[.\-/]/).map(Number);
  return Math.max(0, Math.floor((Date.now() - new Date(y, m - 1, dd)) / 864e5));
};

export function mountCockpit({ host, ideas, latest, chime, rss, lens, onLock, onTravel }) {
  const targets = [PROTOSTAR, ...BODIES];

  const el = host.appendChild(document.createElement('div'));
  el.className = 'cockpit';
  el.innerHTML = `<div class="stage">
    <canvas class="flow" aria-hidden="true"></canvas>
    <img class="frame" src="${scene('cockpit.webp')}" alt="" draggable="false">
    <div class="hud-top"><span>HDG <b class="hdg">042</b>°</span><span>VEL <b class="vel">0.31</b>c</span><span>DST <b class="dst">3.2</b> AU</span><span>T+<b>${days(latest.d)}</b>d</span></div>
    <section class="hud-radar"><p class="hud-label">Radar / 雷达<span class="brg">BRG 000°</span></p><canvas width="720" height="720"></canvas></section>
    <section class="hud-comms"><p class="hud-label">Comms / 通讯</p>
      <a href="${esc(rss)}">RSS</a><a href="mailto:zcx_bruin@foxmail.com">Mail</a><a href="https://github.com/zcx4u" target="_blank" rel="noopener">GitHub</a></section>
    <button type="button" class="lever" aria-label="前进四 · 跃迁"><b>前进四 · 跃迁</b></button>
    <div class="hud-lock" hidden>
      <div class="lock-view"><img alt=""><i class="br tl"></i><i class="br tr"></i><i class="br bl"></i><i class="br br2"></i><i class="scan"></i></div>
      <div class="lock-info"></div>
      <button type="button" class="lock-x" aria-label="解除锁定">×</button>
    </div>
    <div class="hud-jump" aria-hidden="true"></div></div>`;
  const $ = (s) => el.querySelector(s);
  const lockBox = $('.hud-lock'), lockImg = $('.lock-view img'), info = $('.lock-info'), jump = $('.hud-jump');

  /* ---------- 雷达:原恒星在中心,天体绕着它慢慢转,里圈快外圈慢;扫描线扫过时亮一下 ---------- */
  const rc = $('.hud-radar canvas'), g = rc.getContext('2d');
  g.scale(2, 2); // 画在 360 的坐标里,实际 720 像素,够清楚
  let current = null, raf = 0;
  const C = 180, RR = 150, TAU = Math.PI * 2;
  const blipXY = (b, t) => {
    const a = b.a + 0.000012 * b.r ** -1.5 * t;
    return [C + Math.cos(a) * b.r * RR, C + Math.sin(a) * b.r * RR];
  };
  // 屏上的底噪:一把固定的小点,各自闪
  const noise = Array.from({ length: 70 }, () => { const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * RR; return [C + Math.cos(a) * d, C + Math.sin(a) * d, Math.random() * 6]; });
  const hud = (a) => `rgba(150,205,255,${a})`;
  /* ---------- 巡航:舷窗外的星尘从中心往外掠过,越到边上越快、拉成线;跃迁时猛地加速 ---------- */
  const fc = $('.flow'), fg = fc.getContext('2d');
  const dust = Array.from({ length: 220 }, () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() }));
  let speed = 1, boost = 0, lastT = 0;
  const STILL = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function flow(now) {
    if (STILL) return;
    const dt = Math.min(0.05, lastT ? (now - lastT) / 1000 : 0.016);
    lastT = now;
    const W = Math.round(fc.clientWidth * Math.min(devicePixelRatio, 2)), H = Math.round(fc.clientHeight * Math.min(devicePixelRatio, 2));
    if (fc.width !== W || fc.height !== H) { fc.width = W; fc.height = H; }
    speed += ((1 + boost * 14) - speed) * Math.min(1, dt * (boost ? 3 : 1.8));
    fg.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H * 0.52, f = Math.min(W, H) * 0.5;
    fg.lineCap = 'round';
    for (const d of dust) {
      const z0 = d.z;
      d.z -= dt * 0.14 * speed;
      if (d.z <= 0.02) { d.x = Math.random() * 2 - 1; d.y = Math.random() * 2 - 1; d.z = 1; continue; }
      const x1 = cx + (d.x / d.z) * f, y1 = cy + (d.y / d.z) * f, x0 = cx + (d.x / z0) * f, y0 = cy + (d.y / z0) * f;
      if (x1 < 0 || x1 > W || y1 < 0 || y1 > H) { d.x = Math.random() * 2 - 1; d.y = Math.random() * 2 - 1; d.z = 1; continue; }
      const near = 1 - d.z;
      fg.strokeStyle = `rgba(210,228,255,${Math.min(0.85, 0.08 + near * (0.7 + boost * 0.3))})`;
      fg.lineWidth = (0.4 + near * 1.4) * Math.min(devicePixelRatio, 2);
      fg.beginPath(); fg.moveTo(x0, y0); fg.lineTo(x1, y1); fg.stroke();
    }
  }
  function radar(now) {
    g.clearRect(0, 0, 360, 360);
    // 屏幕:深青底,边缘压暗
    let gr = g.createRadialGradient(C, C, 0, C, C, RR + 6);
    gr.addColorStop(0, 'rgba(20,60,80,.55)'); gr.addColorStop(0.85, 'rgba(8,24,40,.55)'); gr.addColorStop(1, 'rgba(4,10,20,.8)');
    g.fillStyle = gr; g.beginPath(); g.arc(C, C, RR + 6, 0, TAU); g.fill();
    // 外圈刻度:5° 短刻,30° 长刻,四个方位数字
    g.strokeStyle = hud(0.5); g.lineWidth = 1;
    g.beginPath(); g.arc(C, C, RR + 6, 0, TAU); g.stroke();
    for (let d = 0; d < 360; d += 5) {
      const a = (d - 90) * Math.PI / 180, l = d % 30 ? 4 : 9;
      g.strokeStyle = hud(d % 30 ? 0.35 : 0.7);
      g.beginPath(); g.moveTo(C + Math.cos(a) * (RR + 6), C + Math.sin(a) * (RR + 6)); g.lineTo(C + Math.cos(a) * (RR + 6 - l), C + Math.sin(a) * (RR + 6 - l)); g.stroke();
    }
    g.fillStyle = hud(0.75); g.font = '9px ui-monospace,monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    [['000', 0], ['090', 90], ['180', 180], ['270', 270]].forEach(([txt, d]) => { const a = (d - 90) * Math.PI / 180; g.fillText(txt, C + Math.cos(a) * (RR + 17), C + Math.sin(a) * (RR + 17)); });
    // 量程圈(虚线)和十字、对角线
    g.setLineDash([2, 4]); g.strokeStyle = hud(0.28);
    for (const k of [0.33, 0.66]) { g.beginPath(); g.arc(C, C, RR * k, 0, TAU); g.stroke(); }
    g.setLineDash([]);
    g.strokeStyle = hud(0.18);
    g.beginPath(); g.moveTo(C - RR, C); g.lineTo(C + RR, C); g.moveTo(C, C - RR); g.lineTo(C, C + RR);
    const dd = RR * 0.707; g.moveTo(C - dd, C - dd); g.lineTo(C + dd, C + dd); g.moveTo(C - dd, C + dd); g.lineTo(C + dd, C - dd); g.stroke();
    g.fillStyle = hud(0.45); g.font = '8px ui-monospace,monospace'; g.textAlign = 'left';
    g.fillText('1 AU', C + 3, C - RR * 0.33 - 5); g.fillText('2 AU', C + 3, C - RR * 0.66 - 5);
    // 底噪
    for (const [x, y, ph] of noise) { g.fillStyle = hud(0.08 + 0.12 * Math.max(0, Math.sin(now / 180 + ph * 7))); g.fillRect(x, y, 1, 1); }
    // 扫描:60° 余辉拖尾 + 一根亮的前沿
    const sweep = ((now / 3200) % 1) * TAU;
    gr = g.createConicGradient(sweep - Math.PI / 3, C, C);
    gr.addColorStop(0, 'rgba(120,220,255,0)'); gr.addColorStop(1 / 6, 'rgba(120,220,255,.28)'); gr.addColorStop(1 / 6 + 0.001, 'rgba(120,220,255,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(C, C); g.arc(C, C, RR, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(190,240,255,.9)'; g.lineWidth = 1.4; g.shadowColor = 'rgba(150,230,255,.9)'; g.shadowBlur = 8;
    g.beginPath(); g.moveTo(C, C); g.lineTo(C + Math.cos(sweep) * RR, C + Math.sin(sweep) * RR); g.stroke();
    g.shadowBlur = 0; g.lineWidth = 1;
    // 中心:原恒星
    g.fillStyle = 'rgba(255,190,130,.95)'; g.shadowColor = 'rgba(255,170,110,.9)'; g.shadowBlur = 10;
    g.beginPath(); g.arc(C, C, 3.5, 0, TAU); g.fill(); g.shadowBlur = 0;
    g.strokeStyle = 'rgba(255,190,130,.5)'; g.beginPath(); g.moveTo(C - 9, C); g.lineTo(C + 9, C); g.moveTo(C, C - 9); g.lineTo(C, C + 9); g.stroke();
    // 各天体:被扫到时亮起并荡开一圈回波,之后慢慢暗下去;菱形光标 + 代号
    g.font = '9px ui-monospace,monospace';
    for (const t of BODIES) {
      const [x, y] = blipXY(t, now), a = (Math.atan2(y - C, x - C) + TAU) % TAU;
      const since = ((sweep - a + TAU * 2) % TAU) / TAU, hot = Math.max(0, 1 - since * 2.2);
      const k = 3.5 + 2.5 * hot;
      g.fillStyle = `rgba(${t.c},${0.35 + 0.65 * hot})`; g.shadowColor = `rgba(${t.c},.9)`; g.shadowBlur = 10 * hot;
      g.beginPath(); g.moveTo(x, y - k); g.lineTo(x + k, y); g.lineTo(x, y + k); g.lineTo(x - k, y); g.closePath(); g.fill(); g.shadowBlur = 0;
      if (since < 0.25) { const pr = 6 + since * 70; g.strokeStyle = `rgba(${t.c},${0.7 * (1 - since * 4)})`; g.beginPath(); g.arc(x, y, pr, 0, TAU); g.stroke(); }
      if (current === t) {
        g.save(); g.translate(x, y); g.rotate(now / 900); g.setLineDash([5, 4]); g.strokeStyle = `rgba(${t.c},.95)`;
        g.beginPath(); g.arc(0, 0, 12, 0, TAU); g.stroke(); g.restore();
      }
      g.fillStyle = hud(0.45 + 0.5 * hot); g.textAlign = 'left';
      g.fillText(t.code, x + 9, y - 8);
    }
    // 灵感:外圈的未知信号
    ideas.forEach((s, i) => {
      const a = i * 2.4 + now * 0.00005, f = 0.5 + 0.5 * Math.sin(now / 300 + i);
      g.fillStyle = `rgba(214,230,255,${0.2 + 0.5 * f})`;
      g.fillRect(C + Math.cos(a) * (RR - 8) - 1.5, C + Math.sin(a) * (RR - 8) - 1.5, 3, 3);
    });
    // 扫描线质感
    g.fillStyle = 'rgba(0,0,0,.12)';
    for (let yy = C - RR; yy < C + RR; yy += 3) g.fillRect(C - RR, yy, RR * 2, 1);
    $('.brg').textContent = `BRG ${String(Math.round((sweep * 180 / Math.PI + 90) % 360)).padStart(3, '0')}°`;
    $('.hdg').textContent = String(Math.round(42 + 4 * Math.sin(now / 5000))).padStart(3, '0');
    $('.vel').textContent = (0.31 + 0.02 * Math.sin(now / 3700)).toFixed(2);
    flow(now);
    raf = requestAnimationFrame(radar);
  }
  rc.addEventListener('click', (e) => {
    // offsetX 是画布自己坐标系里的位置,驾驶舱被转了 90° 也算得对
    const x = (e.offsetX / rc.clientWidth) * 360, y = (e.offsetY / rc.clientHeight) * 360, now = performance.now();
    if (Math.hypot(x - C, y - C) < 18) return lock(PROTOSTAR);
    let best = null, bd = 30;
    for (const t of BODIES) {
      const [bx, by] = blipXY(t, now), d = Math.hypot(x - bx, y - by);
      if (d < bd) { bd = d; best = t; }
    }
    if (best) lock(best);
  });

  /* ---------- 锁定:全息特写 + 扫描读数 ---------- */
  function lock(t) {
    current = t;
    lockBox.style.setProperty('--c', t.c);
    lockImg.src = scene(`body-${t.file}.webp`);
    info.innerHTML = t.facts
      ? `<p class="hud-label">Target locked / 已锁定</p><h3>${t.name}</h3><p class="kind">${t.kind} · ${t.code}</p>
         <dl>${t.facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`
      : `<p class="hud-label">Target locked / 已锁定</p><h3>下一篇</h3><p class="kind">原恒星 · 成形中</p>
         <dl><dt>距上一篇</dt><dd>${days(latest.d)} 天</dd>${ideas.length ? `<dt>吸积中</dt><dd><ul>${ideas.slice(0, 4).map((s) => `<li>${esc(s.t)}</li>`).join('')}</ul></dd>` : ''}</dl>`;
    lockBox.hidden = false;
    lockBox.classList.remove('in'); void lockBox.offsetWidth; lockBox.classList.add('in');
    chime?.bell({ f: 659.25, g: 0.06, d: 1.6 });
    onLock?.(t.id);
  }
  function unlock() { current = null; lockBox.hidden = true; onLock?.(null); }
  $('.lock-x').addEventListener('click', unlock);

  /* ---------- 前进四:穿过虫洞,随机锁定一个(不重复上一个) ---------- */
  let engaging = false, lastHop = null; // lastHop:上一次跃迁去的地方,解除锁定后也不重复
  $('.lever').addEventListener('click', async () => {
    if (engaging) return;
    engaging = true;
    const lever = $('.lever');
    lever.classList.add('pulled');
    unlock();
    chime?.bell({ f: 196, g: 0.1, d: 2.5 });
    // 舷窗正中张开虫洞,背景被引力透镜扭弯;冲进去的一刻拉出星线
    // 先定下要去哪,冲进虫洞的一刻开始换位置,出来再锁定
    const pool = targets.filter((t) => t !== current && t !== lastHop), next = pool[Math.floor(Math.random() * pool.length)];
    lastHop = next;
    boost = 0.25;
    await lens?.(() => { boost = 1; onTravel?.(next.id); jump.classList.remove('go'); void jump.offsetWidth; jump.classList.add('go'); });
    boost = 0;
    lock(next);
    lever.classList.remove('pulled');
    engaging = false;
  });

  // 驾驶舱打开、镜头又停在深空时才画雷达和星尘;镜头不在深空时驾驶舱看不见,不用画
  let shown = false, running = false;
  const animate = () => { cancelAnimationFrame(raf); raf = shown && running ? requestAnimationFrame(radar) : 0; };
  return {
    show(on) {
      el.classList.toggle('on', on);
      shown = on;
      animate();
      if (!on) unlock();
    },
    run(on) { running = on; animate(); },
    setDist(au) { $('.dst').textContent = au.toFixed(1); },
    lockId(id) { const t = targets.find((x) => x.id === id); if (t) lock(t); },
    escape() { if (!lockBox.hidden) { unlock(); return true; } return false; },
  };
}
