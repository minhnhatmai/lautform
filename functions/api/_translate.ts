import { AiBindingLike } from './_types';

export type SupportedLang = 'vi' | 'de' | 'en';

export interface TranslatedMeanings {
  meaningVi: string;
  meaningDe: string;
  meaningEn: string;
}

const ALL_LANGS: SupportedLang[] = ['vi', 'de', 'en'];
const MAX_MEANING_LEN = 120;
const VIET_DIACRITICS_REGEX =
  /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
const GERMAN_UMLAUT_REGEX = /[äöüß]/i;

export function hasVietnameseDiacritics(text: string): boolean {
  return VIET_DIACRITICS_REGEX.test(text);
}

function normalizeForEchoCheck(text: string): string {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.replace(/^(der|die|das|the|a|an)\s+/i, '').trim();
}

export function isUntranslatedEcho(candidate: string, sourceWord: string): boolean {
  const cleanCandidate = normalizeForEchoCheck(candidate);
  if (!cleanCandidate) {
    return true;
  }
  const cleanSource = normalizeForEchoCheck(sourceWord);
  return Boolean(cleanSource && cleanCandidate === cleanSource);
}

function sanitizeMeaning(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, MAX_MEANING_LEN);
}

async function translateViaGoogleGtx(
  meaning: string,
  sourceLang: SupportedLang | 'auto',
  targetLang: SupportedLang
): Promise<{ text: string; detectedSource?: string }> {
  if (!meaning) {
    return { text: '' };
  }
  if (sourceLang !== 'auto' && sourceLang === targetLang) {
    return { text: meaning, detectedSource: sourceLang };
  }

  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx` +
    `&sl=${encodeURIComponent(sourceLang)}` +
    `&tl=${encodeURIComponent(targetLang)}` +
    `&dt=t&q=${encodeURIComponent(meaning)}`;

  try {
    const res = await fetch(url, {
      headers: {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      }
    });
    if (!res.ok) {
      return { text: '' };
    }
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      return { text: '' };
    }
    const joined = (data[0] as unknown[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();
    const detectedSource = typeof data[2] === 'string' ? data[2] : undefined;
    return { text: sanitizeMeaning(joined), detectedSource };
  } catch {
    return { text: '' };
  }
}

async function translateViaMyMemory(
  meaning: string,
  sourceLang: SupportedLang,
  targetLang: SupportedLang
): Promise<string> {
  if (!meaning || sourceLang === targetLang) {
    return sourceLang === targetLang ? meaning : '';
  }
  const url =
    `https://api.mymemory.translated.net/get?q=${encodeURIComponent(meaning)}` +
    `&langpair=${encodeURIComponent(`${sourceLang}|${targetLang}`)}` +
    `&de=lautform@users.noreply.github.com`;

  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'Lautform/1.0 (https://lautform.pages.dev)' }
    });
    if (!res.ok) {
      return '';
    }
    const data = (await res.json()) as {
      responseStatus?: number;
      responseData?: { translatedText?: string };
    };
    let text = sanitizeMeaning(data?.responseData?.translatedText);
    if (!text || /mymemory|invalid/i.test(text)) {
      return '';
    }
    // Bỏ dấu chấm thừa do MyMemory thêm vào từ đơn
    if (!meaning.endsWith('.') && text.endsWith('.') && !text.includes('...')) {
      text = text.slice(0, -1).trim();
    }
    return text;
  } catch {
    return '';
  }
}

