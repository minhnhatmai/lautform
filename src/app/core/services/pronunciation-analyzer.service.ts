import { Injectable, inject, signal } from '@angular/core';
import {
  GermanPhoneme,
  PronunciationCheckMode,
  PronunciationFeedbackResult,
  PronunciationMetricResult
} from '../models/phoneme.model';
import { ExplanationLanguage, PhonemeDataService } from './phoneme-data.service';

interface DspMetrics {
  durationSec: number;
  rms: number;
  isTooQuiet: boolean;
  voicedRatio: number;
  detectedF0: number;
  detectedF1: number;
  detectedF2: number;
  spectralCentroid: number;
  highBandRatio: number;
  lowBandRatio: number;
  burstSharpness: number;
  waveformBars: number[];
}

interface WhisperApiResponse {
  aiAvailable: boolean;
  reason?: string;
  transcript?: string;
  wordMatchScore?: number;
  exactMatch?: boolean;
  umlautMismatch?: boolean;
}

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_RECORD_SECONDS = 10;

@Injectable({
  providedIn: 'root'
})
export class PronunciationAnalyzerService {
  private readonly phonemeData = inject(PhonemeDataService);

  readonly isRecording = signal<boolean>(false);
  readonly isAnalyzing = signal<boolean>(false);
  readonly recordingSeconds = signal<number>(0);
  readonly micLevel = signal<number>(0);
  readonly micError = signal<string | null>(null);
  readonly lastFeedback = signal<PronunciationFeedbackResult | null>(null);
  readonly mineAudioUrl = signal<string | null>(null);

  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private recordedChunks: Blob[] = [];
  private pcmChunks: Float32Array[] = [];
  private pcmSampleRate = 44100;
  private pcmProcessor: ScriptProcessorNode | null = null;
  private pcmZeroGain: GainNode | null = null;
  private meterSource: MediaStreamAudioSourceNode | null = null;
  private recordTimerId: ReturnType<typeof setInterval> | null = null;
  private levelRafId: number | null = null;
  private meterCtx: AudioContext | null = null;
  private playbackAudio: HTMLAudioElement | null = null;
  private activeUserSource: AudioBufferSourceNode | null = null;
  private analysisCtx: AudioContext | null = null;
  private lastDecodedUserBuffer: AudioBuffer | null = null;
  private activeSessionTarget: {
    phoneme: GermanPhoneme;
    targetWord: string;
    mode: PronunciationCheckMode;
  } | null = null;

  async startRecording(
    phoneme: GermanPhoneme,
    targetWord: string,
    mode: PronunciationCheckMode
  ): Promise<void> {
    if (this.isRecording() || this.isAnalyzing()) {
      return;
    }
    this.micError.set(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      this.micError.set(this.phonemeData.ui().practice.micErrorText);
      return;
    }

    // Nhả khóa 'playback' và mở khóa AudioContext ngay trong thao tác chạm của người dùng trên iOS
    this.setAudioSessionType('auto');
    this.ensureAnalysisContext();

    try {
      const stream = await this.requestMicrophoneStream();
      this.setAudioSessionType('play-and-record');

      this.mediaStream = stream;
      this.recordedChunks = [];
      this.pcmChunks = [];
      this.mediaRecorder = null;
      this.activeSessionTarget = { phoneme, targetWord, mode };

      this.isRecording.set(true);
      this.recordingSeconds.set(0);
      this.startMicLevelMeter(stream);

      if (typeof MediaRecorder !== 'undefined') {
        const mimeType = this.pickSupportedMimeType();
        let recorder: MediaRecorder | null = null;
        try {
          recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        } catch {
          try {
            recorder = new MediaRecorder(stream);
          } catch {
            recorder = null;
          }
        }

        if (recorder) {
          this.mediaRecorder = recorder;
          recorder.ondataavailable = (ev: BlobEvent) => {
            if (ev.data && ev.data.size > 0) {
              this.recordedChunks.push(ev.data);
            }
          };

          recorder.onstop = () => {
            const wavFallback = this.buildWavFallbackBlob();
            const type = recorder.mimeType || mimeType || 'audio/mp4';
            const blob = new Blob(this.recordedChunks, { type });
            this.cleanupMediaStream();
            const activeBlob = blob.size >= 256 ? blob : wavFallback;
            if (activeBlob && activeBlob.size > 0) {
              void this.analyzeAudioBlob(activeBlob, phoneme, targetWord, mode, wavFallback);
            }
          };

          try {
            // Không truyền timeslice vì MediaRecorder.start(120) dễ làm hỏng header audio/mp4 trên Safari iOS
            recorder.start();
          } catch {
            this.mediaRecorder = null;
          }
        }
      }

      this.recordTimerId = setInterval(() => {
        const next = +(this.recordingSeconds() + 0.1).toFixed(1);
        this.recordingSeconds.set(next);
        if (next >= MAX_RECORD_SECONDS) {
          this.stopRecording();
        }
      }, 100);
    } catch {
      this.cleanupMediaStream();
      this.isRecording.set(false);
      this.micError.set(this.phonemeData.ui().practice.micErrorText);
    }
  }

