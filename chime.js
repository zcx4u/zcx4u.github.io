// 星星的声音:每颗星一个音,纯 Web Audio 合成,没有音频文件。星图页和首页的天空共用。
// 音高:全站共用 C 大调五声音阶,不会互相打架。星座决定音区,写作时间决定音级(越新越高,
// 所以开场按时间点亮时是一串往上走的旋律),篇幅决定响度和余音(写得越长,响得越久)。
// 音色:玻璃钟一样的几组正弦泛音,外加合成的混响尾巴
const PENTA = [0, 2, 4, 7, 9];
const ROOT = { iOS: 60, Tools: 55, Agent: 67, Testing: 64 };
const midi = (m) => 440 * 2 ** ((m - 69) / 12);

// 由星的数据算出它的音:age 0(最早)~ 1(最新),size 0 ~ 1(相对篇幅)
export function voiceOf(group, age, size) {
  const d = Math.round(Math.max(0, Math.min(1, age)) * 9);
  const note = (ROOT[group] ?? 62) + PENTA[d % 5] + 12 * Math.floor(d / 5);
  return { f: midi(note), g: 0.05 + 0.11 * size, d: 1.4 + 2.4 * size };
}

// 星图页自己建 AudioContext(ensure,必须在点击 / 按键里调用);首页把「环境音」那个传进来(use)。
// on 是用户的开关,和 AudioContext 分开:开关关着时什么都不响,但上下文留着,再打开不用重建
export function createChime() {
  let ctx = null, out = null, wet = null, on = false, last = 0;
  const pads = new Map();
  function impulse(c, sec) {
    const n = Math.floor(c.sampleRate * sec), buf = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3.2;
    }
    return buf;
  }
  function use(c) {
    if (!c || c === ctx) return;
    ctx = c;
    out = ctx.createGain();
    out.gain.value = 0.55;
    out.connect(ctx.destination);
    const verb = ctx.createConvolver();
    verb.buffer = impulse(ctx, 3.2);
    wet = ctx.createGain();
    wet.gain.value = 0.42;
    wet.connect(verb).connect(out);
    pads.clear();
  }
  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      use(new AC());
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  const live = () => on && ctx && ctx.state === 'running';
  function setOn(v) {
    on = !!v;
    if (!on) for (const name of [...pads.keys()]) drone(name, false);
  }
  // 一个钟音;throttle 毫秒内连发的只响第一个(拖时间轴时一口气点亮很多颗)
  function bell({ f, g = 0.1, d = 2 }, { when = 0, throttle = 0 } = {}) {
    if (!live()) return;
    const t = ctx.currentTime + when;
    if (throttle && t - last < throttle / 1000) return;
    last = t;
    for (const [mul, amp, dk] of [[1, 1, 1], [2.756, 0.32, 0.55], [5.404, 0.14, 0.32], [8.933, 0.06, 0.2]]) {
      const o = ctx.createOscillator(), e = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f * mul;
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(g * amp, t + 0.006);
      e.gain.exponentialRampToValueAtTime(0.0001, t + d * dk);
      o.connect(e);
      e.connect(out);
      e.connect(wet);
      o.start(t);
      o.stop(t + d * dk + 0.05);
    }
  }
  // 流星划过:一阵滤过的噪声,音高往下扫
  function whoosh(g = 0.06) {
    if (!live()) return;
    const t = ctx.currentTime, n = Math.floor(ctx.sampleRate * 0.9);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), e = ctx.createGain();
    src.buffer = buf;
    bp.type = 'bandpass';
    bp.Q.value = 6;
    bp.frequency.setValueAtTime(2600, t);
    bp.frequency.exponentialRampToValueAtTime(380, t + 0.8);
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(g, t + 0.12);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
    src.connect(bp).connect(e);
    e.connect(out);
    e.connect(wet);
    src.start(t);
  }
  // 持续音:几个略微失谐的正弦,经慢慢起伏的低通。长曝光(expo)和深空里的原恒星(core)各用一个
  function drone(name, want, { freqs = [65.41, 98.0, 131.2], level = 0.09, lfo = 0.07 } = {}) {
    const pad = pads.get(name);
    if (want && !pad) {
      if (!live()) return;
      const t = ctx.currentTime;
      const e = ctx.createGain(), lp = ctx.createBiquadFilter(), mod = ctx.createOscillator(), depth = ctx.createGain();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      mod.frequency.value = lfo;
      depth.gain.value = 260;
      mod.connect(depth).connect(lp.frequency);
      const oscs = freqs.map((f) => { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f; o.connect(lp); o.start(t); return o; });
      lp.connect(e);
      e.connect(out);
      e.connect(wet);
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(level, t + 3);
      mod.start(t);
      pads.set(name, { e, oscs, mod });
    } else if (!want && pad) {
      pads.delete(name);
      const t = ctx.currentTime;
      pad.e.gain.cancelScheduledValues(t);
      pad.e.gain.setValueAtTime(pad.e.gain.value, t);
      pad.e.gain.linearRampToValueAtTime(0, t + 1.2);
      for (const o of [...pad.oscs, pad.mod]) o.stop(t + 1.3);
    }
  }
  function pause(v) {
    if (!ctx) return;
    if (v) ctx.suspend().catch(() => {});
    else if (on) ctx.resume().catch(() => {});
  }
  return { use, ensure, setOn, bell, whoosh, drone, pause, live, get on() { return on; } };
}
