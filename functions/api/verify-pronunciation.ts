import { PagesContext, arrayBufferToBase64, jsonResponse } from './_types';

const MAX_AUDIO_BYTES = 2_500_000;

function normalizeGermanStrict(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function normalizeGermanFolded(input: string): string {
  return normalizeGermanStrict(input)
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 'ss');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return Math.max(0, 1 - levenshtein(a, b) / maxLen);
}

function compareTargetWord(
  targetWord: string,
  transcript: string
): { wordMatchScore: number; exactMatch: boolean; umlautMismatch: boolean } {
  const cleanTarget = normalizeGermanStrict(targetWord);
  const cleanTranscript = normalizeGermanStrict(transcript);
  if (!cleanTarget || !cleanTranscript) {
    return { wordMatchScore: 0, exactMatch: false, umlautMismatch: false };
  }

  const tokens = cleanTranscript.split(/\s+/).filter(Boolean);
  let bestStrict = similarity(cleanTarget, cleanTranscript);
  for (const tok of tokens) {
    bestStrict = Math.max(bestStrict, similarity(cleanTarget, tok));
  }

  const foldedTarget = normalizeGermanFolded(targetWord);
  const foldedTokens = normalizeGermanFolded(transcript).split(/\s+/).filter(Boolean);
  let bestFolded = similarity(foldedTarget, normalizeGermanFolded(transcript));
  for (const tok of foldedTokens) {
    bestFolded = Math.max(bestFolded, similarity(foldedTarget, tok));
  }

  const exactMatch = bestStrict >= 0.99;
  const umlautMismatch = !exactMatch && bestFolded >= 0.92 && bestStrict < 0.92;
  const wordMatchScore = Math.round(
    (umlautMismatch ? Math.min(bestStrict, 0.72) : bestStrict) * 100
  );

  return { wordMatchScore, exactMatch, umlautMismatch };
}

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const { request, env } = context;

  if (!env.AI) {
    return jsonResponse({ aiAvailable: false, reason: 'ai_not_bound' });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: 'Invalid multipart/form-data payload' }, 400);
  }

  const audioEntry = formData.get('audio');
  if (!audioEntry || typeof audioEntry === 'string') {
    return jsonResponse({ error: 'Missing audio file' }, 400);
  }

  const audioBlob = audioEntry as Blob;
  if (audioBlob.size <= 0 || audioBlob.size > MAX_AUDIO_BYTES) {
    return jsonResponse(
      { error: 'Audio size must be between 1 byte and 2.5 MB' },
      400
    );
  }

  const targetWord = String(formData.get('targetWord') ?? '').trim().slice(0, 60);
  const phonemeSymbol = String(formData.get('phonemeSymbol') ?? '').trim().slice(0, 20);
  const mode = String(formData.get('mode') ?? 'word');

  try {
    const buffer = await audioBlob.arrayBuffer();
    const base64Audio = arrayBufferToBase64(buffer);
    const prompt =
      mode === 'word' && targetWord
        ? `Deutsch, Standardaussprache: ${targetWord}`
        : `Deutsch IPA ${phonemeSymbol}`;

    let aiResult: Record<string, unknown>;
    try {
      aiResult = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
        audio: base64Audio,
        language: 'de',
        initial_prompt: prompt
      });
    } catch {
      aiResult = await env.AI.run('@cf/openai/whisper', {
        audio: base64Audio,
        language: 'de',
        initial_prompt: prompt
      });
    }

    const transcript = String(aiResult['text'] ?? '').trim();
    const matchInfo =
      targetWord && mode === 'word'
        ? compareTargetWord(targetWord, transcript)
        : { wordMatchScore: 0, exactMatch: false, umlautMismatch: false };

    return jsonResponse({
      aiAvailable: true,
      transcript,
      wordMatchScore: matchInfo.wordMatchScore,
      exactMatch: matchInfo.exactMatch,
      umlautMismatch: matchInfo.umlautMismatch
    });
  } catch {
    return jsonResponse({ aiAvailable: false, reason: 'quota_or_error' });
  }
}
