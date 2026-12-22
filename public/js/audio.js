// Efecte sonore sintetizate cu Web Audio, fără fișiere audio.
export class Sfx {
  constructor() {
    this.ctx = null;
    try {
      this.muted = localStorage.getItem('zeppelin-muted') === '1';
    } catch {
      this.muted = false;
    }
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx?.state === 'suspended') this.ctx.resume();
  }

  toggleMute() {
    this.muted = !this.muted;
    try {
      localStorage.setItem('zeppelin-muted', this.muted ? '1' : '0');
    } catch {}
    return this.muted;
  }

  tone({ type = 'square', from, to, duration, gain = 0.05, delay = 0 }) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + duration);
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(amp).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration);
  }

  noise(duration, gain = 0.15) {
    const ctx = this.ctx;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
    const src = ctx.createBufferSource();
    const amp = ctx.createGain();
    amp.gain.value = gain;
    src.buffer = buffer;
    src.connect(amp).connect(ctx.destination);
    src.start();
  }

  play(name) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    switch (name) {
      case 'shoot': return this.tone({ from: 880, to: 440, duration: 0.07, gain: 0.025 });
      case 'enemyShoot': return this.tone({ type: 'sawtooth', from: 300, to: 160, duration: 0.1, gain: 0.02 });
      case 'boom': return this.noise(0.25, 0.12);
      case 'bigBoom': this.noise(0.9, 0.25); return this.tone({ type: 'sine', from: 120, to: 30, duration: 0.9, gain: 0.2 });
      case 'hit': return this.tone({ type: 'sawtooth', from: 220, to: 55, duration: 0.35, gain: 0.08 });
      case 'power': return [523, 659, 784].forEach((f, i) => this.tone({ type: 'triangle', from: f, to: f, duration: 0.09, gain: 0.06, delay: i * 0.07 }));
      case 'malus': return [330, 220, 147].forEach((f, i) => this.tone({ type: 'sawtooth', from: f, to: f * 0.9, duration: 0.12, gain: 0.06, delay: i * 0.08 }));
      case 'shield': return this.tone({ type: 'sine', from: 900, to: 300, duration: 0.25, gain: 0.08 });
      case 'warning': return [0, 0.3].forEach((delay) => this.tone({ type: 'square', from: 440, to: 220, duration: 0.25, gain: 0.05, delay }));
      case 'win': return [523, 659, 784, 1047].forEach((f, i) => this.tone({ type: 'triangle', from: f, to: f, duration: 0.15, gain: 0.07, delay: i * 0.11 }));
      case 'lose': return [392, 330, 262].forEach((f, i) => this.tone({ type: 'triangle', from: f, to: f * 0.97, duration: 0.25, gain: 0.07, delay: i * 0.2 }));
    }
  }
}
