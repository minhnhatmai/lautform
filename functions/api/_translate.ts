import { AiBindingLike } from './_types';

export type SupportedLang = 'vi' | 'de' | 'en';

export interface TranslatedMeanings {
  meaningVi: string;
  meaningDe: string;
  meaningEn: string;
}

const ALL_LANGS: SupportedLang[] = ['vi', 'de', 'en'];
const MAX_MEANING_LEN = 120;

function sanitizeMeaning(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, MAX_MEANING_LEN);
}

async function translateViaGoogleGtx(
  meaning: string,
  sourceLang: SupportedLang,
  targetLang: SupportedLang
): Promise<string> {
  if (!meaning || sourceLang === targetLang) {
    return meaning;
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
      return '';
    }
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      return '';
    }
    const joined = (data[0] as unknown[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();
    return sanitizeMeaning(joined);
  } catch {
    return '';
  }
}

export async function translateWordMeanings(params: {
  word: string;
  meaning: string;
  sourceLang: SupportedLang;
  existing?: Partial<TranslatedMeanings>;
  ai?: AiBindingLike;
}): Promise<TranslatedMeanings> {
  const { word, meaning, sourceLang, existing, ai } = params;
  const cleanSourceMeaning = sanitizeMeaning(meaning);

  const result: TranslatedMeanings = {
    meaningVi: sanitizeMeaning(existing?.meaningVi),
    meaningDe: sanitizeMeaning(existing?.meaningDe),
    meaningEn: sanitizeMeaning(existing?.meaningEn)
  };

  if (sourceLang === 'vi' && cleanSourceMeaning) result.meaningVi = cleanSourceMeaning;
  if (sourceLang === 'de' && cleanSourceMeaning) result.meaningDe = cleanSourceMeaning;
  if (sourceLang === 'en' && cleanSourceMeaning) result.meaningEn = cleanSourceMeaning;

  if (result.meaningVi && result.meaningDe && result.meaningEn) {
    return result;
  }

  // Tier 1: Cloudflare Workers AI (nếu được gắn env.AI)
  if (ai && cleanSourceMeaning) {
    try {
      const prompt = [
        `German word: "${word}"`,
        `Known meaning (${sourceLang}): "${cleanSourceMeaning}"`,
        `Provide concise dictionary meanings in Vietnamese ("vi"), English ("en"), and a short learner-friendly German explanation/synonym in German ("de", 2-6 words, do NOT just repeat "${word}").`,
        `Reply ONLY with valid JSON: {"vi":"...","en":"...","de":"..."}`
      ].join('\n');

      const aiRes = await ai.run('@cf/meta/llama-3.1-8b-instruct', {
        messages: [
          {
            role: 'system',
            content: 'You are a concise multilingual German-Vietnamese-English lexicographer. Output strict JSON only.'
          },
          { role: 'user', content: prompt }
        ],
        max_tokens: 140,
        temperature: 0.1
      });

      const rawText = typeof aiRes['response'] === 'string' ? aiRes['response'] : '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        if (!result.meaningVi) result.meaningVi = sanitizeMeaning(parsed['vi']);
        if (!result.meaningEn) result.meaningEn = sanitizeMeaning(parsed['en']);
        if (!result.meaningDe) result.meaningDe = sanitizeMeaning(parsed['de']);
      }
    } catch {
      // Fallback sạch sang GTX bên dưới
    }
  }

  // Tier 2: Google Translate GTX cho bất kỳ ngôn ngữ nào vẫn còn trống
  const missingLangs = ALL_LANGS.filter((lang) => {
    if (lang === 'vi') return !result.meaningVi;
    if (lang === 'de') return !result.meaningDe;
    return !result.meaningEn;
  });

  if (missingLangs.length > 0 && cleanSourceMeaning) {
    const translations = await Promise.all(
      missingLangs.map(async (targetLang) => ({
        targetLang,
        text: await translateViaGoogleGtx(cleanSourceMeaning, sourceLang, targetLang)
      }))
    );

    for (const item of translations) {
      if (!item.text) continue;
      if (item.targetLang === 'vi' && !result.meaningVi) result.meaningVi = item.text;
      if (item.targetLang === 'de' && !result.meaningDe) result.meaningDe = item.text;
      if (item.targetLang === 'en' && !result.meaningEn) result.meaningEn = item.text;
    }
  }

  return result;
}
