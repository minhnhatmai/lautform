import { Injectable, computed, effect, inject, signal } from '@angular/core';
import {
  ArticulationPhase,
  ExampleWord,
  GermanPhoneme,
  SvgOrganPaths
} from '../models/phoneme.model';
import { PhonemeDataService } from './phoneme-data.service';

@Injectable({
  providedIn: 'root'
})
export class AudioSyncService {
  private readonly phonemeData = inject(PhonemeDataService);

  /** Tiến trình timeline chuẩn hóa từ 0.0 đến 1.0 (mặc định 0.50 = giữa vùng đỉnh phát âm 30%–70%) */
  readonly progress = signal<number>(0.5);

  /** Đang phát âm thanh & chuyển động hay không */
  readonly isPlaying = signal<boolean>(false);

  /** Chế độ phát chậm 0.5x */
  readonly isSlowMotion = signal<boolean>(false);

  /** Chế độ lặp lại liên tục */
  readonly isLooping = signal<boolean>(false);

  /** Chế độ "Tập trung vào âm" — chỉ phát trong vùng [30% -> 70%] của âm vị */
  readonly focusOnPhoneme = signal<boolean>(false);

  /** Tổng thời lượng chu kỳ phát âm hiện tại (giây) */
  readonly duration = signal<number>(0.85);

  /** Thời gian hiện tại (giây) */
  readonly currentTime = computed(() => +(this.progress() * this.duration()).toFixed(2));

  /** Chỉ số khung hình hiện tại (0 -> 60 frames) */
  readonly currentFrame = computed(() => Math.round(this.progress() * 60));
  readonly totalFrames = 60;

  /**
   * Khoảng [startProgress, endProgress] chuẩn theo thiết kế:
   * - 0% -> 30% (0.0 -> 0.30): Rest -> Target
   * - 30% -> 70% (0.30 -> 0.70): Giữ đỉnh Target (luồng hơi & rung dây thanh hoạt động mạnh)
   * - 70% -> 100% (0.70 -> 1.0): Target -> Release
   */
  readonly phonemeWindow = computed<[number, number]>(() => [0.3, 0.7]);

  /** Tiến trình hiệu dụng (0.0 -> 1.0): khi bật "Tập trung vào âm", ánh xạ toàn bộ [30% -> 70%] thành [0% -> 100%] để mô phỏng trọn vẹn Rest -> Target -> Release */
  readonly effectiveProgress = computed<number>(() => {
    const p = this.progress();
    if (!this.focusOnPhoneme()) {
      return p;
    }
    const [winStart, winEnd] = this.phonemeWindow();
    return Math.max(0, Math.min(1, (p - winStart) / Math.max(0.01, winEnd - winStart)));
  });

  /** Xác định giai đoạn phát âm hiện tại: Nghỉ (rest) | Đỉnh phát âm (target) | Nhả âm (release) */
  readonly currentPhase = computed<ArticulationPhase>(() => {
    const p = this.effectiveProgress();
    const [start, end] = this.phonemeWindow();
    if (p < start) {
      return 'rest';
    }
    if (p <= end) {
      return 'target';
    }
    return 'release';
  });

  /**
   * Cường độ đạt đỉnh phát âm (0.0 -> 1.0) dùng cho hiệu ứng rung dây thanh, luồng hơi và độ lệch giấy
   */
  readonly targetIntensity = computed<number>(() => {
    const phoneme = this.phonemeData.selectedPhoneme();
    const p = this.effectiveProgress();
    const isTwoStage = phoneme.manner === 'plosive' || phoneme.manner === 'affricate';
    const start = 0.3;
    const end = isTwoStage ? 0.75 : 0.7;

    if (p < start) {
      return start > 0 ? this.easeInOutCubic(p / start) : 1;
    }
    if (p <= end) {
      return 1.0;
    }
    const releaseRatio = (p - end) / Math.max(0.01, 1 - end);
    return Math.max(0, 1 - this.easeInOutCubic(releaseRatio));
  });

  /**
   * Nội suy mượt mà tọa độ SVG theo tiến trình timeline (0..1):
   * - Âm tắc (plosive) & tắc-xát (affricate) dùng quy trình 2 pha:
   *   0%->30%: rest -> target (đóng tắc)
   *   30%->50%: giữ đóng tắc (oralAirflowOpacity = 0)
   *   50%->75%: bật sang release (bật hơi [pʰ, tʰ, kʰ] hoặc xát /f, s, ʃ/)
   *   75%->100%: release -> rest
   * - Các âm khác:
   *   0%->30%: rest -> target | 30%->70%: giữ target (hoặc trượt nguyên âm đôi) | 70%->100%: về rest
   */
  readonly interpolatedOrganPaths = computed<SvgOrganPaths>(() => {
    const phoneme = this.phonemeData.selectedPhoneme();
    const { rest, target, release } = phoneme.svgKeyframes;
    const p = this.effectiveProgress();

    if (phoneme.manner === 'plosive' || phoneme.manner === 'affricate') {
      if (p <= 0.3) {
        return this.lerpOrganStates(rest, target, this.easeInOutCubic(p / 0.3));
      } else if (p <= 0.5) {
        return target;
      } else if (p <= 0.75) {
        const burstT = this.easeInOutCubic((p - 0.5) / 0.25);
        return this.lerpOrganStates(target, release, burstT);
      } else {
        const restT = this.easeInOutCubic((p - 0.75) / 0.25);
        return this.lerpOrganStates(release, rest, restT);
      }
    }

    const [start, end] = this.phonemeWindow(); // 0.30 -> 0.70

    if (p <= start) {
      const t = start > 0 ? this.easeInOutCubic(p / start) : 1;
      return this.lerpOrganStates(rest, target, t);
    } else if (p <= end) {
      const inTargetRatio = (p - start) / Math.max(0.01, end - start);
      if (phoneme.category === 'diphthong') {
        return this.lerpOrganStates(target, release, this.easeInOutCubic(inTargetRatio));
      }
      return this.lerpOrganStates(target, release, inTargetRatio * 0.04);
    } else {
      const releaseRatio = (p - end) / Math.max(0.01, 1 - end);
      const t = this.easeInOutCubic(releaseRatio);
      return this.lerpOrganStates(
        phoneme.category === 'diphthong' ? release : target,
        release,
        t
      );
    }
  });

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private lastPhonemeId = '';
  private forceIsolatedAudio = false;
  private sharedAudioElement: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private activeBufferSource: AudioBufferSourceNode | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private playSessionId = 0;
  private idlePreloadStarted = false;
  private audioUnlocked = false;
  private lastPreloadedWordsKey = '';
  private preferredGermanVoice: SpeechSynthesisVoice | null = null;