  stopRecording(): void {
    if (this.recordTimerId) {
      clearInterval(this.recordTimerId);
      this.recordTimerId = null;
    }
    if (this.levelRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    this.micLevel.set(0);
    this.isRecording.set(false);

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
        return;
      } catch {
        // Fallback xuống bản ghi PCM WAV nếu MediaRecorder.stop() gặp lỗi
      }
    }

    const wavBlob = this.buildWavFallbackBlob();
    const target = this.activeSessionTarget;
    this.cleanupMediaStream();
    if (wavBlob && target) {
      void this.analyzeAudioBlob(wavBlob, target.phoneme, target.targetWord, target.mode);
    }
  }

  async analyzeUploadedFile(
    file: File,
    phoneme: GermanPhoneme,
    targetWord: string,
    mode: PronunciationCheckMode
  ): Promise<void> {
    if (!file || this.isAnalyzing()) {
      return;
    }
    this.micError.set(null);
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      this.micError.set('Audio file must be smaller than 4 MB.');
      return;
    }
    await this.analyzeAudioBlob(file, phoneme, targetWord, mode);
  }

  playUserAudio(): void {
    const url = this.mineAudioUrl();
    if ((!url && !this.lastDecodedUserBuffer) || typeof window === 'undefined') {
      return;
    }
    this.setAudioSessionType('playback');
    if (this.activeUserSource) {
      try {
        this.activeUserSource.stop();
        this.activeUserSource.disconnect();
      } catch {
        // Ignore already stopped source
      }
      this.activeUserSource = null;
    }
    if (this.playbackAudio) {
      this.playbackAudio.pause();
    }

    if (this.lastDecodedUserBuffer) {
      const ctx = this.ensureAnalysisContext();
      if (ctx) {
        const startBuffer = () => {
          if (!this.lastDecodedUserBuffer) return;
          const src = ctx.createBufferSource();
          src.buffer = this.lastDecodedUserBuffer;
          src.connect(ctx.destination);
          src.onended = () => {
            if (this.activeUserSource === src) {
              this.activeUserSource = null;
            }
          };
          this.activeUserSource = src;
          src.start(0);
        };
        if (ctx.state !== 'running') {
          void ctx.resume().then(startBuffer).catch(() => {});
        } else {
          startBuffer();
        }
        return;
      }
    }

    if (!url) {
      return;
    }
    try {
      const audio = new Audio(url);
      audio.setAttribute('playsinline', '');
      this.playbackAudio = audio;
      void audio.play().catch(() => {});
    } catch {
      // Ignore playback block
    }
  }

  clearResult(): void {
    this.lastFeedback.set(null);
    this.micError.set(null);
    this.revokeUserAudioUrl();
  }

  private revokeUserAudioUrl(): void {
    const prev = this.mineAudioUrl();
    if (prev && typeof URL !== 'undefined') {
      URL.revokeObjectURL(prev);
    }
    this.mineAudioUrl.set(null);
    this.lastDecodedUserBuffer = null;
  }

  private setAudioSessionType(type: 'auto' | 'playback' | 'play-and-record'): void {
    if (typeof navigator === 'undefined') {
      return;
    }
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) {
        nav.audioSession.type = type;
      }
    } catch {
      // Ignore if navigator.audioSession is unavailable
    }
  }

  private ensureAnalysisContext(): AudioContext | null {
    if (typeof window === 'undefined') {
      return null;
    }
    try {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) {
        return null;
      }
      if (!this.analysisCtx || this.analysisCtx.state === 'closed') {
        this.analysisCtx = new AudioContextClass();
      }
      if (this.analysisCtx.state !== 'running') {
        void this.analysisCtx.resume().catch(() => {});
      }
      return this.analysisCtx;
    } catch {
      return null;
    }
  }

  private async requestMicrophoneStream(): Promise<MediaStream> {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (err) {
      if (
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' ||
          err.name === 'PermissionDeniedError' ||
          err.name === 'SecurityError')
      ) {
        throw err;
      }
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    }
  }

  private pickSupportedMimeType(): string {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
      return '';
    }
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4;codecs=mp4a.40.2',
      'audio/mp4'
    ];
    return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? '';
  }

  private startMicLevelMeter(stream: MediaStream): void {
    try {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioContextClass();
      this.meterCtx = ctx;
      this.pcmSampleRate = ctx.sampleRate || 44100;
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);
      this.meterSource = source;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);

      // Thu song song PCM thô dự phòng cho các máy Safari/WKWebView thiếu hoặc hỏng MediaRecorder MP4
      if (typeof ctx.createScriptProcessor === 'function') {
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        const zeroGain = ctx.createGain();
        zeroGain.gain.value = 0;
        const maxSamples = this.pcmSampleRate * MAX_RECORD_SECONDS;
        let capturedSamples = 0;

        processor.onaudioprocess = (ev: AudioProcessingEvent) => {
          if (!this.isRecording() || capturedSamples >= maxSamples) {
            return;
          }
          const input = ev.inputBuffer.getChannelData(0);
          if (input && input.length > 0) {
            this.pcmChunks.push(new Float32Array(input));
            capturedSamples += input.length;
          }
        };

        source.connect(processor);
        processor.connect(zeroGain);
        zeroGain.connect(ctx.destination);
        this.pcmProcessor = processor;
        this.pcmZeroGain = zeroGain;
      }

      const buf = new Float32Array(analyser.fftSize);

      const sample = () => {
        if (!this.isRecording()) {
          this.micLevel.set(0);
          return;
        }
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          sum += buf[i] * buf[i];
        }
        const rms = Math.sqrt(sum / buf.length);
        this.micLevel.set(Math.min(1, rms * 5.5));
        this.levelRafId = requestAnimationFrame(sample);
      };
      this.levelRafId = requestAnimationFrame(sample);
    } catch {
      // Skip live meter if AudioContext creation fails
    }
  }

  private buildWavFallbackBlob(): Blob | null {
    if (this.pcmChunks.length === 0) {
      return null;
    }
    return this.encodePcmToWavBlob(this.pcmChunks, this.pcmSampleRate);
  }

  private encodePcmToWavBlob(chunks: Float32Array[], sampleRate: number): Blob {
    let totalSamples = 0;
    for (const c of chunks) {
      totalSamples += c.length;
    }
    const buffer = new ArrayBuffer(44 + totalSamples * 2);
    const view = new DataView(buffer);

    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + totalSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, totalSamples * 2, true);

    let offset = 44;
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.length; i++) {
        const s = Math.max(-1, Math.min(1, chunk[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }

    return new Blob([buffer], { type: 'audio/wav' });
  }

  private cleanupMediaStream(): void {
    if (this.pcmProcessor) {
      try {
        this.pcmProcessor.disconnect();
      } catch {
        // Ignore
      }
      this.pcmProcessor.onaudioprocess = null;
      this.pcmProcessor = null;
    }
    if (this.pcmZeroGain) {
      try {
        this.pcmZeroGain.disconnect();
      } catch {
        // Ignore
      }
      this.pcmZeroGain = null;
    }
    if (this.meterSource) {
      try {
        this.meterSource.disconnect();
      } catch {
        // Ignore
      }
      this.meterSource = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.meterCtx) {
      void this.meterCtx.close().catch(() => {});
      this.meterCtx = null;
    }
    this.pcmChunks = [];
    this.activeSessionTarget = null;
    this.setAudioSessionType('playback');
  }

  private async analyzeAudioBlob(
    blob: Blob,
    phoneme: GermanPhoneme,
    targetWord: string,
    mode: PronunciationCheckMode,
    fallbackWavBlob?: Blob | null
  ): Promise<void> {
    this.isAnalyzing.set(true);
    this.revokeUserAudioUrl();
    let activeBlob = blob;
    if (typeof URL !== 'undefined') {
      this.mineAudioUrl.set(URL.createObjectURL(activeBlob));
    }

    try {
      let dsp: DspMetrics;
      try {
        const arrayBuf = await activeBlob.arrayBuffer();
        dsp = await this.decodeAndMeasureDsp(arrayBuf);
      } catch (decodeErr) {
        if (fallbackWavBlob && fallbackWavBlob.size > 44 && fallbackWavBlob !== activeBlob) {
          activeBlob = fallbackWavBlob;
          this.revokeUserAudioUrl();
          if (typeof URL !== 'undefined') {
            this.mineAudioUrl.set(URL.createObjectURL(activeBlob));
          }
          const wavBuf = await activeBlob.arrayBuffer();
          dsp = await this.decodeAndMeasureDsp(wavBuf);
        } else {
          throw decodeErr;
        }
      }

      const whisper = dsp.isTooQuiet
        ? ({ aiAvailable: false, reason: 'too_quiet' } as WhisperApiResponse)
        : await this.callWhisperVerifyApi(activeBlob, targetWord, phoneme.symbol, mode);

      const feedback = this.buildFeedback(
        phoneme,
        targetWord,
        mode,
        dsp,
        whisper,
        this.phonemeData.explanationLanguage()
      );
      this.lastFeedback.set(feedback);
      this.phonemeData.markPhonemeLearned(phoneme.id);
    } catch {
      this.micError.set(this.phonemeData.ui().practice.micErrorText);
    } finally {
      this.isAnalyzing.set(false);
    }
  }

  private async decodeAndMeasureDsp(arrayBuffer: ArrayBuffer): Promise<DspMetrics> {
    const ctx = this.ensureAnalysisContext();
    if (!ctx) {
      throw new Error('AudioContext unavailable');
    }

    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    this.lastDecodedUserBuffer = decoded;
    const sampleRate = decoded.sampleRate;
    const length = Math.min(decoded.length, sampleRate * 8);
    const mono = new Float32Array(length);
    const numChannels = decoded.numberOfChannels;
    for (let ch = 0; ch < numChannels; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += data[i] / numChannels;
      }
    }

    let peak = 0;
    for (let i = 0; i < length; i++) {
      const abs = Math.abs(mono[i]);
      if (abs > peak) peak = abs;
    }

    const winSize = Math.max(256, Math.floor(sampleRate * 0.025));
    const hop = Math.max(128, Math.floor(winSize / 2));
    const threshold = Math.max(0.01, peak * 0.1);

    let firstActive = -1;
    let lastActive = -1;
    let bestFrameStart = 0;
    let bestFrameRms = 0;

    const pitchValues: number[] = [];
    let activeFrames = 0;
    let voicedFrames = 0;

    for (let start = 0; start + winSize <= length; start += hop) {
      let sumSq = 0;
      for (let j = 0; j < winSize; j++) {
        const s = mono[start + j];
        sumSq += s * s;
      }
      const frameRms = Math.sqrt(sumSq / winSize);
      if (frameRms > bestFrameRms) {
        bestFrameRms = frameRms;
        bestFrameStart = start;
      }
      if (frameRms >= threshold) {
        if (firstActive === -1) firstActive = start;
        lastActive = start + winSize;
        activeFrames++;
        const f0 = this.estimateFrameF0(mono, start, winSize, sampleRate);
        if (f0 > 0) {
          voicedFrames++;
          pitchValues.push(f0);
        }
      }
    }

    const segStart = firstActive >= 0 ? firstActive : 0;
    const segEnd = lastActive > segStart ? lastActive : length;
    const segLen = Math.max(1, segEnd - segStart);
    const durationSec = +(segLen / sampleRate).toFixed(2);

    let activeSumSq = 0;
    for (let i = segStart; i < segEnd; i++) {
      activeSumSq += mono[i] * mono[i];
    }
    const rms = Math.sqrt(activeSumSq / segLen);
    const isTooQuiet = peak < 0.015 || durationSec < 0.08 || activeFrames < 2;

    const waveformBars = this.computeWaveformBars(mono, segStart, segEnd, 32);
    const voicedRatio = activeFrames > 0 ? voicedFrames / activeFrames : 0;

    pitchValues.sort((a, b) => a - b);
    const detectedF0 =
      pitchValues.length > 0 ? Math.round(pitchValues[Math.floor(pitchValues.length / 2)]) : 0;

    const fftSize = 2048;
    const center = Math.min(
      Math.max(0, bestFrameStart + Math.floor(winSize / 2) - fftSize / 2),
      Math.max(0, length - fftSize)
    );
    const spectral = this.computeSpectralFeatures(mono, center, fftSize, sampleRate);

    // Measure plosive onset burst ratio in first 250ms of active speech
    const onsetSamples = Math.min(segLen, Math.floor(sampleRate * 0.25));
    let onsetPeak = 0;
    let onsetMean = 0;
    for (let i = segStart; i < segStart + onsetSamples; i++) {
      const v = Math.abs(mono[i]);
      if (v > onsetPeak) onsetPeak = v;
      onsetMean += v;
    }
    onsetMean = onsetSamples > 0 ? onsetMean / onsetSamples : 1;
    const burstSharpness = onsetMean > 0 ? +(onsetPeak / onsetMean).toFixed(2) : 1;

    return {
      durationSec,
      rms,
      isTooQuiet,
      voicedRatio,
      detectedF0,
      detectedF1: spectral.f1,
      detectedF2: spectral.f2,
      spectralCentroid: spectral.centroid,
      highBandRatio: spectral.highBandRatio,
      lowBandRatio: spectral.lowBandRatio,
      burstSharpness,
      waveformBars
    };
  }

  private computeWaveformBars(
    mono: Float32Array,
    start: number,
    end: number,
    barCount: number
  ): number[] {
    const span = Math.max(1, end - start);
    const step = Math.max(1, Math.floor(span / barCount));
    const bars: number[] = [];
    let maxBar = 0.001;
    for (let b = 0; b < barCount; b++) {
      const s = start + b * step;
      const e = Math.min(end, s + step);
      let peak = 0;
      for (let i = s; i < e; i++) {
        const a = Math.abs(mono[i]);
        if (a > peak) peak = a;
      }
      if (peak > maxBar) maxBar = peak;
      bars.push(peak);
    }
    return bars.map((v) => +(Math.max(0.08, Math.min(1, v / maxBar)).toFixed(2)));
  }

  private estimateFrameF0(
    samples: Float32Array,
    offset: number,
    winSize: number,
    sampleRate: number
  ): number {
    const minLag = Math.max(20, Math.floor(sampleRate / 380));
    const maxLag = Math.min(Math.floor(winSize / 2) - 1, Math.floor(sampleRate / 70));
    if (maxLag <= minLag) return 0;

    let energy0 = 0;
    for (let i = 0; i < winSize - maxLag; i++) {
      const s = samples[offset + i];
      energy0 += s * s;
    }
    if (energy0 < 1e-6) return 0;

    let bestLag = 0;
    let bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0;
      let engLag = 0;
      const count = winSize - lag;
      for (let i = 0; i < count; i++) {
        const a = samples[offset + i];
        const b = samples[offset + i + lag];
        num += a * b;
        engLag += b * b;
      }
      const denom = Math.sqrt(energy0 * engLag) || 1;
      const norm = num / denom;
      if (norm > bestCorr) {
        bestCorr = norm;
        bestLag = lag;
      }
    }

    if (bestCorr < 0.42 || bestLag <= 0) {
      return 0;
    }
    return sampleRate / bestLag;
  }

  private computeSpectralFeatures(
    samples: Float32Array,
    offset: number,
    fftSize: number,
    sampleRate: number
  ): {
    f1: number;
    f2: number;
    centroid: number;
    highBandRatio: number;
    lowBandRatio: number;
  } {
    const real = new Float32Array(fftSize);
    const imag = new Float32Array(fftSize);
    const available = Math.max(0, Math.min(fftSize, samples.length - offset));
    for (let i = 0; i < available; i++) {
      const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
      real[i] = samples[offset + i] * hann;
    }

    this.radix2Fft(real, imag);

    const half = fftSize / 2;
    const binHz = sampleRate / fftSize;
    const mag = new Float32Array(half);
    let totalEnergy = 0;
    let weightedHz = 0;
    let highEnergy = 0;
    let lowEnergy = 0;

    for (let k = 1; k < half; k++) {
      const hz = k * binHz;
      if (hz > 8000) break;
      const m = Math.sqrt(real[k] * real[k] + imag[k] * imag[k]);
      mag[k] = m;
      const power = m * m;
      totalEnergy += power;
      weightedHz += hz * power;
      if (hz >= 2500) highEnergy += power;
      if (hz <= 500) lowEnergy += power;
    }

    const centroid = totalEnergy > 0 ? Math.round(weightedHz / totalEnergy) : 0;
    const highBandRatio = totalEnergy > 0 ? highEnergy / totalEnergy : 0;
    const lowBandRatio = totalEnergy > 0 ? lowEnergy / totalEnergy : 0;

    // Smooth magnitude spectrum for formant envelope estimation (~180 Hz window)
    const smoothRadius = Math.max(2, Math.round(90 / binHz));
    const env = new Float32Array(half);
    for (let k = 1; k < half; k++) {
      const s = Math.max(1, k - smoothRadius);
      const e = Math.min(half - 1, k + smoothRadius);
      let acc = 0;
      for (let j = s; j <= e; j++) {
        acc += mag[j];
      }
      env[k] = acc / (e - s + 1);
    }

    // F1 peak in 220..950 Hz
    const f1Min = Math.max(2, Math.floor(220 / binHz));
    const f1Max = Math.min(half - 2, Math.ceil(950 / binHz));
    let f1Bin = f1Min;
    let f1Val = -1;
    for (let k = f1Min; k <= f1Max; k++) {
      if (env[k] >= env[k - 1] && env[k] >= env[k + 1] && env[k] > f1Val) {
        f1Val = env[k];
        f1Bin = k;
      }
    }
    const f1 = Math.round(f1Bin * binHz);

    // F2 peak in max(f1 + 260, 700)..2650 Hz
    const f2Min = Math.max(f1Bin + Math.ceil(260 / binHz), Math.floor(700 / binHz));
    const f2Max = Math.min(half - 2, Math.ceil(2650 / binHz));
    let f2Bin = f2Min;
    let f2Val = -1;
    for (let k = f2Min; k <= f2Max; k++) {
      if (env[k] >= env[k - 1] && env[k] >= env[k + 1] && env[k] > f2Val) {
        f2Val = env[k];
        f2Bin = k;
      }
    }
    const f2 = Math.round(f2Bin * binHz);

    return { f1, f2, centroid, highBandRatio, lowBandRatio };
  }

  private radix2Fft(real: Float32Array, imag: Float32Array): void {
    const n = real.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) {
        j ^= bit;
      }
      j ^= bit;
      if (i < j) {
        [real[i], real[j]] = [real[j], real[i]];
        [imag[i], imag[j]] = [imag[j], imag[i]];
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wlenCos = Math.cos(ang);
      const wlenSin = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let wCos = 1;
        let wSin = 0;
        for (let j = 0; j < len / 2; j++) {
          const uRe = real[i + j];
          const uIm = imag[i + j];
          const vRe = real[i + j + len / 2] * wCos - imag[i + j + len / 2] * wSin;
          const vIm = real[i + j + len / 2] * wSin + imag[i + j + len / 2] * wCos;
          real[i + j] = uRe + vRe;
          imag[i + j] = uIm + vIm;
          real[i + j + len / 2] = uRe - vRe;
          imag[i + j + len / 2] = uIm - vIm;
          const nextCos = wCos * wlenCos - wSin * wlenSin;
          wSin = wCos * wlenSin + wSin * wlenCos;
          wCos = nextCos;
        }
      }
    }
  }

  private async callWhisperVerifyApi(
    blob: Blob,
    targetWord: string,
    phonemeSymbol: string,
    mode: PronunciationCheckMode
  ): Promise<WhisperApiResponse> {
    if (typeof fetch === 'undefined' || blob.size > 2_500_000) {
      return { aiAvailable: false, reason: 'client_only' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const mime = (blob.type || '').toLowerCase();
      const filename = mime.includes('wav')
        ? 'recording.wav'
        : mime.includes('mp4') || mime.includes('m4a')
          ? 'recording.mp4'
          : mime.includes('ogg')
            ? 'recording.ogg'
            : 'recording.webm';
      const form = new FormData();
      form.append('audio', blob, filename);
      form.append('targetWord', targetWord);
      form.append('phonemeSymbol', phonemeSymbol);
      form.append('mode', mode);

      const res = await fetch('/api/verify-pronunciation', {
        method: 'POST',
        body: form,
        signal: controller.signal
      });
      if (!res.ok) {
        return { aiAvailable: false, reason: `http_${res.status}` };
      }
      return (await res.json()) as WhisperApiResponse;
    } catch {
      return { aiAvailable: false, reason: 'network_unavailable' };
    } finally {
      clearTimeout(timer);
    }
  }

  private buildFeedback(
    phoneme: GermanPhoneme,
    targetWord: string,
    mode: PronunciationCheckMode,
    dsp: DspMetrics,
    whisper: WhisperApiResponse,
    lang: ExplanationLanguage
  ): PronunciationFeedbackResult {
    const ui = this.phonemeData.ui().practice;

    if (dsp.isTooQuiet) {
      return {
        mode,
        targetWord,
        phonemeSymbol: phoneme.symbol,
        overallScore: 25,
        metrics: [
          {
            key: 'voicing',
            label: ui.metricVoicing,
            score: 25,
            detail: `${dsp.durationSec}s`
          },
          {
            key: 'spectrum',
            label: ui.metricSpectrum,
            score: 25,
            detail: 'Low signal'
          }
        ],
        tips: [ui.quietAudioTip],
        waveformBars: dsp.waveformBars,
        engine: 'dsp',
        durationSec: dsp.durationSec
      };
    }

    const tips: string[] = [];

    // 1. Voicing / F0 score
    let voicingScore = 82;
    if (phoneme.isVoiced) {
      if (dsp.voicedRatio >= 0.45) {
        voicingScore = Math.min(98, Math.round(78 + dsp.voicedRatio * 22));
      } else {
        voicingScore = Math.max(42, Math.round(40 + dsp.voicedRatio * 80));
        tips.push(this.getLocalizedTip('addVoicing', phoneme, lang));
      }
    } else if (mode === 'phoneme') {
      if (dsp.voicedRatio <= 0.28) {
        voicingScore = Math.min(96, Math.round(96 - dsp.voicedRatio * 45));
      } else {
        voicingScore = Math.max(45, Math.round(92 - dsp.voicedRatio * 75));
        tips.push(this.getLocalizedTip('removeVoicing', phoneme, lang));
      }
    } else {
      voicingScore = dsp.highBandRatio > 0.08 || dsp.burstSharpness > 2.6 ? 88 : 74;
    }

    // 2. Spectral / Articulation score
    let spectrumScore = 80;
    const [expF1, expF2] = phoneme.acousticProfile.formants;

    if (phoneme.category === 'vowel' || phoneme.category === 'diphthong') {
      const f1Err = Math.abs(dsp.detectedF1 - expF1) / Math.max(250, expF1);
      const f2Err = Math.abs(dsp.detectedF2 - expF2) / Math.max(550, expF2);
      const raw = 100 - (f1Err * 34 + f2Err * 36);
      spectrumScore = Math.max(48, Math.min(96, Math.round(raw)));

      if (
        (phoneme.subGroup === 'vowel_front_rounded' || phoneme.id.includes('oe') || phoneme.id.includes('ue')) &&
        dsp.detectedF2 > expF2 + 320
      ) {
        tips.push(this.getLocalizedTip('roundLipsMore', phoneme, lang));
      } else if (f1Err > 0.35) {
        tips.push(
          dsp.detectedF1 < expF1
            ? this.getLocalizedTip('openJawMore', phoneme, lang)
            : this.getLocalizedTip('closeJawMore', phoneme, lang)
        );
      }
    } else if (phoneme.manner === 'fricative' || phoneme.manner === 'affricate') {
      const expCentroid = phoneme.acousticProfile.noiseFilterFreq;
      const ratio = expCentroid >= 3000 ? dsp.highBandRatio : 1 - dsp.highBandRatio * 0.4;
      spectrumScore = Math.max(54, Math.min(96, Math.round(62 + ratio * 34)));
      if (expCentroid >= 3000 && dsp.highBandRatio < 0.14) {
        tips.push(this.getLocalizedTip('sharpenFricative', phoneme, lang));
      }
    } else if (phoneme.manner === 'nasal') {
      spectrumScore = Math.max(56, Math.min(95, Math.round(64 + dsp.lowBandRatio * 34)));
      if (dsp.lowBandRatio < 0.25) {
        tips.push(this.getLocalizedTip('lowerVelumNasal', phoneme, lang));
      }
    } else if (phoneme.manner === 'plosive') {
      spectrumScore = Math.max(
        56,
        Math.min(96, Math.round(60 + Math.min(dsp.burstSharpness, 6) * 6))
      );
      if (phoneme.hasAspiration && dsp.burstSharpness < 2.8) {
        tips.push(this.getLocalizedTip('addAspiration', phoneme, lang));
      }
    }

    const metrics: PronunciationMetricResult[] = [
      {
        key: 'voicing',
        label: ui.metricVoicing,
        score: voicingScore,
        detail: dsp.detectedF0 > 0 ? `${dsp.detectedF0} Hz` : `${Math.round(dsp.voicedRatio * 100)}%`
      },
      {
        key: 'spectrum',
        label: ui.metricSpectrum,
        score: spectrumScore,
        detail:
          phoneme.category === 'vowel' || phoneme.category === 'diphthong'
            ? `F1 ${dsp.detectedF1} / F2 ${dsp.detectedF2} Hz`
            : `${dsp.spectralCentroid} Hz`
      }
    ];

    let overallScore = Math.round(voicingScore * 0.45 + spectrumScore * 0.55);
    let engine: 'hybrid' | 'dsp' = 'dsp';

    if (whisper.aiAvailable) {
      engine = 'hybrid';
      if (mode === 'word' && typeof whisper.wordMatchScore === 'number') {
        const matchScore = whisper.wordMatchScore;
        metrics.push({
          key: 'wordMatch',
          label: ui.metricWordMatch,
          score: matchScore,
          detail: whisper.transcript ? `"${whisper.transcript}"` : '—'
        });
        overallScore = Math.round(voicingScore * 0.25 + spectrumScore * 0.3 + matchScore * 0.45);
        if (whisper.umlautMismatch) {
          tips.unshift(this.getLocalizedTip('umlautMismatch', phoneme, lang, whisper.transcript));
        } else if (matchScore < 75) {
          tips.push(this.getLocalizedTip('wordRetry', phoneme, lang, whisper.transcript, targetWord));
        }
      }
    }

    if (tips.length === 0) {
      tips.push(this.getLocalizedTip('goodJob', phoneme, lang));
    }

    return {
      mode,
      targetWord,
      phonemeSymbol: phoneme.symbol,
      overallScore,
      metrics,
      tips: tips.slice(0, 3),
      waveformBars: dsp.waveformBars,
      engine,
      transcript: whisper.transcript,
      umlautMismatch: whisper.umlautMismatch,
      durationSec: dsp.durationSec,
      detectedF0: dsp.detectedF0,
      detectedF1: dsp.detectedF1,
      detectedF2: dsp.detectedF2
    };
  }

  private getLocalizedTip(
    code:
      | 'addVoicing'
      | 'removeVoicing'
      | 'roundLipsMore'
      | 'openJawMore'
      | 'closeJawMore'
      | 'sharpenFricative'
      | 'lowerVelumNasal'
      | 'addAspiration'
      | 'umlautMismatch'
      | 'wordRetry'
      | 'goodJob',
    phoneme: GermanPhoneme,
    lang: ExplanationLanguage,
    transcript?: string,
    targetWord?: string
  ): string {
    const firstMistakeTip = phoneme.vietnameseMistakes[0]?.correctionTip ?? phoneme.comparisonNote;

    if (lang === 'vi') {
      switch (code) {
        case 'addVoicing':
          return `Âm ${phoneme.symbol} là hữu thanh: đặt tay lên cổ họng để cảm nhận dây thanh rung đều.`;
        case 'removeVoicing':
          return `Âm ${phoneme.symbol} là vô thanh: mở khe thanh môn, chỉ đẩy luồng hơi ra và không làm rung cổ họng.`;
        case 'roundLipsMore':
          return `Hãy chu tròn và nhô hai môi về phía trước nhiều hơn trong khi giữ lưỡi ở phía trước (${firstMistakeTip}).`;
        case 'openJawMore':
          return `Hạ hàm dưới và mở khoang miệng rộng hơn một chút cho âm ${phoneme.symbol}.`;
        case 'closeJawMore':
          return `Thu hẹp độ mở hàm và nâng lưỡi lên sát vòm miệng hơn cho âm ${phoneme.symbol}.`;
        case 'sharpenFricative':
          return `Tạo khe xát hẹp hơn để luồng hơi ma sát tần số cao thoát ra sắc nét cho âm ${phoneme.symbol}.`;
        case 'lowerVelumNasal':
          return `Hạ ngạc mềm để luồng hơi cộng hưởng đi qua khoang mũi tự nhiên (${phoneme.symbol}).`;
        case 'addAspiration':
          return `Âm ${phoneme.symbol} có bật hơi mạnh: tích áp suất sau điểm tắc rồi bật luồng hơi dứt khoát (bật thử tab "Thử bằng giấy").`;
        case 'umlautMismatch':
          return `AI nghe gần thành "${transcript ?? ''}" thay vì nguyên âm tròn môi/Umlaut của ${phoneme.symbol}. Hãy giữ môi chu tròn khi phát âm.`;
        case 'wordRetry':
          return `AI nhận diện "${transcript || '—'}" (từ đích: "${targetWord}"). Thử đọc chậm hơn ở âm tiết chứa ${phoneme.symbol}.`;
        case 'goodJob':
          return `Khẩu hình và độ rung dây thanh rất sát chuẩn ${phoneme.symbol}! Hãy nhấn "Nghe giọng bạn" so với "Nghe giọng chuẩn" để tinh chỉnh thêm.`;
      }
    }

    if (lang === 'de') {
      switch (code) {
        case 'addVoicing':
          return `${phoneme.symbol} ist stimmhaft: Lege eine Hand an den Kehlkopf, damit die Stimmlippen spürbar schwingen.`;
        case 'removeVoicing':
          return `${phoneme.symbol} ist stimmlos: Glottis geöffnet lassen und nur einen gleichmäßigen Luftstrom ausstoßen.`;
        case 'roundLipsMore':
          return `Lippen deutlicher runden und vorstülpen, während die Zunge vorne bleibt (${firstMistakeTip}).`;
        case 'openJawMore':
          return `Unterkiefer etwas weiter absenken für den Öffnungsgrad von ${phoneme.symbol}.`;
        case 'closeJawMore':
          return `Kiefer etwas geschlossener halten und die Zunge näher an den Gaumen führen (${phoneme.symbol}).`;
        case 'sharpenFricative':
          return `Enge am Artikulationsort etwas straffen, damit der Reibeluftstrom klarer hörbar wird (${phoneme.symbol}).`;
        case 'lowerVelumNasal':
          return `Gaumensegel senken, damit die Resonanz sauber durch die Nasenhöhle strömt (${phoneme.symbol}).`;
        case 'addAspiration':
          return `${phoneme.symbol} wird stark behaucht: Luftdruck aufbauen und kräftig lösen (teste den „Papiertest“).`;
        case 'umlautMismatch':
          return `Die KI verstand „${transcript ?? ''}“ statt des Umlauts ${phoneme.symbol} — Lippen beim Sprechen fest runden.`;
        case 'wordRetry':
          return `KI-Erkennung: „${transcript || '—'}“ (Ziel: „${targetWord}“). Versuche die Silbe mit ${phoneme.symbol} etwas deutlicher zu betonen.`;
        case 'goodJob':
          return `Sehr gute Artikulation für ${phoneme.symbol}! Vergleiche „Eigene Aufnahme“ direkt mit „Referenz hören“.`;
      }
    }

    switch (code) {
      case 'addVoicing':
        return `${phoneme.symbol} is voiced: place your fingers on your throat to confirm steady vocal fold vibration.`;
      case 'removeVoicing':
        return `${phoneme.symbol} is voiceless: keep the glottis open and release pure breath without throat vibration.`;
      case 'roundLipsMore':
        return `Pucker and protrude your lips more firmly while keeping the tongue forward (${firstMistakeTip}).`;
      case 'openJawMore':
        return `Drop your lower jaw slightly wider to match the tongue height of ${phoneme.symbol}.`;
      case 'closeJawMore':
        return `Raise your jaw and tongue slightly closer to the palate for ${phoneme.symbol}.`;
      case 'sharpenFricative':
        return `Narrow the constriction slightly to produce sharper high-frequency frication for ${phoneme.symbol}.`;
      case 'lowerVelumNasal':
        return `Lower the soft palate so airflow resonates smoothly through the nasal cavity (${phoneme.symbol}).`;
      case 'addAspiration':
        return `${phoneme.symbol} is strongly aspirated: build air pressure behind the closure and release a crisp burst of breath.`;
      case 'umlautMismatch':
        return `Whisper heard "${transcript ?? ''}" instead of the umlaut sound ${phoneme.symbol}. Keep lips rounded throughout the vowel.`;
      case 'wordRetry':
        return `Whisper transcribed "${transcript || '—'}" (target: "${targetWord}"). Try articulating the ${phoneme.symbol} syllable a bit slower.`;
      case 'goodJob':
        return `Strong vocal tract & voicing match for ${phoneme.symbol}! Compare "Listen Mine" with "Listen Native" to fine-tune nuance.`;
    }
  }
}
