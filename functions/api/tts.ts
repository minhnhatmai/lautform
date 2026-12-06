import { PagesContext, jsonResponse } from './_types';

interface WikimediaDerivative {
  type?: string;
  src?: string;
}

interface WikimediaPage {
  missing?: unknown;
  title?: string;
  videoinfo?: Array<{
    url?: string;
    derivatives?: WikimediaDerivative[];
  }>;
}

const WIKI_USER_AGENT = 'Lautform/1.0 (https://lautform.pages.dev)';
const TTS_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'Content-Type'
    }
  });
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const url = new URL(context.request.url);
  const word = url.searchParams.get('word')?.trim() ?? '';

  if (!word || word.length > 64) {
    return jsonResponse({ error: 'Invalid word parameter (1-64 characters required).' }, 400);
  }

  const edgeCache = (caches as unknown as { default?: Cache }).default;
  const cacheKey = new Request(
    `https://lautform.pages.dev/api/tts?word=${encodeURIComponent(word.toLowerCase())}`,
    { method: 'GET' }
  );

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return cached;
      }
    } catch {
      // Ignore cache lookup failure and fetch fresh audio
    }
  }

  let audioBytes: ArrayBuffer | null = null;
  let sourceTag = 'tts';

  audioBytes = await tryFetchWikimediaMp3(word);
  if (audioBytes) {
    sourceTag = 'wikimedia';
  } else {
    audioBytes = await tryFetchGoogleTtsMp3(word);
  }

  if (!audioBytes || audioBytes.byteLength <= 500) {
    return jsonResponse({ error: 'TTS unavailable' }, 502);
  }

  const response = new Response(audioBytes, {
    status: 200,
    headers: {
      'content-type': 'audio/mpeg',
      'cache-control': 'public, max-age=31536000, immutable',
      'access-control-allow-origin': '*',
      'x-tts-source': sourceTag
    }
  });

  if (edgeCache) {
    try {
      context.waitUntil(edgeCache.put(cacheKey, response.clone()));
    } catch {
      // Non-fatal if cache put fails
    }
  }

  return response;
}

async function tryFetchWikimediaMp3(word: string): Promise<ArrayBuffer | null> {
  const cap = word.charAt(0).toUpperCase() + word.slice(1);
  const low = word.toLowerCase();
  const titles = Array.from(new Set([`File:De-${word}.ogg`, `File:De-${cap}.ogg`, `File:De-${low}.ogg`]));

  const apiUrl =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=videoinfo&viprop=derivatives|url&titles=' +
    encodeURIComponent(titles.join('|'));

  try {
    const metaRes = await fetch(apiUrl, {
      headers: { 'user-agent': WIKI_USER_AGENT }
    });
    if (!metaRes.ok) {
      return null;
    }

    const payload = (await metaRes.json()) as {
      query?: { pages?: Record<string, WikimediaPage> };
    };
    const pages = Object.values(payload.query?.pages ?? {});
    const pageByTitle = new Map<string, WikimediaPage>();
    for (const page of pages) {
      if (page && !('missing' in page) && page.title) {
        pageByTitle.set(page.title.toLowerCase(), page);
      }
    }

    for (const candidate of titles) {
      const hit = pageByTitle.get(candidate.toLowerCase());
      const derivatives = hit?.videoinfo?.[0]?.derivatives ?? [];
      const mp3Derivative = derivatives.find(
        (d) =>
          Boolean(d.src) &&
          (d.type?.toLowerCase().includes('audio/mpeg') || d.src?.toLowerCase().endsWith('.mp3'))
      );
      if (!mp3Derivative?.src) {
        continue;
      }

      const audioRes = await fetch(mp3Derivative.src, {
        headers: { 'user-agent': WIKI_USER_AGENT }
      });
      if (!audioRes.ok) {
        continue;
      }
      const bytes = await audioRes.arrayBuffer();
      if (bytes.byteLength > 500) {
        return bytes;
      }
    }
  } catch {
    return null;
  }

  return null;
}

async function tryFetchGoogleTtsMp3(word: string): Promise<ArrayBuffer | null> {
  const ttsUrl =
    `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=de&q=${encodeURIComponent(word)}`;

  try {
    const res = await fetch(ttsUrl, {
      headers: { 'user-agent': TTS_USER_AGENT }
    });
    if (!res.ok) {
      return null;
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('audio')) {
      return null;
    }
    const bytes = await res.arrayBuffer();
    return bytes.byteLength > 500 ? bytes : null;
  } catch {
    return null;
  }
}