  private readonly isIosDevice =
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  private readonly supportsAudioSession =
    typeof navigator !== 'undefined' && 'audioSession' in navigator;

  private readonly rawBytesCache = new Map<string, ArrayBuffer>();
  private readonly decodedBufferCache = new Map<string, AudioBuffer>();
  private readonly blobUrlCache = new Map<string, string>();
  private readonly inFlightFetches = new Map<string, Promise<boolean>>();
  private readonly failedUrls = new Set<string>();

  constructor() {
    if (typeof window !== 'undefined') {
      this.configureAudioSessionPlayback();
      this.setupUserGestureUnlock();
      this.initGermanVoice();
      this.scheduleIdlePhonemePreload();
    }

    // Khi người dùng đổi sang âm vị hoặc danh sách từ ví dụ thay đổi (thêm từ mới), nạp trước toàn bộ âm thanh ngay
    effect(
      () => {
        const phoneme = this.phonemeData.selectedPhoneme();
        if (!phoneme) {
          return;
        }
        if (phoneme.id !== this.lastPhonemeId) {
          this.lastPhonemeId = phoneme.id;
          this.stopPlayback(false);
          this.progress.set(0.5);
        }
        const wordsKey =
          phoneme.id + ':' + phoneme.exampleWords.map((w) => w.audioPath || '').join('|');
        if (wordsKey !== this.lastPreloadedWordsKey) {
          this.lastPreloadedWordsKey = wordsKey;
          this.preloadPhonemeAssets(phoneme);
        }
      },
      { allowSignalWrites: true }
    );
  }

  /** Bật / Tắt Play-Pause trên thanh điều khiển */
  togglePlay(): void {
    if (this.isPlaying()) {
      this.pause();
    } else {
      this.play();
    }
  }

  /** Tải trước và giải mã file âm thanh từ URL bất kỳ (dùng cho tra cứu từ điển) */
  preloadExternalAudio(url: string): void {
    if (url) {
      void this.preloadAudio(url);
    }
  }

  /** Phát âm thanh của một từ đơn lẻ trong Từ điển mà không chạy thanh trượt giải phẫu */
  playStandaloneWord(wordText: string, audioUrl: string, slow = false): void {
    if (typeof window === 'undefined') {
      return;
    }
    this.unlockAudioOnUserGesture();
    this.stopActiveAudio();
    this.cancelRaf();
    this.isPlaying.set(false);
    const sessionId = ++this.playSessionId;
    const rate = slow ? 0.5 : 1.0;
    const cleanWord = wordText.trim();

    if (!audioUrl || this.failedUrls.has(audioUrl)) {
      this.speakStandaloneGerman(cleanWord, slow);
      return;
    }

    const canUseWebAudio = !this.isIosDevice || this.supportsAudioSession;
    if (!slow && canUseWebAudio) {
      const buffered = this.decodedBufferCache.get(audioUrl);
      if (buffered && this.playStandaloneBuffer(buffered, 1.0, sessionId)) {
        return;
      }
      const rawBytes = this.rawBytesCache.get(audioUrl);
      if (rawBytes) {
        void this.decodeIntoCache(audioUrl, rawBytes).then((decoded) => {
          if (sessionId !== this.playSessionId) {
            return;
          }
          if (decoded && this.playStandaloneBuffer(decoded, 1.0, sessionId)) {
            return;
          }
          this.playStandaloneElement(audioUrl, 1.0, cleanWord, slow, sessionId);
        });
        return;
      }
    }

    if (this.isIosDevice && !this.rawBytesCache.has(audioUrl)) {
      void this.preloadAudio(audioUrl);
    }
    this.playStandaloneElement(audioUrl, rate, cleanWord, slow, sessionId);
  }

  private playStandaloneBuffer(buffer: AudioBuffer, rate: number, sessionId: number): boolean {
    const ctx = this.getAudioContext();
    if (!ctx) {
      return false;
    }
    try {
      if (ctx.state !== 'running') {
        void ctx
          .resume()
          .then(() => {
            if (sessionId === this.playSessionId) {
              this.startBufferNode(ctx, buffer, rate);
            }
          })
          .catch(() => {});
        return true;
      }
      return this.startBufferNode(ctx, buffer, rate);
    } catch {
      return false;
    }
  }

