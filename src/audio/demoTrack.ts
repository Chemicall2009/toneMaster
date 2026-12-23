/**
 * Synthesizes a realistic, slightly quiet and muddy 24-second stereo demo mix
 * (electronic / deep indie groove) so users can immediately hear the
 * transformation of automatic mastering before uploading their own track.
 */
export async function generateDemoTrack(): Promise<AudioBuffer> {
  const sampleRate = 44100;
  const duration = 24; // 12 bars at 120 BPM
  const offline = new OfflineAudioContext(2, sampleRate * duration, sampleRate);

  const bpm = 120;
  const beat = 60 / bpm; // 0.5s
  const bar = beat * 4;  // 2.0s

  // Slightly muddy & quiet master bus to showcase real before/after improvement
  const bus = offline.createGain();
  bus.gain.value = 0.42;

  const mudBoost = offline.createBiquadFilter();
  mudBoost.type = 'peaking';
  mudBoost.frequency.value = 320;
  mudBoost.Q.value = 0.9;
  mudBoost.gain.value = 3.8;

  const dullHigh = offline.createBiquadFilter();
  dullHigh.type = 'highshelf';
  dullHigh.frequency.value = 5500;
  dullHigh.gain.value = -5.5;

  bus.connect(mudBoost);
  mudBoost.connect(dullHigh);
  dullHigh.connect(offline.destination);

  // Warm kick drum
  for (let b = 0; b < duration / beat; b++) {
    const t = b * beat;
    const osc = offline.createOscillator();
    const g = offline.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.08);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.35);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.95, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    osc.connect(g);
    g.connect(bus);
    osc.start(t);
    osc.stop(t + 0.38);
  }

  // Deep offbeat bassline following chord progression: Am - F - C - G
  const bassNotes = [55, 55, 43.65, 43.65, 65.41, 65.41, 49.0, 49.0];
  for (let i = 0; i < 48; i++) {
    const t = i * beat + beat * 0.5;
    if (t >= duration - 0.1) break;
    const barIdx = Math.floor(t / bar) % 4;
    const freq = bassNotes[barIdx * 2];
    const osc = offline.createOscillator();
    const filter = offline.createBiquadFilter();
    const g = offline.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, t);
    filter.frequency.exponentialRampToValueAtTime(160, t + 0.28);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    osc.connect(filter);
    filter.connect(g);
    g.connect(bus);
    osc.start(t);
    osc.stop(t + 0.35);
  }

  // Warm lush synth pad chords (narrow stereo to show imager nicely)
  const chords = [
    [220.0, 261.63, 329.63, 392.0], // Am7
    [174.61, 220.0, 261.63, 329.63], // Fmaj7
    [261.63, 329.63, 392.0, 493.88], // Cmaj7
    [196.0, 246.94, 293.66, 392.0],  // G
  ];
  for (let br = 0; br < duration / bar; br++) {
    const t = br * bar;
    const notes = chords[br % chords.length];
    notes.forEach((freq, idx) => {
      const osc = offline.createOscillator();
      const filter = offline.createBiquadFilter();
      const g = offline.createGain();
      const pan = offline.createStereoPanner();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.value = (idx - 1.5) * 4;
      filter.type = 'lowpass';
      filter.frequency.value = 1150;
      pan.pan.value = (idx - 1.5) * 0.14;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.28);
      g.gain.setValueAtTime(0.1, t + bar - 0.3);
      g.gain.linearRampToValueAtTime(0.001, t + bar);
      osc.connect(filter);
      filter.connect(g);
      g.connect(pan);
      pan.connect(bus);
      osc.start(t);
      osc.stop(t + bar + 0.05);
    });
  }

  // Soft arpeggio pluck melody
  const arp = [440, 523.25, 659.25, 523.25, 783.99, 659.25, 523.25, 392];
  for (let step = 0; step < Math.floor(duration / (beat * 0.5)); step++) {
    const t = step * beat * 0.5;
    if (step < 8) continue; // intro pad+kick
    const barIdx = Math.floor(t / bar) % 4;
    const transpose = [1, 0.89, 1.19, 0.94][barIdx];
    const freq = arp[step % arp.length] * transpose;
    const osc = offline.createOscillator();
    const g = offline.createGain();
    const pan = offline.createStereoPanner();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    pan.pan.value = Math.sin(step * 0.7) * 0.28;
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.13, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g);
    g.connect(pan);
    pan.connect(bus);
    osc.start(t);
    osc.stop(t + 0.25);
  }

  // Crisp hi-hat & snare noise buffer
  const noiseBuf = offline.createBuffer(1, sampleRate * 0.5, sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  for (let b = 0; b < duration / beat; b++) {
    const t = b * beat;
    // Offbeat hat
    const hat = offline.createBufferSource();
    hat.buffer = noiseBuf;
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6500;
    const hg = offline.createGain();
    hg.gain.setValueAtTime(0.001, t + beat * 0.5);
    hg.gain.linearRampToValueAtTime(0.12, t + beat * 0.5 + 0.004);
    hg.gain.exponentialRampToValueAtTime(0.001, t + beat * 0.5 + 0.09);
    hat.connect(hp);
    hp.connect(hg);
    hg.connect(bus);
    hat.start(t + beat * 0.5);
    hat.stop(t + beat * 0.5 + 0.12);

    // Clap on 2 and 4
    if (b % 2 === 1) {
      const clap = offline.createBufferSource();
      clap.buffer = noiseBuf;
      const bp = offline.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800;
      bp.Q.value = 0.8;
      const cg = offline.createGain();
      cg.gain.setValueAtTime(0.001, t);
      cg.gain.linearRampToValueAtTime(0.24, t + 0.005);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      clap.connect(bp);
      bp.connect(cg);
      cg.connect(bus);
      clap.start(t);
      clap.stop(t + 0.18);
    }
  }

  return await offline.startRendering();
}
