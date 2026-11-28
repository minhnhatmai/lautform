import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { PhonemeDataService } from '../../core/services/phoneme-data.service';
import { AudioSyncService } from '../../core/services/audio-sync.service';
import { PronunciationAnalyzerService } from '../../core/services/pronunciation-analyzer.service';
import { PronunciationCheckMode } from '../../core/models/phoneme.model';

@Component({
  selector: 'app-pronunciation-check',
  standalone: true,
  imports: [CommonModule],
  template: `
    <section
      class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/75 overflow-hidden transition-all"
    >
      <!-- Collapsible Header -->
      <button
        type="button"
        (click)="phonemeService.togglePracticePanel()"
        class="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/80 dark:hover:bg-slate-900/80 transition-colors"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <div
            class="w-7 h-7 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0"
          >
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
              />
            </svg>
          </div>
          <div class="min-w-0">
            <div class="text-xs font-bold text-slate-900 dark:text-white truncate">
              {{ phonemeService.ui().practice.title }}
            </div>
            <div class="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
              {{ phonemeService.ui().practice.subtitle }}
            </div>
          </div>
        </div>

        <svg
          class="w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200"
          [class.rotate-180]="phonemeService.isPracticePanelOpen()"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="2"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      @if (phonemeService.isPracticePanelOpen()) {
        <div class="px-3.5 pb-3.5 pt-2 border-t border-slate-200/80 dark:border-slate-800/80 space-y-3">
          <!-- Mode Pills: Word vs Isolated IPA -->
          <div
            class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            <button
              type="button"
              (click)="setMode('word')"
              class="px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all truncate"
              [ngClass]="
                mode() === 'word'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              "
            >
              {{ phonemeService.ui().practice.modeWord }}: {{ phonemeService.selectedExampleWord().word }}
            </button>
            <button
              type="button"
              (click)="setMode('phoneme')"
              class="px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all truncate"
              [ngClass]="
                mode() === 'phoneme'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              "
            >
              {{ phonemeService.ui().practice.modePhoneme }}: {{ phonemeService.selectedPhoneme().symbol }}
            </button>
          </div>

          <!-- Action Controls: Record / Stop + Upload Audio -->
          <div class="flex flex-wrap items-center gap-2">
            @if (!analyzer.isRecording()) {
              <button
                type="button"
                (click)="onStartRecording()"
                [disabled]="analyzer.isAnalyzing()"
                class="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 disabled:opacity-50 shadow-sm transition-all"
              >
                <span class="w-2 h-2 rounded-full bg-white"></span>
                <span>{{ phonemeService.ui().practice.recordBtn }}</span>
              </button>
            } @else {
              <button
                type="button"
                (click)="analyzer.stopRecording()"
                class="flex-1 min-w-[120px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-white bg-slate-900 dark:bg-rose-700 border border-rose-500 shadow-sm animate-pulse"
              >
                <span class="w-2.5 h-2.5 rounded-sm bg-rose-400"></span>
                <span>
                  {{ phonemeService.ui().practice.stopBtn }} ({{ analyzer.recordingSeconds() }}s)
                </span>
              </button>
            }

            <label
              for="pronunciation-audio-upload"
              class="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-rose-500/50 cursor-pointer transition-colors"
            >
              <svg class="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                />
              </svg>
              <span>{{ phonemeService.ui().practice.uploadBtn }}</span>
              <input
                id="pronunciation-audio-upload"
                name="pronunciationAudioUpload"
                type="file"
                accept="audio/*,.ogg,.mp3,.wav,.m4a,.webm"
                (change)="onFileSelected($event)"
                class="sr-only"
              />
            </label>
          </div>

          <!-- Live Mic Input Meter -->
          @if (analyzer.isRecording()) {
            <div class="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                class="h-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500 transition-all duration-75"
                [style.width.%]="analyzer.micLevel() * 100"
              ></div>
            </div>
          }

          <!-- Mic Error Banner -->
          @if (analyzer.micError(); as err) {
            <div
              class="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-500/40 text-[11px] text-rose-800 dark:text-rose-200 leading-snug"
            >
              {{ err }}
            </div>
          }

          <!-- Analyzing Spinner -->
          @if (analyzer.isAnalyzing()) {
            <div
              class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300"
            >
              <span class="w-3.5 h-3.5 rounded-full border-2 border-rose-500 border-t-transparent animate-spin shrink-0"></span>
              <span>{{ phonemeService.ui().practice.analyzingText }}</span>
            </div>
          }

          <!-- Feedback Result Card -->
          @if (analyzer.lastFeedback(); as fb) {
            <div
              class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 shadow-sm"
            >
              <!-- Score Header & Engine Badge -->
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2.5">
                  <div
                    class="w-11 h-11 rounded-xl border-2 flex items-center justify-center font-mono text-base font-bold shrink-0"
                    [ngClass]="scoreBadgeClasses(fb.overallScore)"
                  >
                    {{ fb.overallScore }}
                  </div>
                  <div>
                    <div class="text-xs font-bold text-slate-900 dark:text-white">
                      {{ scoreVerdict(fb.overallScore) }}
                    </div>
                    <div class="text-[10px] text-slate-500 dark:text-slate-400">
                      {{
                        fb.engine === 'hybrid'
                          ? phonemeService.ui().practice.whisperModeBadge
                          : phonemeService.ui().practice.dspModeBadge
                      }}
                    </div>
                  </div>
                </div>

                @if (fb.transcript) {
                  <span
                    class="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 text-[10.5px] font-mono text-indigo-700 dark:text-indigo-300 truncate max-w-[130px]"
                    [title]="fb.transcript"
                  >
                    "{{ fb.transcript }}"
                  </span>
                }
              </div>

              <!-- 32-bar Acoustic Waveform -->
              <div
                class="h-10 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-end gap-[2px]"
              >
                @for (bar of fb.waveformBars; track $index) {
                  <div
                    class="flex-1 rounded-full bg-gradient-to-t from-rose-500 to-pink-400"
                    [style.height.%]="bar * 100"
                  ></div>
                }
              </div>

              <!-- Metric Progress Bars -->
              <div class="space-y-2">
                @for (m of fb.metrics; track m.key) {
                  <div class="space-y-0.5">
                    <div class="flex items-center justify-between text-[10.5px]">
                      <span class="font-medium text-slate-700 dark:text-slate-300">{{ m.label }}</span>
                      <span class="font-mono text-slate-500 dark:text-slate-400">
                        {{ m.score }}% • {{ m.detail }}
                      </span>
                    </div>
                    <div class="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        class="h-full rounded-full transition-all duration-300"
                        [ngClass]="
                          m.score >= 80
                            ? 'bg-emerald-500'
                            : m.score >= 60
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                        "
                        [style.width.%]="m.score"
                      ></div>
                    </div>
                  </div>
                }
              </div>

              <!-- Anatomical Correction Tips -->
              <div
                class="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/30 space-y-1"
              >
                <div class="text-[10.5px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                  {{ phonemeService.ui().practice.tipsTitle }}
                </div>
                <ul class="space-y-1 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  @for (tip of fb.tips; track $index) {
                    <li class="flex items-start gap-1.5">
                      <span class="text-amber-500 font-bold shrink-0">•</span>
                      <span>{{ tip }}</span>
                    </li>
                  }
                </ul>
              </div>

              <!-- A/B Playback Buttons -->
              <div class="flex flex-wrap items-center gap-1.5">
                @if (analyzer.mineAudioUrl()) {
                  <button
                    type="button"
                    (click)="analyzer.playUserAudio()"
                    class="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 transition-colors"
                  >
                    <span>▶</span>
                    <span>{{ phonemeService.ui().practice.playMineBtn }}</span>
                  </button>
                }

                <button
                  type="button"
                  (click)="onPlayNative()"
                  class="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 transition-colors"
                >
                  <span>🔊</span>
                  <span>{{ phonemeService.ui().practice.playNativeBtn }}</span>
                </button>

                <button
                  type="button"
                  (click)="analyzer.clearResult()"
                  class="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white border border-slate-200 dark:border-slate-700 transition-colors"
                >
                  {{ phonemeService.ui().practice.retryBtn }}
                </button>
              </div>
            </div>
          }
        </div>
      }
    </section>
  `
})
export class PronunciationCheckComponent {
  readonly phonemeService = inject(PhonemeDataService);
  readonly audioService = inject(AudioSyncService);
  readonly analyzer = inject(PronunciationAnalyzerService);

