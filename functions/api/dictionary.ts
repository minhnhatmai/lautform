import { PagesContext, jsonResponse } from './_types';
import {
  SupportedLang,
  hasVietnameseDiacritics,
  translateWordMeanings
} from './_translate';

interface DictionaryResponse {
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

const WIKI_USER_AGENT = 'Lautform/1.0 (https://lautform.pages.dev)';

function cleanString(value: unknown, maxLen = 120): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, maxLen);
}

function normalizeArticle(value: unknown): string {
  const raw = cleanString(value, 10).toLowerCase();
  return raw === 'der' || raw === 'die' || raw === 'das' ? raw : '';
}

function normalizeIpa(value: unknown): string {
  const raw = cleanString(value, 80);
  if (!raw) return '';
  if ((raw.startsWith('[') && raw.endsWith(']')) || (raw.startsWith('/') && raw.endsWith('/'))) {
    return raw;
  }
  return `[${raw}]`;
}

function stripLeadingArticle(text: string): { word: string; article: string } {
  const trimmed = text.trim();
  const match = trimmed.match(/^(der|die|das)\s+(.+)$/i);
  if (match) {
    return {
      article: match[1].toLowerCase(),
      word: match[2].trim()
    };
  }
  return { article: '', word: trimmed };
}

async function fetchGermanWiktionaryMeta(
  word: string
): Promise<{ ipa: string; article: string }> {
  if (!word) {
    return { ipa: '', article: '' };
  }
  const cleanTitle = word.replace(/\s+/g, ' ').trim();
  const capTitle = cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1);
  const titles = Array.from(new Set([cleanTitle, capTitle]));

  const url =
    `https://de.wiktionary.org/w/api.php?action=query&prop=revisions&rvprop=content&format=json&redirects=1&titles=` +
    encodeURIComponent(titles.join('|'));

  try {
    const res = await fetch(url, { headers: { 'user-agent': WIKI_USER_AGENT } });
    if (!res.ok) {
      return { ipa: '', article: '' };
    }
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          { missing?: unknown; revisions?: Array<{ '*'?: string }> }
        >;
      };
    };
    const pages = Object.values(json.query?.pages ?? {});
    for (const page of pages) {
      if (!page || 'missing' in page) continue;
      const content = page.revisions?.[0]?.['*'];
      if (!content) continue;

      const ipaMatch = content.match(/\{\{Lautschrift\|([^}|]+)/);
      const genusMatch = content.match(/Genus\s*=\s*([mfn])\b/i);
      const ipa = ipaMatch?.[1] ? normalizeIpa(ipaMatch[1]) : '';
      const genus = genusMatch?.[1]?.toLowerCase();
      const article =
        genus === 'm' ? 'der' : genus === 'f' ? 'die' : genus === 'n' ? 'das' : '';

      if (ipa || article) {
        return { ipa, article };
      }
    }
  } catch {
    // Non-fatal fallback
  }

  return { ipa: '', article: '' };
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const q = url.searchParams.get('q')?.trim() ?? '';

  if (!q || q.length > 64) {
    return jsonResponse({ error: 'Query q must be 1-64 characters' }, 400);
  }

  const edgeCache = (caches as unknown as { default?: Cache }).default;
  const cacheKey = new Request(
    `https://lautform.pages.dev/api/dictionary?v=1&q=${encodeURIComponent(q.toLowerCase())}`,
    { method: 'GET' }
  );

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return cached;
      }
    } catch {
      // Proceed to live lookup
    }
  }

  let germanWord = '';
  let article = '';
  let ipa = '';
  let partOfSpeech = '';
  let meaningVi = '';
  let meaningEn = '';
  let meaningDe = '';

  // Tier 1: Cloudflare Workers AI Llama 3.1
  if (env.AI) {
    try {
      const prompt = [
        `User search input: "${q}"`,
        `Auto-detect whether this input is German, Vietnamese, or English.`,
        `Identify the single best standard German dictionary word or short phrase ("germanWord", without leading article), noun grammatical article ("article": "der"|"die"|"das"|""), Standard German IPA ("ipa", e.g. "[ˈʃmɛtɐlɪŋ]"), partOfSpeech ("noun"|"verb"|"adj"|"phrase"|""), and concise dictionary meanings strictly in Vietnamese ("meaningVi"), English ("meaningEn"), and a short German synonym/gloss ("meaningDe", 1-6 words).`,
        `Reply ONLY with strict valid JSON: {"germanWord":"...","article":"","ipa":"[...]","partOfSpeech":"...","meaningVi":"...","meaningEn":"...","meaningDe":"..."}`
      ].join('\n');

      const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
        messages: [
          {
            role: 'system',
            content:
              'You are a precise German-Vietnamese-English dictionary with Standard German IPA transcription. Output strict JSON only.'
          },
          { role: 'user', content: prompt }
        ],
        max_tokens: 200,
        temperature: 0.1
      });

      const rawText = typeof aiRes['response'] === 'string' ? aiRes['response'] : '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        const stripped = stripLeadingArticle(cleanString(parsed['germanWord'], 60));
        germanWord = stripped.word;
        article = normalizeArticle(parsed['article']) || stripped.article;
        ipa = normalizeIpa(parsed['ipa']);
        partOfSpeech = cleanString(parsed['partOfSpeech'], 20).toLowerCase();

        const aiVi = cleanString(parsed['meaningVi'], 120);
        const aiEn = cleanString(parsed['meaningEn'], 120);
        const aiDe = cleanString(parsed['meaningDe'], 120);

        if (aiVi) meaningVi = aiVi;
        if (aiEn && !hasVietnameseDiacritics(aiEn)) meaningEn = aiEn;
        if (aiDe && !hasVietnameseDiacritics(aiDe)) meaningDe = aiDe;
      }
    } catch {
      // Fallback cleanly to Tier 2
    }
  }

  // Tier 2: Free translation + German Wiktionary API fallback
  if (!germanWord) {
    const queryHint: SupportedLang | 'auto' = hasVietnameseDiacritics(q) ? 'vi' : 'auto';
    const translated = await translateWordMeanings({
      word: q,
      meaning: q,
      sourceLang: queryHint,
      ai: env.AI
    });

    const candidateGerman = translated.meaningDe || q;
    const stripped = stripLeadingArticle(candidateGerman);
    germanWord = cleanString(stripped.word || q, 60);
    if (!article) article = stripped.article;
    if (!meaningVi) meaningVi = translated.meaningVi;
    if (!meaningEn) meaningEn = translated.meaningEn;
    if (!meaningDe) meaningDe = translated.meaningDe;
  }

  if (!ipa || (!article && (!partOfSpeech || partOfSpeech === 'noun'))) {
    const wikiMeta = await fetchGermanWiktionaryMeta(germanWord);
    if (!ipa && wikiMeta.ipa) ipa = wikiMeta.ipa;
    if (!article && wikiMeta.article) article = wikiMeta.article;
  }

  if (!meaningVi || !meaningEn || !meaningDe) {
    const filled = await translateWordMeanings({
      word: germanWord,
      meaning: germanWord,
      sourceLang: 'de',
      existing: { meaningVi, meaningEn, meaningDe },
      ai: env.AI
    });
    if (!meaningVi) meaningVi = filled.meaningVi;
    if (!meaningEn) meaningEn = filled.meaningEn;
    if (!meaningDe) meaningDe = filled.meaningDe;
  }

  const payload: DictionaryResponse = {
    query: q,
    germanWord,
    article,
    ipa,
    partOfSpeech,
    meaningVi,
    meaningEn,
    meaningDe,
    audioUrl: `/api/tts?word=${encodeURIComponent(germanWord)}`
  };

  const isComplete = Boolean(germanWord && (meaningVi || meaningEn));
  const response = new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': isComplete ? 'public, max-age=31536000, immutable' : 'no-store'
    }
  });

  if (isComplete && edgeCache) {
    try {
      context.waitUntil(edgeCache.put(cacheKey, response.clone()));
    } catch {
      // Non-fatal
    }
  }

  return response;
}
