import { Component, effect, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PhonemeDataService } from '../../core/services/phoneme-data.service';
import { AudioSyncService } from '../../core/services/audio-sync.service';
import { CommunityWordsService } from '../../core/services/community-words.service';
import { ExampleWord } from '../../core/models/phoneme.model';
import { PronunciationCheckComponent } from './pronunciation-check.component';

@Component({
  selector: 'app-phoneme-guide',
  standalone: true,
  imports: [CommonModule, FormsModule, PronunciationCheckComponent],
  template: `
    <aside
      class="flex flex-col dark:bg-slate-900/75 bg-white p-3.5 sm:p-4 space-y-3.5 select-none"
      [ngClass]="
        naturalHeight()
          ? 'h-auto'
          : 'h-full border-l dark:border-slate-800/80 border-slate-200 overflow-y-auto'
      "
    >
      <!-- 1. Compact Phoneme Identity Header Card -->
      <div
        class="p-3.5 rounded-2xl bg-gradient-to-br from-white via-rose-50/50 to-pink-50/40 dark:from-slate-900 dark:via-slate-900 dark:to-rose-950/40 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2.5"
      >
        <div class="flex items-start justify-between gap-2.5">
          <div class="flex items-center gap-3 min-w-0">
            <div
              class="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/40 flex items-center justify-center font-mono text-xl font-bold text-rose-600 dark:text-rose-400 shadow-inner shrink-0"
            >
              {{ phonemeService.selectedPhoneme().symbol }}
            </div>
            <div class="min-w-0">
              <span
                class="inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 mb-1"
              >
                {{ phonemeService.ui().guide.spellingBadge }}
                {{ phonemeService.selectedPhoneme().graphemes }}
              </span>
              <h2
                class="text-sm font-bold text-slate-900 dark:text-white leading-snug"
                [title]="phonemeService.selectedPhoneme().ipaTechnicalName"
              >
                {{ phonemeService.selectedPhoneme().subCategory }}
              </h2>
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              (click)="phonemeService.togglePhonemeLearned(phonemeService.selectedPhoneme().id)"
              class="p-2 rounded-xl border transition-all"
              [ngClass]="
                phonemeService.isPhonemeLearned(phonemeService.selectedPhoneme().id)
                  ? 'bg-emerald-50 dark:bg-emerald-600/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              "
              [title]="
                phonemeService.isPhonemeLearned(phonemeService.selectedPhoneme().id)
                  ? phonemeService.ui().guide.markedLearnedTitle
                  : phonemeService.ui().guide.markLearnedTitle
              "
              [attr.aria-pressed]="phonemeService.isPhonemeLearned(phonemeService.selectedPhoneme().id)"
            >
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.25">
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </button>

            <button
              type="button"
              (click)="onSharePhoneme()"
              class="p-2 rounded-xl border transition-all"
              [ngClass]="
                shareCopied()
                  ? 'bg-emerald-50 dark:bg-emerald-600/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              "
              [title]="
                shareCopied()
                  ? phonemeService.ui().community.shareCopied
                  : phonemeService.ui().community.shareBtn
              "
            >
              @if (shareCopied()) {
                <svg class="w-4 h-4 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              } @else {
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
                  />
                </svg>
              }
            </button>

            <button
              type="button"
              (click)="audioService.playIsolatedPhoneme()"
              class="p-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white shadow-md shadow-rose-600/25 transition-all"
              [title]="phonemeService.ui().guide.listenTitle"
            >
              <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                <path
                  d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"
                />
              </svg>
            </button>
          </div>
        </div>

        <!-- Compact 1-Line Comparison Toggle Row + Collapsible Insight Note -->
        <div
          class="p-2 rounded-xl bg-amber-50/70 dark:bg-slate-950/80 border border-amber-200/80 dark:border-slate-800/90 text-xs space-y-1.5"
        >
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              (click)="toggleCompareNote()"
              class="flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-semibold min-w-0 text-left"
            >
              <span class="truncate">
                {{ phonemeService.ui().guide.compareHeader }}
                {{ phonemeService.activeComparisonSymbol() }}
              </span>
              <svg
                class="w-3.5 h-3.5 shrink-0 transition-transform duration-150"
                [class.rotate-180]="showCompareNote() || phonemeService.showComparison()"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="2"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            <button
              type="button"
              (click)="phonemeService.toggleComparison()"
              class="text-[11px] px-2 py-0.5 rounded font-medium transition-colors shrink-0"
              [ngClass]="
                phonemeService.showComparison()
                  ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40'
                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-transparent text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              "
            >
              {{
                phonemeService.showComparison()
                  ? phonemeService.ui().guide.compareActiveBtn
                  : phonemeService.ui().guide.compareInactiveBtn
              }}
            </button>
          </div>

          @if (showCompareNote() || phonemeService.showComparison()) {
            <p class="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed pt-1 border-t border-amber-200/60 dark:border-slate-800/80">
              {{ phonemeService.selectedPhoneme().comparisonNote }}
            </p>
          }
        </div>
      </div>

      <!-- Clean 3-Tab Segmented Bar -->
      <div
        class="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950/90 border border-slate-200 dark:border-slate-800 shrink-0"
        role="tablist"
      >
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="activeTab() === 'words'"
          (click)="activeTab.set('words')"
          class="px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all truncate"
          [ngClass]="
            activeTab() === 'words'
              ? 'bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          "
        >
          {{ phonemeService.ui().guide.tabWords }}
        </button>

        <button
          type="button"
          role="tab"
          [attr.aria-selected]="activeTab() === 'steps'"
          (click)="activeTab.set('steps')"
          class="px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all truncate"
          [ngClass]="
            activeTab() === 'steps'
              ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          "
        >
          {{ phonemeService.ui().guide.tabSteps }}
        </button>

        <button
          type="button"
          role="tab"
          [attr.aria-selected]="activeTab() === 'mistakes'"
          (click)="activeTab.set('mistakes')"
          class="px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all truncate"
          [ngClass]="
            activeTab() === 'mistakes'
              ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          "
        >
          {{ phonemeService.ui().guide.tabMistakes }}
        </button>
      </div>

      @if (activeTab() === 'words') {
        <!-- Pronunciation Verification & Correction Studio -->
        <app-pronunciation-check />

        <!-- Example Words -->
        <section class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-xs font-bold uppercase tracking-wider dark:text-slate-200 text-slate-800 flex items-center gap-1.5 min-w-0">
              <span class="w-1.5 h-3.5 rounded-full bg-rose-500 shrink-0"></span>
              <span class="truncate">{{ phonemeService.ui().guide.tabWords }}</span>
            </h3>

            <button
              type="button"
              (click)="toggleAddWordForm()"
              class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors shrink-0"
              [ngClass]="
                isAddWordOpen()
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30 hover:bg-rose-100 dark:hover:bg-rose-500/25'
              "
            >
              {{ phonemeService.ui().addWord.addBtn }}
            </button>
          </div>

        @if (addWordNotice(); as notice) {
          <div
            class="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-500/40 text-[11px] text-emerald-800 dark:text-emerald-200"
          >
            {{ notice }}
          </div>
        }

        @if (isAddWordOpen()) {
          <form
            (ngSubmit)="onSubmitWord()"
            class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 space-y-2.5"
          >
            <div class="text-xs font-bold text-slate-900 dark:text-white">
              {{ phonemeService.ui().addWord.formTitle }} ({{ phonemeService.selectedPhoneme().symbol }})
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label
                  for="add-word-input"
                  class="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                >
                  {{ phonemeService.ui().addWord.wordLabel }}
                </label>
                <input
                  id="add-word-input"
                  name="addWord"
                  type="text"
                  maxlength="40"
                  [(ngModel)]="newWord"
                  [placeholder]="phonemeService.ui().addWord.wordPlaceholder"
                  class="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div>
                <label
                  for="add-word-ipa"
                  class="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                >
                  {{ phonemeService.ui().addWord.ipaLabel }}
                </label>
                <input
                  id="add-word-ipa"
                  name="addWordIpa"
                  type="text"
                  maxlength="50"
                  [(ngModel)]="newIpa"
                  [placeholder]="phonemeService.ui().addWord.ipaPlaceholder"
                  class="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
                />
              </div>
            </div>

            <div>
              <label
                for="add-word-meaning"
                class="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
              >
                {{ phonemeService.ui().addWord.meaningLabel }}
              </label>
              <input
                id="add-word-meaning"
                name="addWordMeaning"
                type="text"
                maxlength="120"
                [(ngModel)]="newMeaning"
                [placeholder]="phonemeService.ui().addWord.meaningPlaceholder"
                class="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
              />
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label
                  for="add-word-grapheme"
                  class="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                >
                  {{ phonemeService.ui().addWord.graphemeLabel }}
                </label>
                <input
                  id="add-word-grapheme"
                  name="addWordGrapheme"
                  type="text"
                  maxlength="10"
                  [(ngModel)]="newGrapheme"
                  class="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div>
                <label
                  for="add-word-contributor"
                  class="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                >
                  {{ phonemeService.ui().addWord.contributorLabel }}
                </label>
                <input
                  id="add-word-contributor"
                  name="addWordContributor"
                  type="text"
                  maxlength="30"
                  [(ngModel)]="newContributor"
                  class="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
                />
              </div>
            </div>

            @if (addWordError(); as formErr) {
              <div class="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                {{ formErr }}
              </div>
            }

            <div class="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                (click)="isAddWordOpen.set(false)"
                class="px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              >
                {{ phonemeService.ui().addWord.cancelBtn }}
              </button>
              <button
                type="submit"
                [disabled]="isSubmittingWord()"
                class="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-50"
              >
                {{ phonemeService.ui().addWord.submitBtn }}
              </button>
            </div>
          </form>
        }

        <div class="grid grid-cols-1 gap-2">
          @for (word of phonemeService.selectedPhoneme().exampleWords; track word.id ?? word.word) {
            <button
              type="button"
              (click)="onPlayWord(word)"
              class="flex items-center justify-between gap-2 p-3 rounded-xl border text-left transition-all group"
              [ngClass]="
                isWordSelected(word)
                  ? 'dark:bg-rose-500/15 bg-rose-50 border-rose-500/60 shadow-sm'
                  : 'dark:bg-slate-950/60 bg-slate-50 dark:border-slate-800/80 border-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
              "
            >
              <div class="flex items-center gap-3 min-w-0">
                <div
                  class="w-8 h-8 rounded-lg flex items-center justify-center transition-colors shrink-0"
                  [ngClass]="
                    isWordSelected(word)
                      ? 'bg-rose-600 text-white'
                      : 'dark:bg-slate-800 bg-slate-200 dark:text-slate-300 text-slate-700 group-hover:bg-rose-500 group-hover:text-white'
                  "
                >
                  <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </div>

                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-bold text-sm dark:text-white text-slate-900">
                      {{ word.word }}
                    </span>
                    <span class="font-mono text-xs text-rose-600 dark:text-rose-400 font-semibold">
                      {{ word.ipa }}
                    </span>
                    @if (word.source === 'community') {
                      <span
                        class="text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-500/30"
                      >
                        {{ phonemeService.ui().addWord.communityBadge }}
                      </span>
                    } @else if (word.source === 'personal') {
                      <span
                        class="text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30"
                      >
                        {{
                          word.moderationStatus === 'pending'
                            ? phonemeService.ui().addWord.pendingBadge
                            : phonemeService.ui().addWord.yoursBadge
                        }}
                      </span>
                    }
                  </div>
                  <div class="text-xs dark:text-slate-400 text-slate-600 truncate">
                    {{ word.meaning }}
                  </div>
                </div>
              </div>

              @if (word.source === 'personal' && word.id) {
                <div class="flex items-center gap-1.5 shrink-0">
                  <span
                    role="button"
                    tabindex="0"
                    (click)="onDeletePersonalWord($event, word.id)"
                    (keydown.enter)="onDeletePersonalWord($event, word.id)"
                    [title]="phonemeService.ui().addWord.deleteTitle"
                    class="w-6 h-6 rounded-md inline-flex items-center justify-center text-[11px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors"
                  >
                    ✕
                  </span>
                </div>
              }
            </button>
          }
        </div>
      </section>
      }

      @if (activeTab() === 'steps') {
      <!-- 3. Step-by-Step Articulation Guide -->
      <section class="space-y-2.5">
        <h3 class="text-xs font-bold uppercase tracking-wider dark:text-slate-200 text-slate-800 flex items-center gap-1.5">
          <span class="w-1.5 h-3.5 rounded-full bg-emerald-500"></span>
          {{ phonemeService.ui().guide.stepsTitle }}
        </h3>

        <div class="space-y-2">
          @for (
            step of phonemeService.selectedPhoneme().articulationSteps;
            track $index;
            let idx = $index
          ) {
            <div
              class="p-3 rounded-xl dark:bg-slate-950/70 bg-slate-50 border dark:border-slate-800/80 border-slate-200 flex items-start gap-2.5"
            >
              <span
                class="w-5 h-5 rounded-full bg-emerald-100 dark:bg-emerald-500/20 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5"
              >
                {{ idx + 1 }}
              </span>
              <p class="text-xs dark:text-slate-300 text-slate-700 leading-relaxed">
                {{ step }}
              </p>
            </div>
          }
        </div>
      </section>
      }

      @if (activeTab() === 'mistakes') {
      <!-- 4. Common Mistakes & Correction Tips -->
      <section class="space-y-2.5 pb-2">
        <h3 class="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
          <span class="w-1.5 h-3.5 rounded-full bg-amber-500 dark:bg-amber-400"></span>
          {{ phonemeService.ui().guide.mistakesTitle }}
        </h3>

        <div class="space-y-3">
          @for (
            mistake of phonemeService.selectedPhoneme().vietnameseMistakes;
            track mistake.confusedWith
          ) {
            <div
              class="p-3.5 rounded-2xl dark:bg-amber-950/15 bg-amber-50/70 border border-amber-500/30 space-y-2"
            >
              <div class="flex items-start gap-2">
                <span class="text-amber-500 dark:text-amber-400 font-bold text-sm leading-none mt-0.5">⚠</span>
                <div>
                  <div class="text-xs font-bold dark:text-amber-300 text-amber-900">
                    {{ phonemeService.ui().guide.confusedWithPrefix }}
                    {{ mistake.confusedWith }}
                  </div>
                  <p class="text-xs dark:text-slate-300 text-slate-700 mt-1 leading-relaxed">
                    {{ mistake.mistakeDescription }}
                  </p>
                </div>
              </div>

              <!-- Correction Tip Box -->
              <div
                class="p-2.5 rounded-xl dark:bg-emerald-950/30 bg-emerald-50 border border-emerald-500/30 flex items-start gap-2"
              >
                <span class="text-emerald-600 dark:text-emerald-400 text-xs font-bold shrink-0 mt-0.5">
                  {{ phonemeService.ui().guide.tipPrefix }}
                </span>
                <p class="text-xs dark:text-emerald-200 text-emerald-900 leading-relaxed">
                  {{ mistake.correctionTip }}
                </p>
              </div>
            </div>
          }
        </div>
      </section>
      }
    </aside>
  `
})
export class PhonemeGuideComponent {
  readonly phonemeService = inject(PhonemeDataService);
  readonly audioService = inject(AudioSyncService);
  readonly communityWords = inject(CommunityWordsService);
  readonly naturalHeight = input<boolean>(false);
  readonly shareCopied = signal<boolean>(false);

