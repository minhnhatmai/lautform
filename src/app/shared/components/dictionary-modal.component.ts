import {
  Component,
  ElementRef,
  HostListener,
  ViewChild,
  computed,
  effect,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PhonemeDataService } from '../../core/services/phoneme-data.service';
import { AudioSyncService } from '../../core/services/audio-sync.service';
import {
  DictionaryEntry,
  LocalWordMatch,
  VocabularySearchService
} from '../../core/services/vocabulary-search.service';
import { GermanPhoneme } from '../../core/models/phoneme.model';

@Component({
  selector: 'app-dictionary-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (phonemeService.isDictionaryModalOpen()) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm select-none"
        (click)="onBackdropClick($event)"
      >
        <div
          class="w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl dark:bg-slate-900 bg-white border dark:border-slate-700/80 border-slate-200 shadow-2xl p-4 sm:p-5 space-y-4"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="phonemeService.ui().dictionary.modalTitle"
        >
          <!-- Header -->
          <div class="flex items-start justify-between gap-3 border-b dark:border-slate-800 border-slate-200 pb-3">
            <div class="flex items-center gap-2.5 min-w-0">
              <div
                class="w-9 h-9 rounded-xl bg-gradient-to-br from-rose-500 via-pink-600 to-indigo-600 flex items-center justify-center text-white shadow-md shrink-0"
              >
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
              </div>
              <div class="min-w-0">
                <h2 class="text-sm sm:text-base font-bold dark:text-white text-slate-900 truncate">
                  {{ phonemeService.ui().dictionary.modalTitle }}
                </h2>
                <p class="text-[11px] dark:text-slate-400 text-slate-600 truncate">
                  {{ phonemeService.ui().dictionary.modalSubtitle }}
                </p>
              </div>
            </div>

            <button
              type="button"
              (click)="close()"
              class="p-1.5 rounded-lg dark:text-slate-400 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white transition-colors shrink-0"
              [title]="phonemeService.ui().community.closeBtn"
            >
              ✕
            </button>
          </div>

          <!-- Search Input Form -->
          <form (ngSubmit)="onSubmitSearch()" class="flex items-center gap-2">
            <div class="relative flex-1 min-w-0">
              <input
                #searchInput
                id="dictionary-search-input"
                name="dictionaryQuery"
                type="text"
                maxlength="64"
                [ngModel]="query()"
                (ngModelChange)="onQueryChange($event)"
                [placeholder]="phonemeService.ui().dictionary.placeholder"
                [attr.aria-label]="phonemeService.ui().dictionary.placeholder"
                class="w-full pl-3.5 pr-8 py-2.5 rounded-xl text-xs sm:text-sm dark:bg-slate-950 bg-slate-50 border dark:border-slate-700 border-slate-200 dark:text-slate-100 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-500"
              />
              @if (query()) {
                <button
                  type="button"
                  (click)="clearSearch()"
                  class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 text-xs p-0.5"
                >
                  ✕
                </button>
              }
            </div>

            <button
              type="submit"
              [disabled]="isSearching() || !query().trim()"
              class="px-4 py-2.5 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 shadow-sm transition-colors shrink-0"
            >
              {{ phonemeService.ui().dictionary.searchBtn }}
            </button>
          </form>

          <!-- Recent History Pills (Shown when idle or below when available) -->
          @if (vocabularySearch.recentHistory().length > 0 && !query().trim() && !resultEntry()) {
            <div class="space-y-2">
              <div class="flex items-center justify-between text-[11px]">
                <span class="font-semibold uppercase tracking-wider dark:text-slate-400 text-slate-500">
                  {{ phonemeService.ui().dictionary.recentTitle }}
                </span>
                <button
                  type="button"
                  (click)="vocabularySearch.clearHistory()"
                  class="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 font-medium"
                >
                  {{ phonemeService.ui().dictionary.clearHistoryBtn }}
                </button>
              </div>
              <div class="flex flex-wrap gap-1.5">
                @for (item of vocabularySearch.recentHistory(); track item.germanWord) {
                  <button
                    type="button"
                    (click)="selectHistoryItem(item)"
                    class="px-2.5 py-1.5 rounded-xl text-xs border dark:border-slate-800 border-slate-200 dark:bg-slate-950/70 bg-slate-50 hover:border-rose-400 dark:hover:border-rose-500/60 transition-colors flex items-center gap-1.5"
                  >
                    @if (item.article) {
                      <span class="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {{ item.article }}
                      </span>
                    }
                    <span class="font-semibold dark:text-slate-200 text-slate-800">
                      {{ item.germanWord }}
                    </span>
                    @if (primaryMeaning(item)) {
                      <span class="text-[11px] dark:text-slate-400 text-slate-500 truncate max-w-[120px]">
                        · {{ primaryMeaning(item) }}
                      </span>
                    }
                  </button>
                }
              </div>
            </div>
          } @else if (!query().trim() && !resultEntry()) {
            <p class="text-xs dark:text-slate-400 text-slate-500 text-center py-3">
              {{ phonemeService.ui().dictionary.emptyHint }}
            </p>
          }

          <!-- Loading State -->
          @if (isSearching()) {
            <div
              class="p-3 rounded-xl dark:bg-slate-950/70 bg-slate-50 border dark:border-slate-800 border-slate-200 flex items-center gap-2.5 text-xs dark:text-slate-300 text-slate-600"
            >
              <span class="w-3.5 h-3.5 rounded-full border-2 border-rose-500 border-t-transparent animate-spin shrink-0"></span>
              <span>{{ phonemeService.ui().dictionary.searchingText }}</span>
            </div>
          }

          <!-- Lookup Error Notice -->
          @if (lookupError()) {
            <div
              class="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/40 text-xs text-rose-700 dark:text-rose-300"
            >
              {{ lookupError() }}
            </div>
          }

          <!-- Live Dictionary Result Card -->
          @if (resultEntry(); as entry) {
            <div
              class="p-4 rounded-2xl dark:bg-slate-950/80 bg-gradient-to-br from-rose-50/50 via-white to-slate-50 dark:from-slate-950 dark:to-slate-900 border dark:border-slate-700/80 border-slate-200 space-y-3"
            >
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="space-y-1 min-w-0">
                  <div class="text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                    {{ phonemeService.ui().dictionary.liveResultTitle }}
                  </div>
                  <div class="flex flex-wrap items-center gap-2">
                    @if (entry.article) {
                      <span
                        class="px-2 py-0.5 rounded-md text-xs font-mono font-bold border"
                        [ngClass]="articleBadgeClasses(entry.article)"
                      >
                        {{ entry.article }}
                      </span>
                    }
                    <span class="text-lg font-bold dark:text-white text-slate-900">
                      {{ entry.germanWord }}
                    </span>
                    @if (entry.ipa) {
                      <span class="font-mono text-sm font-semibold text-rose-600 dark:text-rose-400">
                        {{ entry.ipa }}
                      </span>
                    }
                  </div>
                </div>

                <!-- Audio Buttons: Listen + 0.5x -->
                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    (click)="playEntryAudio(entry, false)"
                    class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 shadow-sm transition-colors"
                  >
                    <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    <span>{{ phonemeService.ui().dictionary.listenBtn }}</span>
                  </button>

                  <button
                    type="button"
                    (click)="playEntryAudio(entry, true)"
                    class="px-2.5 py-1.5 rounded-xl text-xs font-mono font-semibold border dark:border-slate-700 border-slate-200 dark:bg-slate-900 bg-white dark:text-slate-200 text-slate-700 hover:border-amber-400 transition-colors"
                    [title]="phonemeService.ui().timeline.slowMotion"
                  >
                    0.5x
                  </button>
                </div>
              </div>

              <!-- Active Language Meaning + Multilingual Chips -->
              <div class="space-y-2 pt-1 border-t dark:border-slate-800/80 border-slate-200/80">
                @if (primaryMeaning(entry); as mainText) {
                  <div class="text-sm font-semibold dark:text-slate-100 text-slate-800">
                    {{ mainText }}
                  </div>
                }

                <div class="flex flex-wrap gap-1.5 text-[11px]">
                  @if (entry.meaningVi) {
                    <span class="px-2 py-0.5 rounded-lg dark:bg-slate-900 bg-slate-100 dark:text-slate-300 text-slate-700 border dark:border-slate-800 border-slate-200">
                      <strong class="text-rose-600 dark:text-rose-400 font-semibold">VI:</strong>
                      {{ entry.meaningVi }}
                    </span>
                  }
                  @if (entry.meaningEn) {
                    <span class="px-2 py-0.5 rounded-lg dark:bg-slate-900 bg-slate-100 dark:text-slate-300 text-slate-700 border dark:border-slate-800 border-slate-200">
                      <strong class="text-indigo-600 dark:text-indigo-400 font-semibold">EN:</strong>
                      {{ entry.meaningEn }}
                    </span>
                  }
                  @if (entry.meaningDe) {
                    <span class="px-2 py-0.5 rounded-lg dark:bg-slate-900 bg-slate-100 dark:text-slate-300 text-slate-700 border dark:border-slate-800 border-slate-200">
                      <strong class="text-amber-600 dark:text-amber-400 font-semibold">DE:</strong>
                      {{ entry.meaningDe }}
                    </span>
                  }
                </div>
              </div>

              <!-- Clickable IPA Phoneme Jump Chips -->
              @if (matchedPhonemes().length > 0) {
                <div class="space-y-1.5 pt-2 border-t dark:border-slate-800/80 border-slate-200/80">
                  <div class="text-[11px] font-medium dark:text-slate-400 text-slate-500">
                    {{ phonemeService.ui().dictionary.phonemesInWordLabel }}
                  </div>
                  <div class="flex flex-wrap gap-1.5">
                    @for (p of matchedPhonemes(); track p.id) {
                      <button
                        type="button"
                        (click)="jumpToPhoneme(p)"
                        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs font-mono font-bold transition-all dark:bg-slate-900 bg-white dark:border-slate-700 border-slate-200 hover:border-rose-500 dark:hover:border-rose-400 dark:text-slate-100 text-slate-800 shadow-sm"
                        [title]="p.subCategory"
                      >
                        <span
                          class="w-1.5 h-1.5 rounded-full"
                          [ngClass]="p.isVoiced ? 'bg-emerald-500' : 'bg-sky-500'"
                        ></span>
                        <span>{{ p.symbol }}</span>
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          }

          <!-- Instant Local Lautform Matches -->
          @if (localMatches().length > 0) {
            <div class="space-y-2">
              <div class="text-[11px] font-bold uppercase tracking-wider dark:text-slate-400 text-slate-500">
                {{ phonemeService.ui().dictionary.localMatchesTitle }}
              </div>
              <div class="space-y-1.5">
                @for (match of localMatches(); track match.word.word + match.phoneme.id) {
                  <div
                    class="p-2.5 rounded-xl dark:bg-slate-950/60 bg-slate-50 border dark:border-slate-800 border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div class="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        (click)="playLocalMatch(match)"
                        class="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-600 hover:text-white flex items-center justify-center transition-colors shrink-0"
                        [title]="phonemeService.ui().dictionary.listenBtn"
                      >
                        <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                      </button>
                      <div class="min-w-0">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <span class="text-xs sm:text-sm font-bold dark:text-white text-slate-900">
                            {{ match.word.word }}
                          </span>
                          <span class="font-mono text-[11px] text-rose-600 dark:text-rose-400">
                            {{ match.word.ipa }}
                          </span>
                          <span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-600">
                            {{ match.phoneme.symbol }}
                          </span>
                        </div>
                        <div class="text-[11px] dark:text-slate-400 text-slate-600 truncate">
                          {{ match.word.meaning }}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      (click)="jumpToLocalMatch(match)"
                      class="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border dark:border-slate-700 border-slate-200 dark:text-slate-200 text-slate-700 hover:border-rose-400 transition-colors shrink-0"
                    >
                      {{ phonemeService.ui().dictionary.openInVisualizerBtn }}
                    </button>
                  </div>
                }
              </div>
            </div>
          }
        </div>
      </div>
    }
  `
})
export class DictionaryModalComponent {
  readonly phonemeService = inject(PhonemeDataService);
  readonly audioService = inject(AudioSyncService);
  readonly vocabularySearch = inject(VocabularySearchService);

  @ViewChild('searchInput') searchInputEl?: ElementRef<HTMLInputElement>;

  readonly query = signal<string>('');
  readonly isSearching = signal<boolean>(false);
  readonly lookupError = signal<string | null>(null);
  readonly resultEntry = signal<DictionaryEntry | null>(null);

  readonly localMatches = computed<LocalWordMatch[]>(() =>
    this.vocabularySearch.searchLocal(this.query())
  );

  readonly matchedPhonemes = computed<GermanPhoneme[]>(() => {
    const entry = this.resultEntry();
    if (!entry) return [];
    return this.vocabularySearch.extractMatchingPhonemes(entry.ipa, entry.germanWord);
  });

  constructor() {
    effect(() => {
      if (this.phonemeService.isDictionaryModalOpen()) {
        setTimeout(() => {
          this.searchInputEl?.nativeElement?.focus();
        }, 40);
      }
    });
  }

  @HostListener('document:keydown', ['$event'])
  onDocumentKeyDown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.phonemeService.toggleDictionaryModal(true);
      return;
    }
    if (event.key === 'Escape' && this.phonemeService.isDictionaryModalOpen()) {
      this.close();
    }
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.close();
    }
  }

  close(): void {
    this.phonemeService.toggleDictionaryModal(false);
  }

  onQueryChange(val: string): void {
    this.query.set(val);
    this.lookupError.set(null);
    if (!val.trim()) {
      this.resultEntry.set(null);
    }
  }

  clearSearch(): void {
    this.query.set('');
    this.lookupError.set(null);
    this.resultEntry.set(null);
    this.searchInputEl?.nativeElement?.focus();
  }

  async onSubmitSearch(): Promise<void> {
    const q = this.query().trim();
    if (!q || this.isSearching()) {
      return;
    }
    this.lookupError.set(null);
    this.isSearching.set(true);
    try {
      const res = await this.vocabularySearch.lookup(q);
      if (res) {
        this.resultEntry.set(res);
      } else {
        this.resultEntry.set(null);
        this.lookupError.set(this.phonemeService.ui().dictionary.errorText);
      }
    } finally {
      this.isSearching.set(false);
    }
  }

  selectHistoryItem(item: DictionaryEntry): void {
    this.query.set(item.germanWord);
    this.lookupError.set(null);
    if (this.vocabularySearch.isStaleUntranslated(item)) {
      void this.onSubmitSearch();
      return;
    }
    this.resultEntry.set(item);
    if (item.audioUrl) {
      this.audioService.preloadExternalAudio(item.audioUrl);
    }
  }

  playEntryAudio(entry: DictionaryEntry, slow: boolean): void {
    this.audioService.playStandaloneWord(entry.germanWord, entry.audioUrl, slow);
  }

  playLocalMatch(match: LocalWordMatch): void {
    this.audioService.playStandaloneWord(match.word.word, match.word.audioPath, false);
  }

  jumpToLocalMatch(match: LocalWordMatch): void {
    this.phonemeService.jumpToPhonemeFromDictionary(match.phoneme, match.word);
  }

  jumpToPhoneme(phoneme: GermanPhoneme): void {
    this.phonemeService.jumpToPhonemeFromDictionary(phoneme);
    this.audioService.playIsolatedPhoneme(phoneme);
  }

  primaryMeaning(entry: DictionaryEntry): string {
    const lang = this.phonemeService.explanationLanguage();
    if (lang === 'vi') return entry.meaningVi || entry.meaningEn || entry.meaningDe;
    if (lang === 'de') return entry.meaningDe || entry.meaningEn || entry.meaningVi;
    return entry.meaningEn || entry.meaningVi || entry.meaningDe;
  }

  articleBadgeClasses(article: string): string {
    if (article === 'der') {
      return 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30';
    }
    if (article === 'die') {
      return 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30';
    }
    return 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30';
  }
}
