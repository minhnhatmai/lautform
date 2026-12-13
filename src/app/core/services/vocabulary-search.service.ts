import { Injectable, inject, signal } from '@angular/core';
import { ExampleWord, GermanPhoneme } from '../models/phoneme.model';
import { AudioSyncService } from './audio-sync.service';
import { PhonemeDataService } from './phoneme-data.service';

export interface DictionaryEntry {
  query: string;
  germanWord: string;
  article: string;
  ipa: string;
  partOfSpeech: string;
  meaningVi: string;
  meaningEn: string;
  meaningDe: string;
  audioUrl: string;
}

export interface LocalWordMatch {
  phoneme: GermanPhoneme;
  word: ExampleWord;
}

const HISTORY_STORAGE_KEY = 'lautform_dict_history_v1';
const MAX_HISTORY_ITEMS = 6;

@Injectable({
  providedIn: 'root'
})
export class VocabularySearchService {
  private readonly phonemeData = inject(PhonemeDataService);
  private readonly audioService = inject(AudioSyncService);

  readonly recentHistory = signal<DictionaryEntry[]>(this.loadHistory());
  private readonly cache = new Map<string, DictionaryEntry>();

  searchLocal(query: string): LocalWordMatch[] {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [];
    }

    const matches: LocalWordMatch[] = [];
    const seenWords = new Set<string>();

    for (const phoneme of this.phonemeData.allPhonemes()) {
      for (const word of phoneme.exampleWords) {
        const key = word.word.toLowerCase();
        if (seenWords.has(key)) continue;

        if (
          key.includes(q) ||
          word.meaning.toLowerCase().includes(q) ||
          word.ipa.toLowerCase().includes(q)
        ) {
          seenWords.add(key);
          matches.push({ phoneme, word });
          if (matches.length >= 6) {
            return matches;
          }
        }
      }
    }

    return matches;
  }

  async lookup(query: string): Promise<DictionaryEntry | null> {
    const clean = query.trim();
    if (!clean || clean.length > 64 || typeof fetch === 'undefined') {
      return null;
    }

    const cacheKey = clean;
    const cached = this.cache.get(cacheKey);
    if (cached && !this.isStaleUntranslated(cached)) {
      if (cached.audioUrl) {
        this.audioService.preloadExternalAudio(cached.audioUrl);
      }
      this.pushHistory(cached);
      return cached;
    }

    const lang = this.phonemeData.explanationLanguage();
    try {
      const res = await fetch(
        `/api/dictionary?q=${encodeURIComponent(clean)}&lang=${encodeURIComponent(lang)}&v=5`
      );
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !contentType.includes('application/json')) {
        return null;
      }
      const entry = (await res.json()) as DictionaryEntry;
      if (!entry || !entry.germanWord) {
        return null;
      }

      this.cache.set(cacheKey, entry);
      if (entry.audioUrl) {
        this.audioService.preloadExternalAudio(entry.audioUrl);
      }
      this.pushHistory(entry);
      return entry;
    } catch {
      return null;
    }
  }

  recordHistory(entry: DictionaryEntry): void {
    this.pushHistory(entry);
  }

  isStaleUntranslated(entry: DictionaryEntry): boolean {
    const word = entry.germanWord?.trim().toLowerCase() ?? '';
    if (!word) {
      return true;
    }
    const vi = entry.meaningVi?.trim().toLowerCase() ?? '';
    const en = entry.meaningEn?.trim().toLowerCase() ?? '';
    const viMissingOrEcho = !vi || vi === word;
    const enMissingOrEcho = !en || en === word;
    return viMissingOrEcho && enMissingOrEcho;
  }

  clearHistory(): void {
    this.recentHistory.set([]);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(HISTORY_STORAGE_KEY);
      } catch {
        // Ignore storage error
      }
    }
  }

  extractMatchingPhonemes(ipa: string, germanWord: string): GermanPhoneme[] {
    const all = this.phonemeData.allPhonemes();
    const cleanIpa = ipa.replace(/[\[\]\/ˈˌ.\s]/g, '');

    if (cleanIpa) {
      const normalized = all
        .map((p) => ({
          phoneme: p,
          sym: p.symbol.replace(/^\/|\/$/g, '')
        }))
        .filter((x) => x.sym.length > 0)
        .sort((a, b) => b.sym.length - a.sym.length);

      const found: GermanPhoneme[] = [];
      const seenIds = new Set<string>();
      let idx = 0;

      while (idx < cleanIpa.length && found.length < 8) {
        let matched = false;
        for (const item of normalized) {
          if (cleanIpa.startsWith(item.sym, idx)) {
            if (!seenIds.has(item.phoneme.id)) {
              seenIds.add(item.phoneme.id);
              found.push(item.phoneme);
            }
            idx += item.sym.length;
            matched = true;
            break;
          }
        }
        if (!matched) {
          idx += 1;
        }
      }

      if (found.length > 0) {
        return found;
      }
    }

    // Fallback theo chính tả tiếng Đức nếu chưa có chuỗi IPA
    const lowerWord = germanWord.toLowerCase();
    const graphemeRules: Array<[string, string]> = [
      ['sch', 'sch_voiceless'],
      ['tsch', 'tsch_affricate'],
      ['pf', 'pf_affricate'],
      ['ch', 'ch_ich'],
      ['eu', 'oy_diphthong'],
      ['äu', 'oy_diphthong'],
      ['ei', 'ai_diphthong'],
      ['au', 'au_diphthong'],
      ['ü', 'ue_long'],
      ['ö', 'oe_long'],
      ['ä', 'ae_long'],
      ['ng', 'ng_nasal'],
      ['z', 'ts_affricate'],
      ['r', 'r_uvular']
    ];

    const fallback: GermanPhoneme[] = [];
    const seenFallback = new Set<string>();
    for (const [token, phonemeId] of graphemeRules) {
      if (lowerWord.includes(token) && !seenFallback.has(phonemeId)) {
        const hit = all.find((p) => p.id === phonemeId);
        if (hit) {
          seenFallback.add(phonemeId);
          fallback.push(hit);
          if (fallback.length >= 6) break;
        }
      }
    }
    return fallback;
  }

  private pushHistory(entry: DictionaryEntry): void {
    const key = `${entry.germanWord.trim()}|${entry.article}`;
    const next = [
      entry,
      ...this.recentHistory().filter(
        (item) => `${item.germanWord.trim()}|${item.article}` !== key
      )
    ].slice(0, MAX_HISTORY_ITEMS);
    this.recentHistory.set(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
    }
  }

  private loadHistory(): DictionaryEntry[] {
    if (typeof window === 'undefined') {
      return [];
    }
    try {
      const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? (parsed as DictionaryEntry[])
            .filter((item) => item && !this.isStaleUntranslated(item))
            .slice(0, MAX_HISTORY_ITEMS)
        : [];
    } catch {
      return [];
    }
  }
}