export async function translateWordMeanings(params: {
  word: string;
  meaning: string;
  sourceLang?: SupportedLang | 'auto';
  existing?: Partial<TranslatedMeanings>;
  englishHint?: string;
  ai?: AiBindingLike;
}): Promise<TranslatedMeanings> {
  const { word, meaning, sourceLang = 'auto', existing, englishHint, ai } = params;
  const cleanSourceMeaning = sanitizeMeaning(meaning);

  const result: TranslatedMeanings = {
    meaningVi: sanitizeMeaning(existing?.meaningVi),
    meaningDe: sanitizeMeaning(existing?.meaningDe),
    meaningEn: sanitizeMeaning(existing?.meaningEn)
  };

  if (result.meaningVi && result.meaningDe && result.meaningEn) {
    return result;
  }

  const isDefinitelyVi = hasVietnameseDiacritics(cleanSourceMeaning);
  let detectedSource: SupportedLang | null = isDefinitelyVi
    ? 'vi'
    : GERMAN_UMLAUT_REGEX.test(cleanSourceMeaning)
      ? 'de'
      : sourceLang !== 'auto'
        ? sourceLang
        : null;

  if (isDefinitelyVi && !result.meaningVi) {
    result.meaningVi = cleanSourceMeaning;
  }

  // Tier 1a: Cloudflare Workers AI Llama 3.1 (tự nhận diện ngôn ngữ thực tế, không lệ thuộc UI)
  if (ai && cleanSourceMeaning) {
    try {
      const hintLine = isDefinitelyVi
        ? 'Detected source language: Vietnamese ("vi").'
        : 'Auto-detect the true language of the input meaning (do not assume UI language).';

      const prompt = [
        `German word: "${word}"`,
        `Input meaning text: "${cleanSourceMeaning}"`,
        hintLine,
        englishHint
          ? `Disambiguated English meaning of this exact German sense: "${englishHint}". Strictly translate THIS sense.`
          : '',
        `Provide concise dictionary meanings in Vietnamese ("vi"), English ("en"), and a short German synonym/gloss ("de", 1-5 words). Never leave English or German untranslated in "vi".`,
        `Reply ONLY with valid JSON: {"vi":"...","en":"...","de":"..."}`
      ]
        .filter(Boolean)
        .join('\n');

      const aiRes = await ai.run('@cf/meta/llama-3.1-8b-instruct', {
        messages: [
          {
            role: 'system',
            content:
              'You are a concise German-Vietnamese-English dictionary. Output strict JSON only: {"vi":"...","en":"...","de":"..."}.'
          },
          { role: 'user', content: prompt }
        ],
        max_tokens: 150,
        temperature: 0.1
      });

      const rawText = typeof aiRes['response'] === 'string' ? aiRes['response'] : '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        const aiVi = sanitizeMeaning(parsed['vi']);
        const aiEn = sanitizeMeaning(parsed['en']);
        const aiDe = sanitizeMeaning(parsed['de']);

        if (!result.meaningEn && aiEn && !hasVietnameseDiacritics(aiEn)) result.meaningEn = aiEn;
        const enCompare = result.meaningEn || englishHint || '';
        const aiViIsUntranslated =
          !aiVi ||
          isUntranslatedEcho(aiVi, word) ||
          isUntranslatedEcho(aiVi, cleanSourceMeaning) ||
          (Boolean(enCompare) &&
            !hasVietnameseDiacritics(aiVi) &&
            isUntranslatedEcho(aiVi, enCompare));
        if (!result.meaningVi && !aiViIsUntranslated) result.meaningVi = aiVi;
        if (!result.meaningDe && aiDe && !hasVietnameseDiacritics(aiDe)) result.meaningDe = aiDe;
      }
    } catch {
      // Fallback sang M2M100 / GTX / MyMemory bên dưới
    }
  }

  // Tier 1b: Cloudflare Workers AI dedicated translator @cf/meta/m2m100-1.2b
  const missingAfterLlm = ALL_LANGS.filter((lang) =>
    lang === 'vi' ? !result.meaningVi : lang === 'de' ? !result.meaningDe : !result.meaningEn
  );
  if (ai && cleanSourceMeaning && missingAfterLlm.length > 0 && detectedSource) {
    await Promise.all(
      missingAfterLlm.map(async (targetLang) => {
        if (targetLang === detectedSource) {
          if (targetLang === 'vi' && !result.meaningVi) result.meaningVi = cleanSourceMeaning;
          if (targetLang === 'de' && !result.meaningDe) result.meaningDe = cleanSourceMeaning;
          if (targetLang === 'en' && !result.meaningEn) result.meaningEn = cleanSourceMeaning;
          return;
        }
        try {
          const m2mRes = await ai.run('@cf/meta/m2m100-1.2b', {
            text: cleanSourceMeaning,
            source_lang: detectedSource,
            target_lang: targetLang
          });
          const translated = sanitizeMeaning(
            m2mRes['translated_text'] ?? m2mRes['translation']
          );
          if (!translated) return;
          if (targetLang === 'vi' && !result.meaningVi) result.meaningVi = translated;
          if (targetLang === 'de' && !result.meaningDe) result.meaningDe = translated;
          if (targetLang === 'en' && !result.meaningEn) result.meaningEn = translated;
        } catch {
          // Fallback tiếp sang GTX / MyMemory
        }
      })
    );
  }

  // Tier 2: Google Translate GTX (respect explicit sourceLang when known, fallback to vi/auto)
  const missingBeforeGtx = ALL_LANGS.filter((lang) =>
    lang === 'vi' ? !result.meaningVi : lang === 'de' ? !result.meaningDe : !result.meaningEn
  );
  if (missingBeforeGtx.length > 0 && cleanSourceMeaning) {
    const gtxSource: SupportedLang | 'auto' = isDefinitelyVi
      ? 'vi'
      : sourceLang !== 'auto'
        ? sourceLang
        : detectedSource ?? 'auto';
    const gtxResults = await Promise.all(
      missingBeforeGtx.map(async (targetLang) => {
        let res = await translateViaGoogleGtx(cleanSourceMeaning, gtxSource, targetLang);
        if (
          gtxSource === 'de' &&
          (targetLang === 'vi' || targetLang === 'en') &&
          isUntranslatedEcho(res.text, cleanSourceMeaning) &&
          cleanSourceMeaning !== cleanSourceMeaning.toLowerCase()
        ) {
          const lowerRes = await translateViaGoogleGtx(
            cleanSourceMeaning.toLowerCase(),
            'de',
            targetLang
          );
          if (lowerRes.text && !isUntranslatedEcho(lowerRes.text, cleanSourceMeaning)) {
            res = lowerRes;
          }
        }
        return {
          targetLang,
          ...res
        };
      })
    );

    for (const item of gtxResults) {
      if (
        !detectedSource &&
        (item.detectedSource === 'vi' || item.detectedSource === 'de' || item.detectedSource === 'en')
      ) {
        detectedSource = item.detectedSource;
      }
      if (!item.text) continue;
      if (item.targetLang === 'vi' && !result.meaningVi) result.meaningVi = item.text;
      if (item.targetLang === 'de' && !result.meaningDe) result.meaningDe = item.text;
      if (item.targetLang === 'en' && !result.meaningEn) result.meaningEn = item.text;
    }
  }

  // Tier 3: MyMemory API dự phòng khi Cloudflare Edge IP bị GTX giới hạn tốc độ
  const missingAfterGtx = ALL_LANGS.filter((lang) =>
    lang === 'vi' ? !result.meaningVi : lang === 'de' ? !result.meaningDe : !result.meaningEn
  );
  if (missingAfterGtx.length > 0 && cleanSourceMeaning) {
    const mmSource: SupportedLang =
      sourceLang !== 'auto' ? sourceLang : detectedSource ?? 'vi';
    const mmResults = await Promise.all(
      missingAfterGtx.map(async (targetLang) => ({
        targetLang,
        text: await translateViaMyMemory(cleanSourceMeaning, mmSource, targetLang)
      }))
    );

    for (const item of mmResults) {
      if (!item.text) continue;
      if (item.targetLang === 'vi' && !result.meaningVi) result.meaningVi = item.text;
      if (item.targetLang === 'de' && !result.meaningDe) result.meaningDe = item.text;
      if (item.targetLang === 'en' && !result.meaningEn) result.meaningEn = item.text;
    }
  }

  return result;
}
