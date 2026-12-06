import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AudioSyncService } from '../../core/services/audio-sync.service';
import { PhonemeDataService } from '../../core/services/phoneme-data.service';

@Component({
  selector: 'app-timeline-controls',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div
      class="p-2.5 sm:p-3 rounded-2xl dark:bg-slate-900/95 bg-white border dark:border-slate-800 border-slate-200 shadow-sm dark:shadow-lg space-y-2 select-none"
    >
      <!-- Scrubber Track -->
      <div class="relative h-7 flex items-center">
        <!-- Background Track -->
        <div
          class="w-full h-2.5 rounded-full dark:bg-slate-800 bg-slate-200 overflow-hidden relative"
        >
          <!-- Target Phoneme Window Highlight [30% - 70%] -->
          <div
            class="absolute top-0 bottom-0 bg-rose-500/25 dark:bg-rose-500/30 border-x border-rose-400/70 dark:border-rose-400/60"
            [style.left.%]="audioService.phonemeWindow()[0] * 100"
            [style.width.%]="
              (audioService.phonemeWindow()[1] - audioService.phonemeWindow()[0]) * 100
            "
          ></div>

          <!-- Active Progress Fill -->
          <div
            class="h-full bg-gradient-to-r from-rose-500 via-pink-500 to-amber-400 transition-none"
            [style.width.%]="audioService.progress() * 100"
          ></div>
        </div>

        <!-- Range Input Overlay for smooth scrubbing -->
        <input
          id="timeline-scrubber"
          name="timelineScrubber"
          type="range"
          min="0"
          max="1"
          step="0.005"
          [value]="audioService.progress()"
          (input)="onScrub($event)"
          aria-label="Timeline scrubber"
          class="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
        />

        <!-- Visual Thumb Indicator -->
        <div
          class="pointer-events-none absolute w-4 h-4 rounded-full bg-white border-2 border-rose-500 shadow-md -translate-x-1/2 transition-none"
          [style.left.%]="audioService.progress() * 100"
        ></div>
      </div>

      <!-- Main Playback Row -->
      <div class="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
        <!-- Left: Primary Play/Pause -->
        <button
          type="button"
          (click)="audioService.togglePlay()"
          class="inline-flex items-center gap-1.5 sm:gap-2 px-3.5 sm:px-4 py-2 sm:py-1.5 rounded-xl font-semibold text-xs text-white bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 shadow-md shadow-rose-600/20 transition-all active:scale-95"
        >
          @if (audioService.isPlaying()) {
            <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
            </svg>
            <span>{{ phonemeService.ui().timeline.pauseBtn }}</span>
          } @else {
            <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M8 5v14l11-7z" />
            </svg>
            <span>
              {{ phonemeService.ui().timeline.playBtn }} ({{
                audioService.focusOnPhoneme()
                  ? phonemeService.selectedPhoneme().symbol
                  : phonemeService.selectedExampleWord().word
              }})
            </span>
          }
        </button>

        <!-- Right: Focus, 0.5x, Loop, Pronunciation Check & Advanced Toggle -->
        <div class="flex items-center gap-1.5 flex-wrap">
          <!-- Focus on Sound -->
          <button
            type="button"
            (click)="audioService.toggleFocusOnPhoneme()"
            [title]="phonemeService.ui().timeline.focusOnSound"
            class="inline-flex items-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-lg text-xs font-medium border transition-all"
            [ngClass]="
              audioService.focusOnPhoneme()
                ? 'bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-500/50'
                : 'dark:bg-slate-950 bg-slate-100 dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-700 hover:border-slate-400 dark:hover:border-slate-700'
            "
          >
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
              />
            </svg>
            <span class="hidden sm:inline">{{ phonemeService.ui().timeline.focusOnSound }}</span>
          </button>

          <!-- Slow 0.5x -->
          <button
            type="button"
            (click)="audioService.toggleSlowMotion()"
            [title]="phonemeService.ui().timeline.slowMotion"
            class="inline-flex items-center gap-1 px-2.5 py-2 sm:py-1.5 rounded-lg text-xs font-mono font-semibold border transition-all"
            [ngClass]="
              audioService.isSlowMotion()
                ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-400 dark:border-amber-500/50'
                : 'dark:bg-slate-950 bg-slate-100 dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-700 hover:border-slate-400 dark:hover:border-slate-700'
            "
          >
            <span>0.5x</span>
          </button>

          <!-- Loop -->
          <button
            type="button"
            (click)="audioService.toggleLoop()"
            [title]="phonemeService.ui().timeline.loop"
            class="inline-flex items-center gap-1 px-2.5 py-2 sm:py-1.5 rounded-lg text-xs font-medium border transition-all"
            [ngClass]="
              audioService.isLooping()
                ? 'bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/50'
                : 'dark:bg-slate-950 bg-slate-100 dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-700 hover:border-slate-400 dark:hover:border-slate-700'
            "
          >
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            <span class="hidden sm:inline">{{ phonemeService.ui().timeline.loop }}</span>
          </button>

          <!-- Pronunciation Check -->
          <button
            type="button"
            (click)="phonemeService.openPracticePanel()"
            class="inline-flex items-center gap-1 px-2.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold border transition-all bg-rose-50 dark:bg-rose-500/15 border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25"
          >
            <span>{{ phonemeService.ui().practice.shortcutBtn }}</span>
          </button>

          <!-- Collapsible Advanced Timeline Details (Phases, -1f/+1f, Frame Readout) -->
          <button
            type="button"
            (click)="toggleAdvancedControls()"
            [title]="phonemeService.ui().timeline.detailsBtn"
            [attr.aria-expanded]="showAdvancedControls()"
            class="p-2 sm:p-1.5 rounded-lg border transition-all"
            [ngClass]="
              showAdvancedControls()
                ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white border-slate-300 dark:border-slate-600'
                : 'dark:bg-slate-950 bg-slate-100 dark:border-slate-800 border-slate-200 dark:text-slate-400 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            "
          >
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"
              />
            </svg>
          </button>
        </div>
      </div>

      <!-- Collapsible Advanced Row: Phases + Frame Step + Frame/Time Readout -->
      @if (showAdvancedControls()) {
        <div
          class="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]"
        >
          <div class="flex flex-wrap items-center gap-1">
            <span class="dark:text-slate-400 text-slate-500">
              {{ phonemeService.ui().timeline.phaseLabel }}
            </span>
            <button
              type="button"
              (click)="audioService.jumpToPhase('rest')"
              class="px-2 py-0.5 rounded-md font-medium transition-colors"
              [ngClass]="
                audioService.currentPhase() === 'rest'
                  ? 'bg-slate-700 text-white'
                  : 'dark:text-slate-400 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
              "
            >
              {{ phonemeService.ui().timeline.phaseRest }}
            </button>
            <span class="text-slate-400 dark:text-slate-600">→</span>
            <button
              type="button"
              (click)="audioService.jumpToPhase('target')"
              class="px-2 py-0.5 rounded-md font-semibold transition-colors"
              [ngClass]="
                audioService.currentPhase() === 'target'
                  ? 'bg-rose-50 dark:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-500/40'
                  : 'dark:text-slate-400 text-slate-500 hover:text-rose-600 dark:hover:text-rose-300'
              "
            >
              {{ phonemeService.ui().timeline.phaseTarget }} {{ phonemeService.selectedPhoneme().symbol }}
            </button>
            <span class="text-slate-400 dark:text-slate-600">→</span>
            <button
              type="button"
              (click)="audioService.jumpToPhase('release')"
              class="px-2 py-0.5 rounded-md font-medium transition-colors"
              [ngClass]="
                audioService.currentPhase() === 'release'
                  ? 'bg-indigo-50 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-500/40'
                  : 'dark:text-slate-400 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
              "
            >
              {{ phonemeService.ui().timeline.phaseRelease }}
            </button>
          </div>

          <div class="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              (click)="audioService.stepFrame(-1)"
              [title]="phonemeService.ui().timeline.stepBackTitle"
              class="px-2 py-0.5 rounded-md border dark:border-slate-800 border-slate-200 dark:bg-slate-950 bg-slate-100 dark:text-slate-300 text-slate-700 hover:border-slate-400 dark:hover:border-slate-600 font-mono"
            >
              -1f
            </button>
            <button
              type="button"
              (click)="audioService.stepFrame(1)"
              [title]="phonemeService.ui().timeline.stepForwardTitle"
              class="px-2 py-0.5 rounded-md border dark:border-slate-800 border-slate-200 dark:bg-slate-950 bg-slate-100 dark:text-slate-300 text-slate-700 hover:border-slate-400 dark:hover:border-slate-600 font-mono"
            >
              +1f
            </button>
            <span class="font-mono dark:text-slate-400 text-slate-500 pl-1">
              <strong class="dark:text-slate-200 text-slate-800">{{ audioService.currentFrame() }}</strong
              >/{{ audioService.totalFrames }} • {{ audioService.currentTime() }}s
            </span>
          </div>
        </div>
      }
    </div>
  `
})
export class TimelineControlsComponent {
  readonly audioService = inject(AudioSyncService);
  readonly phonemeService = inject(PhonemeDataService);
  readonly showAdvancedControls = signal<boolean>(false);

  toggleAdvancedControls(): void {
    this.showAdvancedControls.update((v) => !v);
  }

  onScrub(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.audioService.pause();
    this.audioService.seekToProgress(parseFloat(input.value));
  }
}
