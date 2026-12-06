import { PagesContext, jsonResponse } from './_types';
import { SupportedLang, translateWordMeanings } from './_translate';

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);

  const word = url.searchParams.get('word')?.trim() ?? '';
  const meaning = url.searchParams.get('meaning')?.trim() ?? '';
  const fromParam = url.searchParams.get('from')?.trim() ?? '';
  const recordId = url.searchParams.get('id')?.trim() ?? '';

  if (!word || word.length > 40 || !meaning || meaning.length > 120) {
    return jsonResponse({ error: 'Invalid word or meaning parameter' }, 400);
  }

  const sourceLang: SupportedLang =
    fromParam === 'vi' || fromParam === 'de' || fromParam === 'en' ? fromParam : 'en';

  const edgeCache = (caches as unknown as { default?: Cache }).default;
  const cacheKey = new Request(
    `https://lautform.pages.dev/api/translate?word=${encodeURIComponent(word.toLowerCase())}&meaning=${encodeURIComponent(meaning.toLowerCase())}&from=${sourceLang}`,
    { method: 'GET' }
  );

  let result: { meaningVi: string; meaningDe: string; meaningEn: string } | null = null;

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        result = (await cached.json()) as {
          meaningVi: string;
          meaningDe: string;
          meaningEn: string;
        };
      }
    } catch {
      result = null;
    }
  }

  if (!result) {
    result = await translateWordMeanings({
      word,
      meaning,
      sourceLang,
      ai: env.AI
    });

    if (edgeCache) {
      try {
        const cacheResponse = new Response(JSON.stringify(result), {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'public, max-age=31536000, immutable'
          }
        });
        context.waitUntil(edgeCache.put(cacheKey, cacheResponse));
      } catch {
        // Non-fatal if cache put fails
      }
    }
  }

  if (
    recordId &&
    env.DB &&
    !recordId.startsWith('local-') &&
    /^[a-z0-9-]+$/i.test(recordId) &&
    result
  ) {
    const backfill = env.DB.prepare(
      `UPDATE community_words
       SET meaning_vi = COALESCE(NULLIF(meaning_vi, ''), ?),
           meaning_de = COALESCE(NULLIF(meaning_de, ''), ?),
           meaning_en = COALESCE(NULLIF(meaning_en, ''), ?)
       WHERE id = ?`
    )
      .bind(result.meaningVi, result.meaningDe, result.meaningEn, recordId)
      .run()
      .catch(() => null);

    try {
      context.waitUntil(backfill);
    } catch {
      // Non-fatal
    }
  }

  return new Response(JSON.stringify(result), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable'
    }
  });
}