  private playStandaloneElement(
    audioUrl: string,
    rate: number,
    wordText: string,
    slow: boolean,
    sessionId: number
  ): void {
    try {
      const audio = this.getSharedAudioElement() as HTMLAudioElement & {
        webkitPreservesPitch?: boolean;
      };
      audio.pause();
      const playableUrl = this.isIosDevice ? audioUrl : (this.getOrCreateBlobUrl(audioUrl) ?? audioUrl);
      if (audio.dataset['srcKey'] !== playableUrl || audio.readyState === 0) {
        audio.dataset['srcKey'] = playableUrl;
        audio.src = playableUrl;
      }
      try {
        audio.currentTime = 0;
      } catch {
        // Ignore InvalidStateError when metadata isn't loaded yet on iOS
      }
      audio.playbackRate = rate;
      audio.preservesPitch = true;
      audio.webkitPreservesPitch = true;

      audio.play().catch(() => {
        if (sessionId !== this.playSessionId) {
          return;
        }
        const buffered = this.decodedBufferCache.get(audioUrl);
        if (buffered && this.playStandaloneBuffer(buffered, rate, sessionId)) {
          return;
        }
        this.speakStandaloneGerman(wordText, slow);
      });
    } catch {
      this.speakStandaloneGerman(wordText, slow);
    }
  }

  private speakStandaloneGerman(wordText: string, slow: boolean): void {
    if (!wordText || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      if (
        window.speechSynthesis.speaking ||
        (!this.isIosDevice && window.speechSynthesis.pending)
      ) {
        window.speechSynthesis.cancel();
      }
      if (!this.preferredGermanVoice) {
        this.selectBestGermanVoice();
      }
      const utter = new SpeechSynthesisUtterance(wordText);
      if (this.preferredGermanVoice) {
        utter.voice = this.preferredGermanVoice;
      }
      utter.lang = this.preferredGermanVoice?.lang || 'de-DE';
      utter.volume = 1.0;
      utter.rate = slow ? 0.55 : 0.9;
      utter.pitch = 1.0;
      this.activeUtterance = utter;
      utter.onend = () => {
        if (this.activeUtterance === utter) {
          this.activeUtterance = null;
        }
      };
      utter.onerror = () => {
        if (this.activeUtterance === utter) {
          this.activeUtterance = null;
        }
      };
      window.speechSynthesis.speak(utter);
    } catch {
      // Non-fatal fallback
    }
  }

  /** Phát âm vị hiện tại hoặc từ ví dụ */
  play(word?: ExampleWord, options?: { isolatedAudio?: boolean }): void {
    this.unlockAudioOnUserGesture();

    const phoneme = this.phonemeData.selectedPhoneme();
    this.phonemeData.markPhonemeLearned(phoneme.id);
    const activeWord = word ?? this.phonemeData.selectedExampleWord();
    const isolated = Boolean(options?.isolatedAudio);

    this.stopActiveAudio();
    this.cancelRaf();
    this.forceIsolatedAudio = isolated;
    const sessionId = ++this.playSessionId;

    if (word) {
      this.phonemeData.selectExampleWord(word);
    }

    const [winStart, winEnd] = this.phonemeWindow();
    const current = this.progress();
    const startProg = this.focusOnPhoneme()
      ? current <= winStart + 0.005 || current >= winEnd - 0.01 || Math.abs(current - 0.5) < 0.001
        ? winStart
        : current
      : current >= 0.96 || Math.abs(current - 0.5) < 0.001
        ? 0
        : current;

    this.progress.set(startProg);
    this.isPlaying.set(true);

    const useIsolated = this.focusOnPhoneme() || isolated;
    const audioSrc = useIsolated ? phoneme.phonemeAudioPath : activeWord?.audioPath || '';
    const isSlow = this.isSlowMotion();
    // Trên iOS Safari giữ 100% đồng bộ trong user gesture để không bị WebKit chặn phát
    const isReadyInRam =
      this.isIosDevice ||
      !audioSrc ||
      this.failedUrls.has(audioSrc) ||
      (isSlow ? this.rawBytesCache.has(audioSrc) : this.decodedBufferCache.has(audioSrc));

    if (isReadyInRam) {
      this.lastTimestamp = performance.now();
      this.triggerSynchronizedAudio(phoneme, activeWord, isolated, sessionId);
      this.startRafLoop(sessionId);
      return;
    }

    void this.waitBrieflyThenPlay(phoneme, activeWord, isolated, audioSrc, sessionId);
  }

  private async waitBrieflyThenPlay(
    phoneme: GermanPhoneme,
    word: ExampleWord | undefined,
    isolatedOnly: boolean,
    audioSrc: string,
    sessionId: number
  ): Promise<void> {
    await Promise.race([this.preloadAudio(audioSrc), this.delay(250)]);
    if (sessionId !== this.playSessionId || !this.isPlaying()) {
      return;
    }
    this.lastTimestamp = performance.now();
    this.triggerSynchronizedAudio(phoneme, word, isolatedOnly, sessionId);
    this.startRafLoop(sessionId);
  }

