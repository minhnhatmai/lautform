import { PagesContext, jsonResponse } from './_types';
import {
  SupportedLang,
  hasVietnameseDiacritics,
  isUntranslatedEcho,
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

interface WiktionaryMeta {
  isGermanWord: boolean;
  canonicalWord: string;
  ipa: string;
  article: string;
  partOfSpeech: string;
  wikiEn: string;
  wikiVi: string;
  wikiDeGloss: string;
}

const EMPTY_WIKI_META: WiktionaryMeta = {
  isGermanWord: false,
  canonicalWord: '',
  ipa: '',
  article: '',
  partOfSpeech: '',
  wikiEn: '',
  wikiVi: '',
  wikiDeGloss: ''
};

const WIKI_USER_AGENT = 'Lautform/1.0 (https://lautform.pages.dev)';

const MAIN_GERMAN_WORTART = new Set([
  'substantiv',
  'verb',
  'adjektiv',
  'adverb',
  'pronomen',
  'präposition',
  'konjunktion',
  'interjektion',
  'artikel',
  'numerale',
  'partikel',
  'redewendung'
]);

const WORTART_TO_POS: Record<string, string> = {
  substantiv: 'noun',
  verb: 'verb',
  adjektiv: 'adj',
  adverb: 'adv'
};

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

function stripEnglishArticle(text: string): string {
  const trimmed = text.trim();
  const stripped = trimmed.replace(/^(?:the|an|a)\s+/i, '').trim();
  return stripped || trimmed;
}

function cleanWikiText(raw: string): string {
  return raw
    .replace(/''[^']*''\s*:?/g, '')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/['"\[\]]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractWikiLangGlosses(text: string, lang: 'en' | 'vi'): string {
  const lineRegex = new RegExp(`^\\*\\s*\\{\\{${lang}\\}\\}:\\s*([^\\n]+)`, 'gm');
  const templateRegex = new RegExp(`\\{\\{Ü\\|${lang}\\|([^}|]+)`, 'g');
  const glosses: string[] = [];
  const seen = new Set<string>();

  let lineMatch: RegExpExecArray | null;
  while ((lineMatch = lineRegex.exec(text)) !== null) {
    const line = lineMatch[1];
    templateRegex.lastIndex = 0;
    let tmplMatch: RegExpExecArray | null;
    while ((tmplMatch = templateRegex.exec(line)) !== null) {
      const gloss = cleanString(tmplMatch[1], 50);
      if (gloss && !seen.has(gloss.toLowerCase())) {
        seen.add(gloss.toLowerCase());
        glosses.push(gloss);
        if (glosses.length >= 2 || glosses.join(', ').length >= 40) {
          return glosses.join(', ').slice(0, 120);
        }
      }
    }
  }
  return glosses.join(', ').slice(0, 120);
}

function extractWikiDeGloss(sectionText: string, word: string): string {
  const synMatch = sectionText.match(/\{\{Synonyme\}\}\s*\r?\n:\[1\]\s*([^\n]+)/);
  if (synMatch?.[1]) {
    const cleaned = cleanWikiText(synMatch[1]);
    const items = cleaned
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s.toLowerCase() !== word.toLowerCase());
    if (items.length > 0) {
      return items.slice(0, 3).join(', ').slice(0, 120);
    }
  }

  const tableMatch = sectionText.match(/\{\{Ü-Tabelle\|1\|G=([^|}\n]+)/);
  if (tableMatch?.[1]) {
    let cleaned = cleanWikiText(tableMatch[1]).replace(
      /^(?:transitiv|intransitiv|reflexiv|figurativ|übertragen)\s*:\s*/i,
      ''
    );
    if (cleaned.length > 60) {
      cleaned = cleaned.slice(0, 60).replace(/[,\s;]+\S*$/, '').trim();
    }
    if (cleaned && cleaned.toLowerCase() !== word.toLowerCase()) {
      return cleaned;
    }
  }

  return '';
}

interface ParsedGermanPage {
  title: string;
  hasGerman: boolean;
  hasEnglish: boolean;
  hasMainGermanLemma: boolean;
  meta: WiktionaryMeta;
}

function parseGermanWiktionaryPage(title: string, content: string): ParsedGermanPage {
  const hasEnglish = /\{\{Sprache\|Englisch\}\}/.test(content);
  const deMatch = content.match(
    /(?:^|\r?\n)[^\S\r\n]*==[^\r\n=]*\(\{\{Sprache\|Deutsch\}\}\)[^\r\n]*==([\s\S]*?)(?=\r?\n==[^=]|(?![\s\S]))/
  );
  if (!deMatch) {
    return {
      title,
      hasGerman: false,
      hasEnglish,
      hasMainGermanLemma: false,
      meta: EMPTY_WIKI_META
    };
  }

  const deSection = deMatch[1];
  const headingRegex = /^===\s*([^\r\n]*\{\{Wortart\|[^\r\n]+?)===\s*$/gm;
  const headingMatches: Array<{ header: string; index: number; endIndex: number }> = [];
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headingRegex.exec(deSection)) !== null) {
    headingMatches.push({
      header: hMatch[1],
      index: hMatch.index,
      endIndex: hMatch.index + hMatch[0].length
    });
  }

  interface SubsectionInfo {
    header: string;
    body: string;
    mainKind: string;
    isNonToponymMain: boolean;
  }

  const subsections: SubsectionInfo[] = headingMatches.map((hm, idx) => {
    const nextStart =
      idx + 1 < headingMatches.length ? headingMatches[idx + 1].index : deSection.length;
    const body = deSection.slice(hm.endIndex, nextStart);
    const kinds = Array.from(
      hm.header.matchAll(/\{\{Wortart\|([^}|]+)\|Deutsch\}\}/gi),
      (m) => m[1].trim()
    );
    const hasExcludedTag = kinds.some((k) =>
      /toponym|eigenname|konjugierte form|deklinierte form|nachname|vorname|abkürzung/i.test(k)
    );
    const mainKind =
      kinds.find((k) => MAIN_GERMAN_WORTART.has(k.toLowerCase()) && !/toponym|eigenname/i.test(k)) ??
      '';
    return {
      header: hm.header,
      body,
      mainKind,
      isNonToponymMain: Boolean(mainKind) && !hasExcludedTag
    };
  });

  const chosen =
    subsections.find((s) => s.isNonToponymMain) ??
    subsections.find((s) => Boolean(s.mainKind)) ??
    subsections[0];

  const hasMainGermanLemma = subsections.some((s) => Boolean(s.mainKind));
  const sliceText = chosen ? `${chosen.header}\n${chosen.body}` : deSection;

  const ipaMatch =
    sliceText.match(/\{\{Lautschrift\|([^}|]+)/) ?? deSection.match(/\{\{Lautschrift\|([^}|]+)/);
  const ipa = ipaMatch?.[1] ? normalizeIpa(ipaMatch[1]) : '';

  const partOfSpeech = chosen?.mainKind
    ? WORTART_TO_POS[chosen.mainKind.toLowerCase()] ?? ''
    : '';

  let article = '';
  if (!partOfSpeech || partOfSpeech === 'noun') {
    const genusMatch =
      sliceText.match(/Genus(?:\s*\d*)?\s*=\s*([mfn])\b/i) ??
      chosen?.header.match(/\{\{([mfn])\}\}/);
    const genus = genusMatch?.[1]?.toLowerCase();
    article = genus === 'm' ? 'der' : genus === 'f' ? 'die' : genus === 'n' ? 'das' : '';
  }

  const wikiEn =
    extractWikiLangGlosses(sliceText, 'en') || extractWikiLangGlosses(deSection, 'en');
  const wikiVi =
    extractWikiLangGlosses(sliceText, 'vi') || extractWikiLangGlosses(deSection, 'vi');
  const wikiDeGloss =
    extractWikiDeGloss(sliceText, title) || extractWikiDeGloss(deSection, title);

  return {
    title,
    hasGerman: true,
    hasEnglish,
    hasMainGermanLemma,
    meta: {
      isGermanWord: true,
      canonicalWord: title,
      ipa,
      article,
      partOfSpeech,
      wikiEn,
      wikiVi,
      wikiDeGloss
    }
  };
}

async function fetchGermanWiktionaryMeta(word: string): Promise<WiktionaryMeta> {
  if (!word) {
    return EMPTY_WIKI_META;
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
      return EMPTY_WIKI_META;
    }
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          { title?: string; missing?: unknown; revisions?: Array<{ '*'?: string }> }
        >;
      };
    };

    const parsedPages: ParsedGermanPage[] = [];
    for (const page of Object.values(json.query?.pages ?? {})) {
      if (!page || 'missing' in page) continue;
      const content = page.revisions?.[0]?.['*'];
      const pageTitle = page.title?.trim() || cleanTitle;
      if (!content) continue;
      parsedPages.push(parseGermanWiktionaryPage(pageTitle, content));
    }

    const exactPage = parsedPages.find((p) => p.title === cleanTitle);
    const capPage = parsedPages.find((p) => p.title === capTitle);

    if (exactPage?.hasMainGermanLemma) {
      return exactPage.meta;
    }
    if (capPage?.hasMainGermanLemma && !exactPage?.hasEnglish) {
      return capPage.meta;
    }
    if (exactPage?.hasGerman && !exactPage.hasEnglish) {
      return exactPage.meta;
    }
  } catch {
    // Non-fatal fallback
  }

  return EMPTY_WIKI_META;
}

function mergeWiktionaryIntoResult(
  target: {
    article: string;
    ipa: string;
    partOfSpeech: string;
    meaningVi: string;
    meaningEn: string;
    meaningDe: string;
    germanWord: string;
  },
  wikiMeta: WiktionaryMeta
): void {
  if (!wikiMeta.isGermanWord) {
    return;
  }
  if (!target.ipa && wikiMeta.ipa) target.ipa = wikiMeta.ipa;
  if (!target.partOfSpeech && wikiMeta.partOfSpeech) target.partOfSpeech = wikiMeta.partOfSpeech;
  if (!target.article && wikiMeta.article && (!target.partOfSpeech || target.partOfSpeech === 'noun')) {
    target.article = wikiMeta.article;
  }
  if (
    (!target.meaningDe || isUntranslatedEcho(target.meaningDe, target.germanWord)) &&
    wikiMeta.wikiDeGloss
  ) {
    target.meaningDe = wikiMeta.wikiDeGloss;
  }
  if (
    (!target.meaningEn || isUntranslatedEcho(target.meaningEn, target.germanWord)) &&
    wikiMeta.wikiEn
  ) {
    target.meaningEn = wikiMeta.wikiEn;
  }
  if (
    (!target.meaningVi || isUntranslatedEcho(target.meaningVi, target.germanWord)) &&
    wikiMeta.wikiVi
  ) {
    target.meaningVi = wikiMeta.wikiVi;
  }
}

function isUntranslatedForVi(vi: string, en: string, germanWord: string): boolean {
  if (isUntranslatedEcho(vi, germanWord)) {
    return true;
  }
  if (en && !hasVietnameseDiacritics(vi) && isUntranslatedEcho(vi, en)) {
    return true;
  }
  return false;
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
    `https://lautform.pages.dev/api/dictionary?v=5&q=${encodeURIComponent(q)}`,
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

  const inputStripped = stripLeadingArticle(q);
  const shouldPrefetchWiki =
    !hasVietnameseDiacritics(q) && inputStripped.word.split(/\s+/).length <= 2;

  const inputWikiMeta = shouldPrefetchWiki
    ? await fetchGermanWiktionaryMeta(inputStripped.word)
    : EMPTY_WIKI_META;

  const hasAuthoritativeWiki =
    inputWikiMeta.isGermanWord && Boolean(inputWikiMeta.wikiEn || inputWikiMeta.wikiVi);

  const state = {
    germanWord: '',
    article: '',
    ipa: '',
    partOfSpeech: '',
    meaningVi: '',
    meaningEn: '',
    meaningDe: ''
  };

  // Tier 1 (Wiktionary-verified German lemma): use authoritative Wiktionary metadata first
  if (hasAuthoritativeWiki) {
    state.germanWord = inputWikiMeta.canonicalWord || cleanString(inputStripped.word, 60);
    state.article = inputStripped.article || inputWikiMeta.article;
    mergeWiktionaryIntoResult(state, inputWikiMeta);
  } else if (env.AI) {
    // Tier 1b: Cloudflare Workers AI Llama 3.1 for Vietnamese/English queries, compounds, or multi-word phrases
    try {
      const prompt = [
        `User search input: "${q}"`,
        `Auto-detect whether this input is German, Vietnamese, or English.`,
        `If the input matches a standard German word (including words that resemble city names or English words when capitalized like "Leiden", "Essen", "Halle", "Baden", "Kiel", "Gift", "Kind", "Handy", "Wagen"), treat it as the German dictionary word unless it is clearly lowercase English/Vietnamese.`,
        `Respect German noun capitalization vs lowercase verbs (e.g. "Leiden" = noun das Leiden / suffering, "leiden" = verb suffer).`,
        `Identify the single best standard German dictionary word or short phrase ("germanWord", without leading article), noun grammatical article ("article": "der"|"die"|"das"|""), Standard German IPA ("ipa", e.g. "[ˈʃmɛtɐlɪŋ]"), partOfSpeech ("noun"|"verb"|"adj"|"adv"|"phrase"|""), and concise dictionary meanings strictly in Vietnamese ("meaningVi"), English ("meaningEn"), and a short German synonym/gloss ("meaningDe", 1-6 words).`,
        `NEVER copy the German word verbatim into "meaningVi" or "meaningEn" — always translate it accurately.`,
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
        max_tokens: 220,
        temperature: 0.1
      });

      const rawAiText = typeof aiRes['response'] === 'string' ? aiRes['response'] : '';
      const jsonMatch = rawAiText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        const stripped = stripLeadingArticle(cleanString(parsed['germanWord'], 60));
        state.germanWord = stripped.word;
        state.article = normalizeArticle(parsed['article']) || stripped.article;
        state.ipa = normalizeIpa(parsed['ipa']);
        state.partOfSpeech = cleanString(parsed['partOfSpeech'], 20).toLowerCase();

        const aiVi = cleanString(parsed['meaningVi'], 120);
        const aiEn = cleanString(parsed['meaningEn'], 120);
        const aiDe = cleanString(parsed['meaningDe'], 120);

        if (aiEn && !hasVietnameseDiacritics(aiEn) && !isUntranslatedEcho(aiEn, state.germanWord)) {
          state.meaningEn = aiEn;
        }
        if (aiVi && !isUntranslatedForVi(aiVi, state.meaningEn || aiEn, state.germanWord)) {
          state.meaningVi = aiVi;
        }
        if (aiDe && !hasVietnameseDiacritics(aiDe)) {
          state.meaningDe = aiDe;
        }
      }
    } catch {
      // Fallback cleanly to Tier 2
    }
  }

  // Tier 2: German Wiktionary + Disambiguated Free Translation Fallback
  if (!state.germanWord) {
    if (inputStripped.article || inputWikiMeta.isGermanWord) {
      state.germanWord = inputWikiMeta.canonicalWord || cleanString(inputStripped.word, 60);
      state.article = state.article || inputStripped.article || inputWikiMeta.article;
      mergeWiktionaryIntoResult(state, inputWikiMeta);
    } else {
      const queryHint: SupportedLang | 'auto' = hasVietnameseDiacritics(q) ? 'vi' : 'auto';
      const translated = await translateWordMeanings({
        word: q,
        meaning: q,
        sourceLang: queryHint,
        ai: env.AI
      });

      const candidateGerman = translated.meaningDe || q;
      const stripped = stripLeadingArticle(candidateGerman);
      state.germanWord = cleanString(stripped.word || q, 60);
      if (!state.article) state.article = stripped.article;
      if (!state.meaningEn) state.meaningEn = translated.meaningEn;
      if (
        !state.meaningVi &&
        !isUntranslatedForVi(translated.meaningVi, state.meaningEn, state.germanWord)
      ) {
        state.meaningVi = translated.meaningVi;
      }
      if (!state.meaningDe) state.meaningDe = translated.meaningDe;
    }
  }

  // Enrich with Wiktionary metadata for final germanWord (reusing prefetched meta when identical)
  const finalWikiMeta =
    inputWikiMeta.isGermanWord &&
    inputWikiMeta.canonicalWord.toLowerCase() === state.germanWord.toLowerCase() &&
    (inputWikiMeta.canonicalWord === state.germanWord ||
      !state.partOfSpeech ||
      state.partOfSpeech === inputWikiMeta.partOfSpeech)
      ? inputWikiMeta
      : await fetchGermanWiktionaryMeta(state.germanWord);

  mergeWiktionaryIntoResult(state, finalWikiMeta);

  // Translate missing VI / EN meaning; for verified Wiktionary German lemmas prefer deterministic de->vi (article + word) before AI fallback
  if (!state.meaningVi || !state.meaningEn) {
    const hadEnBeforeFill = Boolean(state.meaningEn);
    const lookupPhrase = state.article
      ? `${state.article} ${state.germanWord}`
      : state.germanWord;
    const filled = await translateWordMeanings({
      word: state.germanWord,
      meaning: lookupPhrase,
      sourceLang: 'de',
      existing: {
        meaningVi: state.meaningVi,
        meaningEn: state.meaningEn,
        meaningDe: state.meaningDe || state.germanWord
      },
      ai: finalWikiMeta.isGermanWord ? undefined : env.AI
    });

    if (
      !state.meaningVi &&
      filled.meaningVi &&
      !isUntranslatedForVi(filled.meaningVi, filled.meaningEn || state.meaningEn, state.germanWord)
    ) {
      state.meaningVi = filled.meaningVi;
    }
    if (!state.meaningEn && filled.meaningEn) {
      state.meaningEn = state.article
        ? stripEnglishArticle(filled.meaningEn)
        : filled.meaningEn;
    }
    if (!state.meaningDe && filled.meaningDe) {
      state.meaningDe = filled.meaningDe;
    }

    // Pivot through primary English gloss if VI is still empty or untranslated
    if (!state.meaningVi || isUntranslatedForVi(state.meaningVi, state.meaningEn, state.germanWord)) {
      const enRaw =
        (!isUntranslatedEcho(state.meaningEn, state.germanWord) && state.meaningEn) ||
        finalWikiMeta.wikiEn;
      const enPrimary = enRaw ? enRaw.split(',')[0].trim() : '';
      if (enPrimary) {
        const pivoted = await translateWordMeanings({
          word: state.germanWord,
          meaning: enPrimary,
          sourceLang: 'en',
          existing: {
            meaningEn: enPrimary,
            meaningDe: state.meaningDe || state.germanWord
          },
          ai: undefined
        });
        if (pivoted.meaningVi && !isUntranslatedForVi(pivoted.meaningVi, enPrimary, state.germanWord)) {
          state.meaningVi = pivoted.meaningVi;
        }
      } else if (!hadEnBeforeFill && isUntranslatedEcho(state.meaningEn, state.germanWord)) {
        state.meaningEn = finalWikiMeta.wikiEn || state.meaningEn;
      }
    }

    // Fallback to Workers AI only if deterministic translation sources still left meaningVi/meaningEn blank
    if (env.AI && (!state.meaningVi || !state.meaningEn)) {
      const aiFilled = await translateWordMeanings({
        word: state.germanWord,
        meaning: lookupPhrase,
        sourceLang: 'de',
        existing: {
          meaningVi: state.meaningVi,
          meaningEn: state.meaningEn,
          meaningDe: state.meaningDe || state.germanWord
        },
        englishHint: finalWikiMeta.wikiEn || undefined,
        ai: env.AI
      });
      if (
        !state.meaningVi &&
        aiFilled.meaningVi &&
        !isUntranslatedForVi(aiFilled.meaningVi, aiFilled.meaningEn || state.meaningEn, state.germanWord)
      ) {
        state.meaningVi = aiFilled.meaningVi;
      }
      if (!state.meaningEn && aiFilled.meaningEn) {
        state.meaningEn = state.article
          ? stripEnglishArticle(aiFilled.meaningEn)
          : aiFilled.meaningEn;
      }
    }
  }

  if (!state.meaningDe || isUntranslatedEcho(state.meaningDe, state.germanWord)) {
    state.meaningDe = finalWikiMeta.wikiDeGloss || state.meaningDe || state.germanWord;
  }

  const payload: DictionaryResponse = {
    query: q,
    germanWord: state.germanWord,
    article: state.article,
    ipa: state.ipa,
    partOfSpeech: state.partOfSpeech,
    meaningVi: state.meaningVi,
    meaningEn: state.meaningEn,
    meaningDe: state.meaningDe,
    audioUrl: `/api/tts?word=${encodeURIComponent(state.germanWord)}`
  };

  const hasRealVi = Boolean(
    state.meaningVi && !isUntranslatedEcho(state.meaningVi, state.germanWord)
  );
  const hasRealEn = Boolean(
    state.meaningEn && !isUntranslatedEcho(state.meaningEn, state.germanWord)
  );
  const isComplete = Boolean(state.germanWord && (hasRealVi || hasRealEn));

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
