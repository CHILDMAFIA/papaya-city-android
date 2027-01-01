/** Fully synthesised sound: twin-turbo V8, wind, tyres, rain, horns and impacts. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engOsc: OscillatorNode[] = [];
  private engFilter!: BiquadFilterNode;
  private engGain!: GainNode;
  private wind!: GainNode;
  private skid!: GainNode;
  private rain!: GainNode;
  private noise!: AudioBuffer;
  muted = false;

  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.6;
    this.master.connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = "lowpass";
    this.engFilter.Q.value = 2.5;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) curve[i] = Math.tanh((i / 128 - 1) * 2.6);
    shaper.curve = curve;
    shaper.connect(this.engFilter);
    this.engFilter.connect(this.engGain);
    this.engGain.connect(this.master);
    const voices: [OscillatorType, number, number][] = [["sawtooth", 1, 0.5], ["square", 0.5, 0.35], ["sawtooth", 2.01, 0.18], ["triangle", 0.25, 0.4]];
    for (const [type, , vol] of voices) {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = vol;
      o.connect(g);
      g.connect(shaper);
      o.start();
      this.engOsc.push(o);
    }

    const loop = (type: BiquadFilterType, freq: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start();
      return g;
    };
    this.wind = loop("lowpass", 700, 0.4);
    this.skid = loop("bandpass", 1150, 7);
    this.rain = loop("highpass", 2600, 0.3);
  }

  update(rpm: number, throttle: number, speed: number, slip: number, rain: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const base = 28 + (rpm / 8200) * 165;
    const mult = [1, 0.5, 2.01, 0.25];
    this.engOsc.forEach((o, i) => o.frequency.setTargetAtTime(base * mult[i], t, 0.03));
    this.engFilter.frequency.setTargetAtTime(260 + (rpm / 8200) * 1500 + throttle * 900, t, 0.05);
    this.engGain.gain.setTargetAtTime(0.09 + throttle * 0.11 + (rpm / 8200) * 0.05, t, 0.06);
    this.wind.gain.setTargetAtTime(Math.min(0.35, (speed / 90) ** 2 * 0.5), t, 0.1);
    this.skid.gain.setTargetAtTime(Math.min(0.22, Math.max(0, slip - 3) * 0.035), t, 0.05);
    this.rain.gain.setTargetAtTime(rain ? 0.07 : 0, t, 0.3);
  }

  private burst(dur: number, freq: number, vol: number, type: BiquadFilterType = "lowpass") {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(ctx.currentTime, Math.random());
    src.stop(ctx.currentTime + dur);
  }

  crash(strength: number) {
    this.burst(0.5, 900 + strength * 60, Math.min(1, 0.2 + strength * 0.05));
    this.burst(0.18, 4000, Math.min(0.4, strength * 0.025), "highpass");
  }

  pop() {
    this.burst(0.09, 1400, 0.5);
  }

  whoosh() {
    this.burst(0.35, 900, 0.35, "bandpass");
  }

  private tone(freqs: number[], dur: number, vol: number, type: OscillatorType = "square", delay = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    for (const hz of freqs) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.02);
      g.gain.setValueAtTime(vol, t + dur - 0.04);
      g.gain.linearRampToValueAtTime(0, t + dur);
      o.connect(g);
      g.connect(this.master);
      o.start(t);
      o.stop(t + dur);
    }
  }

  horn(player: boolean, vol = 1) {
    if (player) this.tone([415, 523], 0.4, 0.09, "sawtooth");
    else this.tone([330 + Math.random() * 60, 405 + Math.random() * 50], 0.35, 0.035 * vol);
  }

  chime() {
    [660, 880, 1320].forEach((f, i) => this.tone([f], 0.16, 0.12, "triangle", i * 0.09));
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.value = m ? 0 : 0.6;
  }

  suspend() {
    void this.ctx?.suspend();
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}
