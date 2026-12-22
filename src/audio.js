/**
 * Procedural Web Audio API sound engine for Blocksmith.
 * Respects browser autoplay restrictions by resuming AudioContext on user gestures.
 */
export class SoundEngine {
  constructor(initialEnabled = true) {
    this.enabled = initialEnabled;
    this.ctx = null;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  _ensureContext() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _tone({ freq, endFreq = null, type = 'sine', duration = 0.12, gain = 0.06, delay = 0 }) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }

      amp.gain.setValueAtTime(0.0001, now);
      amp.gain.linearRampToValueAtTime(gain, now + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(amp);
      amp.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Ignore audio errors on restricted devices
    }
  }

  playClick() {
    this._tone({ freq: 540, endFreq: 420, type: 'triangle', duration: 0.06, gain: 0.035 });
  }

  playPickup() {
    this._tone({ freq: 340, endFreq: 520, type: 'sine', duration: 0.075, gain: 0.04 });
  }

  playPlace(blockCount = 1) {
    const base = 220 + Math.min(blockCount, 6) * 14;
    this._tone({ freq: base, endFreq: base * 0.72, type: 'triangle', duration: 0.11, gain: 0.07 });
    this._tone({ freq: base * 2, type: 'sine', duration: 0.09, gain: 0.03, delay: 0.015 });
  }

  playInvalid() {
    this._tone({ freq: 155, endFreq: 95, type: 'sawtooth', duration: 0.12, gain: 0.035 });
  }

  playClear(combo = 1) {
    const notes = [440, 554.37, 659.25, 880, 1108.73];
    const count = Math.min(notes.length, 2 + combo);
    for (let i = 0; i < count; i++) {
      this._tone({
        freq: notes[i],
        type: 'triangle',
        duration: 0.22,
        gain: 0.06,
        delay: i * 0.045,
      });
    }
    if (combo >= 2) {
      this._tone({
        freq: 1318.5,
        endFreq: 1760,
        type: 'sine',
        duration: 0.28,
        gain: 0.045,
        delay: 0.12,
      });
    }
  }

  playGameOver() {
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((freq, idx) => {
      this._tone({
        freq,
        type: 'triangle',
        duration: 0.26,
        gain: 0.055,
        delay: idx * 0.11,
      });
    });
  }

  dispose() {
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
