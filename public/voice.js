// La "voz" del duende: no sabe hablar, solo hace ruiditos.
// Todo se genera con Web Audio (sin archivos): tonos cortos con forma de vocal,
// subidas y bajadas según lo que siente, y algunos ruidos (lengüetazos, burbujas, ronquidos).

// Frecuencia que le da a cada tono el color de una vocal.
const VOWEL = { a: 950, e: 1700, i: 2300, o: 650, u: 380, m: 300 };

export class Voice {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.lastAt = 0;
  }

  // Los navegadores solo dejan sonar después de un toque: se llama en el primer toque.
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.3;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
  }

  get ready() {
    return Boolean(this.ctx) && this.ctx.state === "running" && !this.muted;
  }

  // Un tono corto: sube o baja (slide), con color de vocal y un poquito de "garganta".
  blip({ pitch = 440, dur = 0.09, slide = 0, vowel = "a", vol = 1, type = "triangle", at = 0, vibrato = 0 }) {
    if (!this.ready) return;
    const c = this.ctx;
    const t0 = c.currentTime + at;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(pitch, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(50, pitch * (1 + slide)), t0 + dur);
    if (vibrato) {
      const lfo = c.createOscillator();
      const depth = c.createGain();
      lfo.frequency.value = 9;
      depth.gain.value = pitch * vibrato;
      lfo.connect(depth);
      depth.connect(o.frequency);
      lfo.start(t0);
      lfo.stop(t0 + dur + 0.05);
    }
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = VOWEL[vowel] || 900;
    f.Q.value = 2.5;
    const dry = c.createGain();
    dry.gain.value = 0.35;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.9 * vol, t0 + 0.012);
    g.gain.setValueAtTime(0.9 * vol, t0 + Math.max(0.013, dur * 0.6));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(f);
    f.connect(g);
    o.connect(dry);
    dry.connect(g);
    g.connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
  }

  // Ruido corto filtrado (lengüetazos, burbujas, ronquidos, roces).
  hiss({ dur = 0.08, freq = 1200, q = 1, vol = 0.5, at = 0, sweep = 0 }) {
    if (!this.ready) return;
    const c = this.ctx;
    const t0 = c.currentTime + at;
    const n = Math.ceil(c.sampleRate * dur);
    const buf = c.createBuffer(1, n, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(freq, t0);
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * (1 + sweep)), t0 + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
  }

  // Una sílaba de su "idioma" (cuando responde en el chat o reacciona).
  syllable(mood = "neutral") {
    const base = { happy: 560, sad: 300, hurt: 620, surprised: 600, thinking: 420, cry: 360 }[mood] || 450;
    const vowels = mood === "sad" || mood === "cry" ? "uuoma" : mood === "happy" ? "iiaee" : "aiuoem";
    const vowel = vowels[Math.floor(Math.random() * vowels.length)];
    const slide = mood === "sad" || mood === "cry" ? -0.25 : mood === "happy" ? 0.25 : (Math.random() - 0.5) * 0.4;
    this.blip({ pitch: base * (0.85 + Math.random() * 0.35), dur: 0.07 + Math.random() * 0.05, slide, vowel, vol: 0.7 });
  }

  // Sonidos que duran mientras algo funciona (el microondas). Se llama en cada cuadro con on = true/false.
  loop(name, on) {
    if (!this.ctx) return;
    const c = this.ctx;
    this.loops = this.loops || {};
    let l = this.loops[name];
    const want = on && this.ready ? 1 : 0;
    if (!l) {
      if (!want) return;
      // microondas: zumbido grave del transformador + el ventilador (ruido suave)
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(this.master);
      const o1 = c.createOscillator();
      o1.type = "sawtooth";
      o1.frequency.value = 60;
      const lp = c.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 260;
      const g1 = c.createGain();
      g1.gain.value = 0.5;
      o1.connect(lp);
      lp.connect(g1);
      g1.connect(g);
      const o2 = c.createOscillator();
      o2.type = "sine";
      o2.frequency.value = 120;
      const g2 = c.createGain();
      g2.gain.value = 0.25;
      o2.connect(g2);
      g2.connect(g);
      const n = c.sampleRate * 2;
      const buf = c.createBuffer(1, n, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const bp = c.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 900;
      bp.Q.value = 0.8;
      const g3 = c.createGain();
      g3.gain.value = 0.18;
      src.connect(bp);
      bp.connect(g3);
      g3.connect(g);
      o1.start();
      o2.start();
      src.start();
      l = this.loops[name] = { g, level: 0 };
    }
    if (l.level !== want) {
      l.level = want;
      l.g.gain.setTargetAtTime(want * 0.22, c.currentTime, 0.08);
    }
  }

  // Sonidos de las cosas del sótano (no son su voz: pueden sonar varios a la vez).
  fx(kind, vol = 1) {
    if (!this.ready) return;
    const r = (a, b) => a + Math.random() * (b - a);
    switch (kind) {
      case "beep": // ¡pi-pi-pi! el microondas terminó
        for (let i = 0; i < 3; i++) this.blip({ pitch: 1050, dur: 0.16, vowel: "i", type: "square", vol: 0.45 * vol, at: i * 0.32 });
        break;
      case "clunk": // puerta del microondas
        this.hiss({ dur: 0.08, freq: 400, q: 0.8, vol: 0.5 * vol });
        this.blip({ pitch: 140, dur: 0.12, slide: -0.4, vowel: "o", type: "sine", vol: 0.6 * vol });
        this.hiss({ dur: 0.03, freq: 3200, q: 2, vol: 0.3 * vol, at: 0.05 });
        break;
      case "thud": // golpe contra el piso
        this.blip({ pitch: r(90, 110), dur: 0.18, slide: -0.5, vowel: "u", type: "sine", vol: 0.8 * vol });
        this.hiss({ dur: 0.07, freq: 300, q: 0.7, vol: 0.4 * vol });
        break;
      case "clink": // eslabones de la cadena
        for (let i = 0; i < 2; i++) this.blip({ pitch: r(2200, 3600), dur: 0.05, slide: -0.05, vowel: "i", type: "sine", vol: 0.22 * vol, at: i * r(0.03, 0.07) });
        break;
      case "gurgle": // agua por los tubos
        for (let i = 0; i < 5; i++) this.blip({ pitch: r(180, 320), dur: 0.08, slide: r(0.6, 1.4), vowel: "u", type: "sine", vol: 0.25 * vol, at: i * r(0.06, 0.14) });
        break;
      case "knock": // golpe metálico en las tuberías
        this.blip({ pitch: r(170, 210), dur: 0.25, slide: -0.1, vowel: "o", type: "triangle", vol: 0.35 * vol });
        this.blip({ pitch: r(520, 640), dur: 0.12, vowel: "i", type: "sine", vol: 0.15 * vol });
        break;
      case "tick": // el radiador que se dilata (un "toc" de metal, no un pitido)
        this.hiss({ dur: 0.025, freq: r(1200, 1600), q: 1.5, vol: 0.3 * vol });
        this.hiss({ dur: 0.025, freq: r(1200, 1600), q: 1.5, vol: 0.2 * vol, at: r(0.25, 0.5) });
        break;
      case "bzz": // la abejita
        this.blip({ pitch: r(210, 240), dur: r(0.35, 0.6), slide: r(-0.1, 0.15), vowel: "e", type: "sawtooth", vol: 0.12 * vol, vibrato: 0.06 });
        break;
      case "skitter": // patitas de la cucaracha
        for (let i = 0; i < 4; i++) this.hiss({ dur: 0.012, freq: r(1800, 2600), q: 1.2, vol: 0.08 * vol, at: i * 0.045 });
        break;
      case "step": // pasitos
        this.hiss({ dur: 0.03, freq: r(500, 700), q: 1.2, vol: 0.12 * vol });
        break;
      case "scribble": // crayón sobre el papel
        this.hiss({ dur: r(0.12, 0.25), freq: r(2500, 3500), q: 1.5, vol: 0.12 * vol, sweep: r(-0.2, 0.2) });
        break;
      case "clank": // balde de lata
        this.blip({ pitch: r(330, 380), dur: 0.3, vowel: "o", type: "triangle", vol: 0.3 * vol });
        this.blip({ pitch: r(880, 960), dur: 0.2, vowel: "i", type: "sine", vol: 0.12 * vol });
        break;
      case "whoosh": // sale volando
        this.hiss({ dur: 0.3, freq: 600, q: 0.9, vol: 0.35 * vol, sweep: 1.5 });
        break;
      case "creak": // el cable de la bombilla meciéndose
        this.blip({ pitch: r(500, 620), dur: 0.25, slide: r(-0.3, 0.3), vowel: "e", type: "sawtooth", vol: 0.06 * vol, vibrato: 0.15 });
        break;
      case "crackle": // la bombilla parpadeando
        for (let i = 0; i < 5; i++) this.hiss({ dur: 0.015, freq: r(1500, 4000), q: 2, vol: r(0.1, 0.3) * vol, at: r(0, 0.35) });
        break;
      case "chirp": // pajarito (lo que escucha en los lentes VR)
        this.blip({ pitch: r(2600, 3200), dur: 0.08, slide: 0.4, vowel: "i", type: "sine", vol: 0.12 * vol });
        this.blip({ pitch: r(2800, 3400), dur: 0.07, slide: -0.3, vowel: "i", type: "sine", vol: 0.1 * vol, at: 0.1 });
        break;
      case "ting": // brillo del espejo
        this.blip({ pitch: 2700, dur: 0.35, slide: -0.02, vowel: "i", type: "sine", vol: 0.12 * vol });
        break;
      case "squeak": // chillido de la rata
        this.blip({ pitch: r(2400, 2800), dur: 0.08, slide: 0.3, vowel: "i", type: "square", vol: 0.25 * vol });
        this.blip({ pitch: r(2600, 3000), dur: 0.1, slide: -0.2, vowel: "i", type: "square", vol: 0.2 * vol, at: 0.11 });
        break;
      case "munch": // ñam, comiendo
        this.hiss({ dur: 0.05, freq: r(1200, 1800), q: 1.5, vol: 0.18 * vol });
        this.hiss({ dur: 0.05, freq: r(1000, 1500), q: 1.5, vol: 0.14 * vol, at: 0.12 });
        break;
      case "splash": // cara al agua
        this.hiss({ dur: 0.25, freq: 1500, q: 0.8, vol: 0.4 * vol, sweep: -0.5 });
        break;
      default:
    }
  }

  // Ruiditos con intención.
  play(kind) {
    if (!this.ready) return;
    // no amontonar sonidos
    const now = this.ctx.currentTime;
    if (now - this.lastAt < 0.05) return;
    this.lastAt = now;
    const r = (a, b) => a + Math.random() * (b - a);
    switch (kind) {
      case "hurt": // ¡ack!
        this.blip({ pitch: r(760, 880), dur: 0.13, slide: -0.55, vowel: "a", type: "sawtooth", vol: 0.8 });
        this.blip({ pitch: r(420, 480), dur: 0.16, slide: -0.3, vowel: "u", at: 0.14, vol: 0.5 });
        break;
      case "happy": // ¡iih-ii!
        this.blip({ pitch: r(520, 580), dur: 0.08, slide: 0.35, vowel: "i" });
        this.blip({ pitch: r(700, 760), dur: 0.12, slide: 0.3, vowel: "i", at: 0.1 });
        break;
      case "surprise": // ¡oh!
        this.blip({ pitch: r(480, 540), dur: 0.12, slide: 0.6, vowel: "o", vol: 0.85 });
        break;
      case "curious": // ¿mm?
        this.blip({ pitch: r(340, 380), dur: 0.1, slide: 0.05, vowel: "m", vol: 0.6 });
        this.blip({ pitch: r(380, 420), dur: 0.16, slide: 0.5, vowel: "u", at: 0.1, vol: 0.7 });
        break;
      case "wee": // ¡wiii!
        this.blip({ pitch: r(500, 560), dur: 0.45, slide: 1.1, vowel: "i", vol: 0.8, vibrato: 0.03 });
        break;
      case "sad": // uuu…
        this.blip({ pitch: r(360, 400), dur: 0.42, slide: -0.35, vowel: "u", vol: 0.6 });
        break;
      case "sigh": // mmh…
        this.blip({ pitch: r(330, 360), dur: 0.3, slide: -0.25, vowel: "m", vol: 0.5 });
        break;
      case "cry": // sollozos
        for (let i = 0; i < 3; i++) this.blip({ pitch: r(520, 600) - i * 40, dur: 0.18, slide: -0.3, vowel: "i", vol: 0.55, at: i * 0.22, vibrato: 0.04 });
        break;
      case "sob": // un hipido de llanto
        this.blip({ pitch: r(480, 540), dur: 0.12, slide: -0.35, vowel: "i", vol: 0.4, vibrato: 0.05 });
        break;
      case "grunt": // ¡mmf!
        this.blip({ pitch: r(220, 260), dur: 0.14, slide: -0.1, vowel: "m", type: "sawtooth", vol: 0.6 });
        break;
      case "dizzy": // uuuoo~
        this.blip({ pitch: r(420, 460), dur: 0.55, slide: -0.45, vowel: "o", vol: 0.6, vibrato: 0.12 });
        break;
      case "purr": // ronroneo de cariño
        this.blip({ pitch: r(150, 170), dur: 0.35, slide: 0.02, vowel: "m", type: "sawtooth", vol: 0.35, vibrato: 0.08 });
        break;
      case "lap": // lengüetazo de agua
        this.hiss({ dur: 0.06, freq: r(1800, 2400), q: 3, vol: 0.25 });
        break;
      case "blub": // burbujita
        this.blip({ pitch: r(260, 320), dur: 0.07, slide: 1.2, vowel: "u", type: "sine", vol: 0.45 });
        break;
      case "snore": // ronquido suavecito
        this.hiss({ dur: 0.7, freq: 260, q: 2, vol: 0.12, sweep: 0.3 });
        break;
      case "squash": // ¡plaf!
        this.hiss({ dur: 0.12, freq: 500, q: 0.7, vol: 0.6, sweep: -0.6 });
        break;
      case "ding": // ¡ding! del microondas
        this.blip({ pitch: 1760, dur: 0.6, slide: -0.01, vowel: "i", type: "sine", vol: 0.5 });
        this.blip({ pitch: 2640, dur: 0.45, slide: -0.01, vowel: "i", type: "sine", vol: 0.25 });
        break;
      case "hum": // zumbido del microondas funcionando
        this.blip({ pitch: 110, dur: 0.9, slide: 0, vowel: "m", type: "sawtooth", vol: 0.18 });
        break;
      case "cough": // tos con humito
        for (let i = 0; i < 2; i++) {
          this.hiss({ dur: 0.09, freq: r(700, 900), q: 1.5, vol: 0.45, at: i * 0.18 });
          this.blip({ pitch: r(300, 340), dur: 0.08, slide: -0.3, vowel: "a", type: "sawtooth", vol: 0.3, at: i * 0.18 });
        }
        break;
      case "zap": // chispas de la bombilla
        for (let i = 0; i < 3; i++) this.hiss({ dur: 0.04, freq: r(3000, 5000), q: 4, vol: 0.3, at: i * 0.05 });
        break;
      default:
        this.syllable();
    }
  }
}
