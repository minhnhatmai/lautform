import { Injectable, signal } from '@angular/core';
import { CommunityWordRecord } from '../models/phoneme.model';
import { ExplanationLanguage } from './phoneme-data.service';

const LOCAL_WORDS_STORAGE_KEY = 'lautform_custom_words_v1';
const VIET_DIACRITICS_REGEX =
  /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;

function hasVietnameseDiacritics(text: string): boolean {
  return VIET_DIACRITICS_REGEX.test(text);
}

export interface AddWordInput {
  phonemeId: string;
  word: string;
  ipa: string;
  meaning: string;
  lang: ExplanationLanguage;
  highlightedGrapheme: string;
  contributorName: string;
}

@Injectable({
  providedIn: 'root'
})
export class CommunityWordsService {
  /** Approved public words loaded from Cloudflare D1 */
  readonly approvedWords = signal<CommunityWordRecord[]>([]);

  /** Submitter's own personal/pending words stored in localStorage */
  readonly personalWords = signal<CommunityWordRecord[]>(this.loadPersonalWords());

  readonly isLoadingApproved = signal<boolean>(false);

  private readonly attemptedTranslationKeys = new Set<string>();

  constructor() {
    void this.refreshApprovedWords();
  }

  async refreshApprovedWords(): Promise<void> {
    if (typeof fetch === 'undefined') {
      return;
    }
    this.isLoadingApproved.set(true);
    try {
      const res = await fetch('/api/words');
      if (!res.ok) return;
      const data = (await res.json()) as {
        cloudEnabled?: boolean;
        words?: CommunityWordRecord[];
      };
      if (Array.isArray(data.words)) {
        this.approvedWords.set(data.words);

        // Xóa các bản Pending/Local cũ khỏi localStorage khi từ đã được Admin duyệt lên danh sách cộng đồng
        const approvedIds = new Set(data.words.map((w) => w.id));
        const approvedKeys = new Set(
          data.words.map((w) => `${w.phonemeId}:${w.word.trim().toLowerCase()}`)
        );
        const currentPersonal = this.personalWords();
        const pruned = currentPersonal.filter(
          (p) =>
            !approvedIds.has(p.id) &&
            !approvedKeys.has(`${p.phonemeId}:${p.word.trim().toLowerCase()}`)
        );
        if (pruned.length !== currentPersonal.length) {
          this.personalWords.set(pruned);
          this.savePersonalWords(pruned);
        }
      }
    } catch {
      // Static local mode without Pages Functions — keep personal localStorage words cleanly
    } finally {
      this.isLoadingApproved.set(false);
    }
  }