  readonly mode = signal<PronunciationCheckMode>('word');
  readonly activeTargetWord = computed(() => this.phonemeService.selectedExampleWord().word);

  setMode(next: PronunciationCheckMode): void {
    this.mode.set(next);
  }

  onStartRecording(): void {
    void this.analyzer.startRecording(
      this.phonemeService.selectedPhoneme(),
      this.activeTargetWord(),
      this.mode()
    );
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      void this.analyzer.analyzeUploadedFile(
        file,
        this.phonemeService.selectedPhoneme(),
        this.activeTargetWord(),
        this.mode()
      );
    }
    input.value = '';
  }

  onPlayNative(): void {
    if (this.mode() === 'phoneme') {
      this.audioService.playIsolatedPhoneme();
    } else {
      this.audioService.focusOnPhoneme.set(false);
      this.audioService.play(this.phonemeService.selectedExampleWord());
    }
  }

  scoreBadgeClasses(score: number): string {
    if (score >= 80) {
      return 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300';
    }
    if (score >= 60) {
      return 'bg-amber-50 dark:bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-300';
    }
    return 'bg-rose-50 dark:bg-rose-500/15 border-rose-500 text-rose-700 dark:text-rose-300';
  }

  scoreVerdict(score: number): string {
    const ui = this.phonemeService.ui().practice;
    if (score >= 80) return ui.excellentBadge;
    if (score >= 60) return ui.goodBadge;
    return ui.practiceBadge;
  }
}