  readonly isAddWordOpen = signal<boolean>(false);
  readonly isSubmittingWord = signal<boolean>(false);
  readonly addWordError = signal<string | null>(null);
  readonly addWordNotice = signal<string | null>(null);
  readonly activeTab = signal<'words' | 'steps' | 'mistakes'>('words');
  readonly showCompareNote = signal<boolean>(false);

  constructor() {
    effect(
      () => {
        if (this.phonemeService.isPracticePanelOpen()) {
          this.activeTab.set('words');
        }
      },
      { allowSignalWrites: true }
    );
  }

  newWord = '';
  newIpa = '';
  newMeaning = '';
  newGrapheme = '';
  newContributor = '';

  toggleCompareNote(): void {
    this.showCompareNote.update((v) => !v);
  }

  toggleAddWordForm(): void {
    this.isAddWordOpen.update((v) => !v);
    this.addWordError.set(null);
  }

  async onSubmitWord(): Promise<void> {
    this.addWordError.set(null);
    this.addWordNotice.set(null);
    this.isSubmittingWord.set(true);
    try {
      const res = await this.communityWords.addWord({
        phonemeId: this.phonemeService.selectedPhoneme().id,
        word: this.newWord,
        ipa: this.newIpa,
        meaning: this.newMeaning,
        lang: this.phonemeService.explanationLanguage(),
        highlightedGrapheme: this.newGrapheme,
        contributorName: this.newContributor
      });
      if (!res.ok) {
        this.addWordError.set(this.phonemeService.ui().addWord.validationError);
        return;
      }
      this.newWord = '';
      this.newIpa = '';
      this.newMeaning = '';
      this.newGrapheme = '';
      this.isAddWordOpen.set(false);
      this.addWordNotice.set(
        res.cloudSubmitted
          ? this.phonemeService.ui().addWord.addedCloudNotice
          : this.phonemeService.ui().addWord.addedLocalNotice
      );
      setTimeout(() => this.addWordNotice.set(null), 5000);
    } finally {
      this.isSubmittingWord.set(false);
    }
  }

  onDeletePersonalWord(event: Event, id: string): void {
    event.stopPropagation();
    this.communityWords.removePersonalWord(id);
  }

  isWordSelected(word: ExampleWord): boolean {
    return this.phonemeService.selectedExampleWord().word === word.word;
  }

  onPlayWord(word: ExampleWord): void {
    this.audioService.focusOnPhoneme.set(false);
    this.audioService.play(word);
  }

  async onSharePhoneme(): Promise<void> {
    const ok = await this.phonemeService.copyShareableUrl();
    if (ok) {
      this.shareCopied.set(true);
      setTimeout(() => this.shareCopied.set(false), 2000);
    }
  }
}