  async addWord(
    input: AddWordInput
  ): Promise<{ ok: boolean; cloudSubmitted: boolean; error?: string }> {
    const cleanWord = input.word.trim();
    const cleanMeaning = input.meaning.trim();
    if (!cleanWord || cleanWord.length > 40 || !cleanMeaning || cleanMeaning.length > 120) {
      return { ok: false, cloudSubmitted: false, error: 'validation' };
    }

    const fallbackId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    let savedRecord: CommunityWordRecord = {
      id: fallbackId,
      phonemeId: input.phonemeId,
      word: cleanWord,
      ipa: input.ipa.trim(),
      meaningVi: input.lang === 'vi' ? cleanMeaning : '',
      meaningDe: input.lang === 'de' ? cleanMeaning : '',
      meaningEn: input.lang === 'en' ? cleanMeaning : '',
      highlightedGrapheme: input.highlightedGrapheme.trim(),
      contributorName: input.contributorName.trim() || 'Community',
      status: 'local',
      createdAt: new Date().toISOString()
    };

    let cloudSubmitted = false;
    if (typeof fetch !== 'undefined') {
      try {
        const res = await fetch('/api/words', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            phonemeId: input.phonemeId,
            word: cleanWord,
            ipa: input.ipa.trim(),
            meaning: cleanMeaning,
            lang: input.lang,
            highlightedGrapheme: input.highlightedGrapheme.trim(),
            contributorName: input.contributorName.trim() || 'Community'
          })
        });
        if (res.ok) {
          const data = (await res.json()) as {
            cloudEnabled?: boolean;
            status?: CommunityWordRecord['status'];
            word?: CommunityWordRecord;
          };
          if (data.word) {
            savedRecord = data.word;
          }
          cloudSubmitted = Boolean(data.cloudEnabled);
        }
      } catch {
        // Offline / local ng serve fallback
      }
    }

    const updated = [
      savedRecord,
      ...this.personalWords().filter(
        (w) => !(w.phonemeId === savedRecord.phonemeId && w.word.toLowerCase() === cleanWord.toLowerCase())
      )
    ];
    this.personalWords.set(updated);
    this.savePersonalWords(updated);

    return { ok: true, cloudSubmitted };
  }

  removePersonalWord(id: string): void {
    const updated = this.personalWords().filter((w) => w.id !== id);
    this.personalWords.set(updated);
    this.savePersonalWords(updated);
  }

  async ensureTranslationsForRecords(
    records: CommunityWordRecord[],
    targetLang: ExplanationLanguage
  ): Promise<void> {
    if (typeof fetch === 'undefined' || records.length === 0) {
      return;
    }

    const candidates = records.filter((r) => {
      const currentTargetMeaning =
        targetLang === 'vi'
          ? r.meaningVi
          : targetLang === 'de'
            ? r.meaningDe
            : r.meaningEn;

      const needsTargetTranslation =
        !currentTargetMeaning ||
        (targetLang !== 'vi' && hasVietnameseDiacritics(currentTargetMeaning)) ||
        Boolean(
          r.meaningVi &&
            r.meaningEn &&
            r.meaningVi.trim().toLowerCase() === r.meaningEn.trim().toLowerCase()
        );

      if (!needsTargetTranslation) {
        return false;
      }
      const key = `${r.id}:${targetLang}`;
      if (this.attemptedTranslationKeys.has(key)) {
        return false;
      }
      return Boolean(r.meaningVi || r.meaningEn || r.meaningDe);
    });

    if (candidates.length === 0) {
      return;
    }

    for (const r of candidates) {
      this.attemptedTranslationKeys.add(`${r.id}:${targetLang}`);
    }

    const updates = new Map<
      string,
      { meaningVi?: string; meaningDe?: string; meaningEn?: string }
    >();

    await Promise.all(
      candidates.map(async (r) => {
        const sourceMeaning = r.meaningVi || r.meaningEn || r.meaningDe;
        if (!sourceMeaning) {
          return;
        }
        const from = hasVietnameseDiacritics(sourceMeaning) ? 'vi' : 'auto';
        try {
          const url =
            `/api/translate?word=${encodeURIComponent(r.word)}` +
            `&meaning=${encodeURIComponent(sourceMeaning)}` +
            `&from=${encodeURIComponent(from)}` +
            `&id=${encodeURIComponent(r.id)}`;
          const res = await fetch(url);
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (!res.ok || !contentType.includes('application/json')) {
            return;
          }
          const data = (await res.json()) as {
            meaningVi?: string;
            meaningDe?: string;
            meaningEn?: string;
          };
          if (data.meaningVi || data.meaningDe || data.meaningEn) {
            updates.set(r.id, data);
          }
        } catch {
          // Offline / local dev mode fallback
        }
      })
    );

    if (updates.size === 0) {
      return;
    }

    let personalChanged = false;
    const nextPersonal = this.personalWords().map((r) => {
      const tr = updates.get(r.id);
      if (!tr) return r;
      personalChanged = true;
      return {
        ...r,
        meaningVi: tr.meaningVi || r.meaningVi || '',
        meaningDe: tr.meaningDe || r.meaningDe || '',
        meaningEn: tr.meaningEn || r.meaningEn || ''
      };
    });
    if (personalChanged) {
      this.personalWords.set(nextPersonal);
      this.savePersonalWords(nextPersonal);
    }

    let approvedChanged = false;
    const nextApproved = this.approvedWords().map((r) => {
      const tr = updates.get(r.id);
      if (!tr) return r;
      approvedChanged = true;
      return {
        ...r,
        meaningVi: tr.meaningVi || r.meaningVi || '',
        meaningDe: tr.meaningDe || r.meaningDe || '',
        meaningEn: tr.meaningEn || r.meaningEn || ''
      };
    });
    if (approvedChanged) {
      this.approvedWords.set(nextApproved);
    }
  }

  async fetchAdminWords(
    token: string,
    status: 'pending' | 'approved' | 'rejected' | 'all'
  ): Promise<{ ok: boolean; statusCode: number; words: CommunityWordRecord[] }> {
    try {
      const res = await fetch(`/api/admin/words?status=${encodeURIComponent(status)}`, {
        headers: { authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        return { ok: false, statusCode: res.status, words: [] };
      }
      const data = (await res.json()) as { words?: CommunityWordRecord[] };
      return { ok: true, statusCode: 200, words: data.words ?? [] };
    } catch {
      return { ok: false, statusCode: 0, words: [] };
    }
  }

  async moderateWord(
    token: string,
    id: string,
    status: 'approved' | 'rejected'
  ): Promise<boolean> {
    try {
      const res = await fetch('/api/admin/words', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ id, status })
      });
      if (res.ok) {
        await this.refreshApprovedWords();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async deleteAdminWord(token: string, id: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/admin/words?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        await this.refreshApprovedWords();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  private loadPersonalWords(): CommunityWordRecord[] {
    if (typeof window === 'undefined') {
      return [];
    }
    try {
      const raw = window.localStorage.getItem(LOCAL_WORDS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as CommunityWordRecord[]) : [];
    } catch {
      return [];
    }
  }

  private savePersonalWords(words: CommunityWordRecord[]): void {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      window.localStorage.setItem(LOCAL_WORDS_STORAGE_KEY, JSON.stringify(words));
    } catch {
      // Ignore quota/storage errors
    }
  }
}