  private startRafLoop(sessionId: number): void {
    this.cancelRaf();
    const tick = (now: number) => {
      if (!this.isPlaying() || sessionId !== this.playSessionId) {
        return;
      }
      const dt = (now - this.lastTimestamp) / 1000;
      this.lastTimestamp = now;

      const speedMultiplier = this.isSlowMotion() ? 0.5 : 1.0;
      const inFocus = this.focusOnPhoneme();
      const [startBound, endBound] = inFocus ? this.phonemeWindow() : [0, 1];
      const span = Math.max(0.01, endBound - startBound);
      const cycleDuration = inFocus || this.forceIsolatedAudio ? 0.75 : this.duration();

      let nextProgress = this.progress() + (dt * speedMultiplier * span) / cycleDuration;

      if (nextProgress >= endBound) {
        if (this.isLooping()) {
          nextProgress = startBound;
          this.triggerSynchronizedAudio(
            this.phonemeData.selectedPhoneme(),
            this.phonemeData.selectedExampleWord(),
            this.forceIsolatedAudio,
            sessionId
          );
        } else {
          this.progress.set(endBound);
          this.isPlaying.set(false);
          this.forceIsolatedAudio = false;
          this.cancelRaf();
          return;
        }
      }

      this.progress.set(nextProgress);
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  /** Phát riêng âm vị chuẩn IPA (khi bấm nút Loa cạnh ký hiệu IPA — không làm kẹt chế độ Focus on Sound) */
  playIsolatedPhoneme(phoneme?: GermanPhoneme): void {
    if (phoneme) {
      this.phonemeData.selectPhoneme(phoneme);
    }
    const [winStart] = this.phonemeWindow();
    this.progress.set(this.focusOnPhoneme() ? winStart : 0);
    this.play(undefined, { isolatedAudio: true });
  }

  pause(): void {
    this.stopPlayback(false);
  }

  /** Tua đến tiến trình bất kỳ (0.0 -> 1.0) từ thanh trượt */
  seekToProgress(value: number): void {
    const clamped = Math.max(0, Math.min(1, value));
    this.progress.set(clamped);
  }

  /** Tua từng khung hình (-1 hoặc +1 frame) */
  stepFrame(deltaFrames: number): void {
    this.pause();
    const step = deltaFrames / this.totalFrames;
    this.seekToProgress(this.progress() + step);
  }

  /** Nhảy nhanh đến giai đoạn Rest / Target / Release */
  jumpToPhase(phase: ArticulationPhase): void {
    this.pause();
    if (this.focusOnPhoneme()) {
      const [winStart, winEnd] = this.phonemeWindow();
      if (phase === 'rest') {
        this.seekToProgress(winStart);
      } else if (phase === 'target') {
        this.seekToProgress(0.5);
      } else {
        this.seekToProgress(winEnd);
      }
      return;
    }

    if (phase === 'rest') {
      this.seekToProgress(0.05);
    } else if (phase === 'target') {
      this.seekToProgress(0.5);
    } else {
      this.seekToProgress(0.92);
    }
  }

  toggleSlowMotion(): void {
    this.isSlowMotion.update((v) => !v);
  }

  toggleLoop(): void {
    this.isLooping.update((v) => !v);
  }

  toggleFocusOnPhoneme(): void {
    const next = !this.focusOnPhoneme();
    this.focusOnPhoneme.set(next);
    if (next) {
      const [start, end] = this.phonemeWindow();
      if (this.progress() < start || this.progress() > end) {
        this.progress.set(0.5);
      }
    }
  }

  private stopPlayback(resetProgress: boolean): void {
    this.playSessionId++;
    this.isPlaying.set(false);
    this.forceIsolatedAudio = false;
    this.cancelRaf();
    this.stopActiveAudio();
    if (resetProgress) {
      this.progress.set(0);
    }
  }

  private stopActiveAudio(): void {
    if (this.activeBufferSource) {
      try {
        this.activeBufferSource.stop();
        this.activeBufferSource.disconnect();
      } catch {
        // Bỏ qua nếu nguồn phát đã kết thúc
      }
      this.activeBufferSource = null;
    }
    if (this.sharedAudioElement) {
      this.sharedAudioElement.pause();
    }
    if (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      (window.speechSynthesis.speaking || (!this.isIosDevice && window.speechSynthesis.pending))
    ) {
      window.speechSynthesis.cancel();
    }
  }

  private cancelRaf(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private configureAudioSessionPlayback(): void {
    if (typeof navigator === 'undefined') {
      return;
    }
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (
        nav.audioSession &&
        nav.audioSession.type !== 'playback' &&
        nav.audioSession.type !== 'play-and-record'
      ) {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Bỏ qua nếu trình duyệt chưa hỗ trợ navigator.audioSession
    }
  }

  private setupUserGestureUnlock(): void {
    if (typeof window === 'undefined') {
      return;
    }
    const events = ['touchstart', 'pointerdown', 'click'] as const;
    const onFirstGesture = () => {
      this.unlockAudioOnUserGesture();
      for (const evt of events) {
        window.removeEventListener(evt, onFirstGesture, true);
      }
    };
    for (const evt of events) {
      window.addEventListener(evt, onFirstGesture, { capture: true, passive: true });
    }
  }

  private unlockAudioOnUserGesture(): void {
    if (typeof window === 'undefined') {
      return;
    }
    this.configureAudioSessionPlayback();
    this.getSharedAudioElement();

    const ctx = this.getAudioContext();
    if (!ctx) {
      return;
    }
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
    }
    if (!this.audioUnlocked) {
      try {
        const silentBuffer = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silentBuffer;
        src.connect(ctx.destination);
        src.start(0);
        this.audioUnlocked = true;
      } catch {
        // Thử mở khóa lại ở lần chạm kế tiếp
      }
    }
    void this.decodeCachedRawBytesForCurrentPhoneme();
  }

  private async decodeCachedRawBytesForCurrentPhoneme(): Promise<void> {
    const phoneme = this.phonemeData.selectedPhoneme();
    if (!phoneme) {
      return;
    }
    const urls: string[] = [];
    if (phoneme.phonemeAudioPath) {
      urls.push(phoneme.phonemeAudioPath);
    }
    for (const word of phoneme.exampleWords) {
      if (word.audioPath) {
        urls.push(word.audioPath);
      }
    }
    for (const url of urls) {
      if (this.decodedBufferCache.has(url)) {
        continue;
      }
      const bytes = this.rawBytesCache.get(url);
      if (bytes) {
        await this.decodeIntoCache(url, bytes);
      }
    }
  }

  private getSharedAudioElement(): HTMLAudioElement {
    if (!this.sharedAudioElement) {
      const audio = new Audio() as HTMLAudioElement & {
        webkitPreservesPitch?: boolean;
      };
      audio.preload = 'auto';
      audio.setAttribute('playsinline', '');
      audio.preservesPitch = true;
      audio.webkitPreservesPitch = true;
      this.sharedAudioElement = audio;
    }
    return this.sharedAudioElement;
  }

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') {
      return null;
    }
    if (!this.audioCtx) {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) {
        return null;
      }
      this.audioCtx = new AudioContextClass();
    }
    return this.audioCtx;
  }

  private preloadPhonemeAssets(phoneme: GermanPhoneme): void {
    if (typeof window === 'undefined') {
      return;
    }
    const urls: string[] = [];
    if (phoneme.phonemeAudioPath) {
      urls.push(phoneme.phonemeAudioPath);
    }
    for (const word of phoneme.exampleWords) {
      if (word.audioPath) {
        urls.push(word.audioPath);
      }
    }
    for (const url of Array.from(new Set(urls))) {
      void this.preloadAudio(url);
    }
  }

  private scheduleIdlePhonemePreload(): void {
    if (typeof window === 'undefined' || this.idlePreloadStarted) {
      return;
    }
    this.idlePreloadStarted = true;

    const conn = (
      navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
    ).connection;
    if (conn?.saveData || conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') {
      return;
    }

    const startBackgroundPreload = () => {
      void this.preloadAllPhonemeAudiosInBatches();
    };

    const winWithIdle = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof winWithIdle.requestIdleCallback === 'function') {
      winWithIdle.requestIdleCallback(startBackgroundPreload, { timeout: 2500 });
    } else {
      window.setTimeout(startBackgroundPreload, 1200);
    }
  }

  private async preloadAllPhonemeAudiosInBatches(): Promise<void> {
    const urls = Array.from(
      new Set(
        this.phonemeData
          .allPhonemes()
          .map((p) => p.phonemeAudioPath)
          .filter((url): url is string => Boolean(url))
      )
    );

    const batchSize = 3;
    for (let i = 0; i < urls.length; i += batchSize) {
      const batch = urls.slice(i, i + batchSize);
      await Promise.all(batch.map((url) => this.preloadAudio(url)));
    }
  }

  private async preloadAudio(url: string): Promise<boolean> {
    if (typeof window === 'undefined' || !url || this.failedUrls.has(url)) {
      return false;
    }
    if (this.decodedBufferCache.has(url)) {
      return true;
    }
    const existing = this.inFlightFetches.get(url);
    if (existing) {
      return existing;
    }

    const fetchPromise = (async (): Promise<boolean> => {
      try {
        let bytes = this.rawBytesCache.get(url);
        if (!bytes) {
          const response = await fetch(url, { cache: 'force-cache' });
          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (
            !response.ok ||
            contentType.includes('text/html') ||
            contentType.includes('application/json')
          ) {
            this.failedUrls.add(url);
            return false;
          }
          bytes = await response.arrayBuffer();
          if (bytes.byteLength === 0) {
            this.failedUrls.add(url);
            return false;
          }
          this.rawBytesCache.set(url, bytes);
        }

        if (!this.isIosDevice || this.audioCtx !== null) {
          await this.decodeIntoCache(url, bytes);
        }
        return true;
      } catch {
        this.failedUrls.add(url);
        return false;
      } finally {
        this.inFlightFetches.delete(url);
      }
    })();

    this.inFlightFetches.set(url, fetchPromise);
    return fetchPromise;
  }

  private async decodeIntoCache(url: string, bytes: ArrayBuffer): Promise<AudioBuffer | null> {
    const cached = this.decodedBufferCache.get(url);
    if (cached) {
      return cached;
    }
    const ctx = this.getAudioContext();
    if (!ctx) {
      return null;
    }
    try {
      // Truyền bản sao ArrayBuffer vì decodeAudioData tách quyền sở hữu buffer gốc
      const decoded = await ctx.decodeAudioData(bytes.slice(0));
      this.decodedBufferCache.set(url, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  private getOrCreateBlobUrl(url: string): string | null {
    const cachedUrl = this.blobUrlCache.get(url);
    if (cachedUrl) {
      return cachedUrl;
    }
    const bytes = this.rawBytesCache.get(url);
    if (!bytes) {
      return null;
    }
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
    this.blobUrlCache.set(url, blobUrl);
    return blobUrl;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private triggerSynchronizedAudio(
    phoneme: GermanPhoneme,
    word?: ExampleWord,
    isolatedOnly = false,
    sessionId = this.playSessionId
  ): void {
    if (typeof window === 'undefined' || sessionId !== this.playSessionId) {
      return;
    }

    const useIsolated = this.focusOnPhoneme() || isolatedOnly;
    const audioSrc = useIsolated ? phoneme.phonemeAudioPath : word?.audioPath || '';

    if (!audioSrc || this.failedUrls.has(audioSrc)) {
      this.playFallbackAudio(phoneme, word, isolatedOnly, sessionId);
      return;
    }

    const isSlow = this.isSlowMotion();
    const canUseWebAudioPlayback = !this.isIosDevice || this.supportsAudioSession;

    // Tốc độ 1.0x trên Desktop, Android và iOS 16.4+ (hỗ trợ navigator.audioSession): phát AudioBuffer trong RAM (< 2ms, vượt công tắc gạt im lặng)
    if (!isSlow && canUseWebAudioPlayback) {
      const buffered = this.decodedBufferCache.get(audioSrc);
      if (buffered && this.playAudioBuffer(buffered, 1.0, sessionId)) {
        return;
      }
      const rawBytes = this.rawBytesCache.get(audioSrc);
      if (rawBytes) {
        void this.decodeIntoCache(audioSrc, rawBytes).then((decoded) => {
          if (sessionId !== this.playSessionId || !this.isPlaying()) {
            return;
          }
          if (decoded && this.playAudioBuffer(decoded, 1.0, sessionId)) {
            return;
          }
          this.playOnSharedElement(
            audioSrc,
            1.0,
            phoneme,
            word,
            isolatedOnly,
            sessionId,
            this.isIosDevice
          );
        });
        return;
      }
    }

    if (this.isIosDevice && !this.rawBytesCache.has(audioSrc)) {
      void this.preloadAudio(audioSrc);
    }

    this.playOnSharedElement(
      audioSrc,
      isSlow ? 0.5 : 1.0,
      phoneme,
      word,
      isolatedOnly,
      sessionId,
      this.isIosDevice
    );
  }

  private playAudioBuffer(buffer: AudioBuffer, rate: number, sessionId: number): boolean {
    const ctx = this.getAudioContext();
    if (!ctx) {
      return false;
    }
    try {
      if (ctx.state !== 'running') {
        void ctx
          .resume()
          .then(() => {
            if (sessionId === this.playSessionId && this.isPlaying()) {
              this.startBufferNode(ctx, buffer, rate);
            }
          })
          .catch(() => {});
        return true;
      }
      return this.startBufferNode(ctx, buffer, rate);
    } catch {
      return false;
    }
  }

  private startBufferNode(ctx: AudioContext, buffer: AudioBuffer, rate: number): boolean {
    try {
      if (this.activeBufferSource) {
        try {
          this.activeBufferSource.stop();
          this.activeBufferSource.disconnect();
        } catch {
          // Bỏ qua nếu đã dừng
        }
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      source.connect(ctx.destination);
      source.onended = () => {
        if (this.activeBufferSource === source) {
          this.activeBufferSource = null;
        }
      };
      this.activeBufferSource = source;
      source.start(0);
      return true;
    } catch {
      return false;
    }
  }

  private playOnSharedElement(
    audioSrc: string,
    rate: number,
    phoneme: GermanPhoneme,
    word: ExampleWord | undefined,
    isolatedOnly: boolean,
    sessionId: number,
    preferDirectUrl: boolean
  ): void {
    try {
      const audio = this.getSharedAudioElement() as HTMLAudioElement & {
        webkitPreservesPitch?: boolean;
      };
      audio.pause();

      const playableUrl = preferDirectUrl ? audioSrc : (this.getOrCreateBlobUrl(audioSrc) ?? audioSrc);
      if (audio.dataset['srcKey'] !== playableUrl || audio.readyState === 0) {
        audio.dataset['srcKey'] = playableUrl;
        audio.src = playableUrl;
      }
      try {
        audio.currentTime = 0;
      } catch {
        // iOS Safari có thể báo InvalidStateError khi readyState == 0 ngay sau khi đổi src
      }

      audio.playbackRate = rate;
      audio.preservesPitch = true;
      audio.webkitPreservesPitch = true;

      audio.play().catch(() => {
        if (sessionId !== this.playSessionId) {
          return;
        }
        const buffered = this.decodedBufferCache.get(audioSrc);
        if (buffered && this.playAudioBuffer(buffered, rate, sessionId)) {
          return;
        }
        this.playFallbackAudio(phoneme, word, isolatedOnly, sessionId);
      });
    } catch {
      this.playFallbackAudio(phoneme, word, isolatedOnly, sessionId);
    }
  }

  private initGermanVoice(): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }
    this.selectBestGermanVoice();
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      this.selectBestGermanVoice();
    });
  }

  private selectBestGermanVoice(): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) {
      return;
    }
    const deVoices = voices.filter((v) => {
      const normLang = v.lang.replace('_', '-').toLowerCase();
      return normLang.startsWith('de') && !/eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i.test(v.name);
    });

    if (this.isIosDevice) {
      const reliableIosVoice =
        deVoices.find((v) => /anna|helena|martin|petra|markus|viktor|yannick/i.test(v.name)) ?? null;
      this.preferredGermanVoice = reliableIosVoice;
      return;
    }

    this.preferredGermanVoice =
      deVoices.find((v) => v.localService && v.lang.replace('_', '-').toLowerCase() === 'de-de') ??
      deVoices.find((v) => v.localService) ??
      deVoices.find((v) => v.lang.replace('_', '-').toLowerCase() === 'de-de') ??
      deVoices[0] ??
      null;
  }

  private playFallbackAudio(
    phoneme: GermanPhoneme,
    word?: ExampleWord,
    isolatedOnly = false,
    sessionId = this.playSessionId
  ): void {
    const dur = this.isSlowMotion() ? 1.1 : 0.55;
    if (this.focusOnPhoneme() || isolatedOnly || !word) {
      this.synthesizePhonemeSound(phoneme, dur, sessionId);
      return;
    }

    if ('speechSynthesis' in window) {
      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        if (
          window.speechSynthesis.speaking ||
          (!this.isIosDevice && window.speechSynthesis.pending)
        ) {
          window.speechSynthesis.cancel();
        }
        if (!this.preferredGermanVoice) {
          this.selectBestGermanVoice();
        }
        const utter = new SpeechSynthesisUtterance(word.word);
        if (this.preferredGermanVoice) {
          utter.voice = this.preferredGermanVoice;
        }
        utter.lang = this.preferredGermanVoice?.lang || 'de-DE';
        utter.volume = 1.0;
        utter.rate = this.isSlowMotion() ? 0.55 : 0.9;
        utter.pitch = 1.0;
        this.activeUtterance = utter;
        utter.onend = () => {
          if (this.activeUtterance === utter) {
            this.activeUtterance = null;
          }
        };
        utter.onerror = () => {
          if (this.activeUtterance === utter) {
            this.activeUtterance = null;
          }
        };
        window.speechSynthesis.speak(utter);
      } catch {
        this.synthesizePhonemeSound(phoneme, dur, sessionId);
      }
    } else {
      this.synthesizePhonemeSound(phoneme, dur, sessionId);
    }
  }

  private synthesizePhonemeSound(
    phoneme: GermanPhoneme,
    durationSec: number,
    sessionId = this.playSessionId
  ): void {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      const ctx = this.getAudioContext();
      if (!ctx) {
        return;
      }
      if (ctx.state !== 'running') {
        void ctx
          .resume()
          .then(() => {
            if (sessionId === this.playSessionId && this.isPlaying()) {
              this.renderSynthesizedPhoneme(ctx, phoneme, durationSec);
            }
          })
          .catch(() => {});
        return;
      }
      this.renderSynthesizedPhoneme(ctx, phoneme, durationSec);
    } catch {
      // Bỏ qua nếu trình duyệt chặn tự động phát trước tương tác
    }
  }

  private renderSynthesizedPhoneme(
    ctx: AudioContext,
    phoneme: GermanPhoneme,
    durationSec: number
  ): void {
    try {

      const now = ctx.currentTime;
      const profile = phoneme.acousticProfile;
      const isPlosive = phoneme.manner === 'plosive';
      const isAffricate = phoneme.manner === 'affricate';
      const isNasal = phoneme.manner === 'nasal';

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.001, now);
      if (isPlosive) {
        // Pha đóng tắc im lặng ngắn -> xung bật hơi sắc nét
        const burstAt = now + 0.08;
        masterGain.gain.setValueAtTime(0.001, burstAt);
        masterGain.gain.linearRampToValueAtTime(0.38, burstAt + 0.015);
        masterGain.gain.exponentialRampToValueAtTime(0.001, burstAt + (phoneme.hasAspiration ? 0.22 : 0.14));
      } else if (isAffricate) {
        // Pha đóng tắc ngắn -> đuôi xát kéo dài
        const releaseAt = now + 0.07;
        masterGain.gain.setValueAtTime(0.001, releaseAt);
        masterGain.gain.linearRampToValueAtTime(0.34, releaseAt + 0.02);
        masterGain.gain.setValueAtTime(0.32, now + Math.max(0.12, durationSec - 0.08));
        masterGain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
      } else {
        masterGain.gain.linearRampToValueAtTime(isNasal ? 0.24 : 0.28, now + 0.05);
        masterGain.gain.setValueAtTime(isNasal ? 0.24 : 0.28, now + Math.max(0.08, durationSec - 0.08));
        masterGain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
      }
      masterGain.connect(ctx.destination);

      if (phoneme.isVoiced && profile.f0 > 0) {
        const osc = ctx.createOscillator();
        osc.type = isNasal ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(profile.f0, now);

        if (profile.trillRate) {
          const lfo = ctx.createOscillator();
          const lfoGain = ctx.createGain();
          lfo.frequency.value = profile.trillRate;
          lfoGain.gain.value = 12;
          lfo.connect(lfoGain);
          lfoGain.connect(osc.frequency);
          lfo.start(now);
          lfo.stop(now + durationSec);
        }

        profile.formants.forEach((freq, idx) => {
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(freq, now);
          if (phoneme.id === 'oy_diphthong' && idx === 1) {
            filter.frequency.linearRampToValueAtTime(1700, now + durationSec * 0.85);
          } else if (phoneme.id === 'ai_diphthong' && idx === 1) {
            filter.frequency.linearRampToValueAtTime(1950, now + durationSec * 0.85);
          } else if (phoneme.id === 'au_diphthong' && idx === 1) {
            filter.frequency.linearRampToValueAtTime(920, now + durationSec * 0.85);
          }
          filter.Q.value = isNasal && idx === 0 ? 10 : idx === 0 ? 6 : 9;

          const formantGain = ctx.createGain();
          formantGain.gain.value =
            isNasal
              ? idx === 0
                ? 0.85
                : idx === 1
                  ? 0.18
                  : 0.08
              : idx === 0
                ? 0.6
                : idx === 1
                  ? 0.45
                  : 0.25;

          osc.connect(filter);
          filter.connect(formantGain);
          formantGain.connect(masterGain);
        });

        osc.start(now);
        osc.stop(now + durationSec);
      }

      if (profile.noiseGain > 0) {
        const noiseStart = isPlosive ? now + 0.08 : isAffricate ? now + 0.07 : now;
        const noiseDur = Math.max(0.08, durationSec - (noiseStart - now));
        const bufferSize = Math.floor(ctx.sampleRate * noiseDur);
        const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const output = noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
          output[i] = Math.random() * 2 - 1;
        }

        const whiteNoise = ctx.createBufferSource();
        whiteNoise.buffer = noiseBuffer;

        const bandpass = ctx.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.frequency.setValueAtTime(profile.noiseFilterFreq, noiseStart);
        bandpass.Q.value = phoneme.id === 'ch_ich' ? 3.5 : isPlosive ? 1.5 : 2.2;

        const noiseGainNode = ctx.createGain();
        noiseGainNode.gain.setValueAtTime(profile.noiseGain, noiseStart);

        whiteNoise.connect(bandpass);
        bandpass.connect(noiseGainNode);
        noiseGainNode.connect(masterGain);

        whiteNoise.start(noiseStart);
        whiteNoise.stop(noiseStart + noiseDur);
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn tự động phát trước tương tác
    }
  }

  private easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  private lerpSvgPath(pathA: string, pathB: string, t: number): string {
    if (t <= 0) return pathA;
    if (t >= 1) return pathB;

    const numRegex = /-?\d+(?:\.\d+)?/g;
    const numsB = pathB.match(numRegex)?.map(Number) ?? [];
    let index = 0;

    return pathA.replace(numRegex, (match) => {
      const a = parseFloat(match);
      const b = index < numsB.length ? numsB[index] : a;
      index++;
      const val = a + (b - a) * t;
      return Number.isInteger(val) ? val.toString() : val.toFixed(1);
    });
  }

  private lerpNumber(a: number, b: number, t: number): number {
    return +(a + (b - a) * t).toFixed(2);
  }

  private lerpOrganStates(a: SvgOrganPaths, b: SvgOrganPaths, t: number): SvgOrganPaths {
    return {
      upperLip: this.lerpSvgPath(a.upperLip, b.upperLip, t),
      lowerLip: this.lerpSvgPath(a.lowerLip, b.lowerLip, t),
      lips: this.lerpSvgPath(a.lips, b.lips, t),
      tongueMain: this.lerpSvgPath(a.tongueMain, b.tongueMain, t),
      tongueTip: this.lerpSvgPath(a.tongueTip, b.tongueTip, t),
      tongueBlade: this.lerpSvgPath(a.tongueBlade, b.tongueBlade, t),
      tongueBody: this.lerpSvgPath(a.tongueBody, b.tongueBody, t),
      tongueRoot: this.lerpSvgPath(a.tongueRoot, b.tongueRoot, t),
      softPalate: this.lerpSvgPath(a.softPalate, b.softPalate, t),
      airflowPath: this.lerpSvgPath(a.airflowPath, b.airflowPath, t),
      nasalAirflowPath: this.lerpSvgPath(a.nasalAirflowPath, b.nasalAirflowPath, t),
      nasalAirflowOpacity: this.lerpNumber(a.nasalAirflowOpacity, b.nasalAirflowOpacity, t),
      oralAirflowOpacity: this.lerpNumber(a.oralAirflowOpacity, b.oralAirflowOpacity, t),
      isLateralAirflow: t >= 0.3 ? Boolean(a.isLateralAirflow || b.isLateralAirflow) : Boolean(a.isLateralAirflow),
      isLabiodental: t >= 0.35 ? Boolean(b.isLabiodental ?? a.isLabiodental) : Boolean(a.isLabiodental),
      turbulenceCenter: [
        this.lerpNumber(a.turbulenceCenter[0], b.turbulenceCenter[0], t),
        this.lerpNumber(a.turbulenceCenter[1], b.turbulenceCenter[1], t),
        this.lerpNumber(a.turbulenceCenter[2], b.turbulenceCenter[2], t)
      ],
      paperDeflectionAngle: this.lerpNumber(a.paperDeflectionAngle, b.paperDeflectionAngle, t),
      frontLipAperture: {
        rx: this.lerpNumber(a.frontLipAperture.rx, b.frontLipAperture.rx, t),
        ry: this.lerpNumber(a.frontLipAperture.ry, b.frontLipAperture.ry, t),
        lipThickness: this.lerpNumber(
          a.frontLipAperture.lipThickness,
          b.frontLipAperture.lipThickness,
          t
        ),
        pucker: this.lerpNumber(a.frontLipAperture.pucker, b.frontLipAperture.pucker, t),
        teethVisible: this.lerpNumber(
          a.frontLipAperture.teethVisible,
          b.frontLipAperture.teethVisible,
          t
        ),
        tongueTipY: this.lerpNumber(
          a.frontLipAperture.tongueTipY,
          b.frontLipAperture.tongueTipY,
          t
        )
      },
      topDownContactPath: this.lerpSvgPath(a.topDownContactPath, b.topDownContactPath, t),
      topDownTongueOutline: this.lerpSvgPath(a.topDownTongueOutline, b.topDownTongueOutline, t),
      glottalAperture: this.lerpNumber(a.glottalAperture, b.glottalAperture, t)
    };
  }
}
