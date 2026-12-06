import { PagesContext, jsonResponse } from './_types';
import { SupportedLang, translateWordMeanings } from './_translate';

interface WordRow {
  id: string;
  phoneme_id: string;
  word: string;
  ipa: string;
  meaning_vi: string;
  meaning_de: string;
  meaning_en: string;
  highlighted_grapheme: string;
  contributor_name: string;
  status: string;
  created_at: string;
}

function mapRow(row: WordRow) {
  return {
    id: row.id,
    phonemeId: row.phoneme_id,
    word: row.word,
    ipa: row.ipa,
    meaningVi: row.meaning_vi,
    meaningDe: row.meaning_de,
    meaningEn: row.meaning_en,
    highlightedGrapheme: row.highlighted_grapheme,
    contributorName: row.contributor_name,
    status: row.status,
    createdAt: row.created_at
  };
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env } = context;

  if (!env.DB) {
    return jsonResponse({ cloudEnabled: false, words: [] });
  }

  const url = new URL(request.url);
  const phonemeId = url.searchParams.get('phonemeId')?.trim();

  try {
    const query = phonemeId
      ? env.DB.prepare(
          `SELECT id, phoneme_id, word, ipa, meaning_vi, meaning_de, meaning_en,
                  highlighted_grapheme, contributor_name, status, created_at
           FROM community_words
           WHERE status = 'approved' AND phoneme_id = ?
           ORDER BY datetime(created_at) DESC
           LIMIT 200`
        ).bind(phonemeId)
      : env.DB.prepare(
          `SELECT id, phoneme_id, word, ipa, meaning_vi, meaning_de, meaning_en,
                  highlighted_grapheme, contributor_name, status, created_at
           FROM community_words
           WHERE status = 'approved'
           ORDER BY datetime(created_at) DESC
           LIMIT 500`
        );

    const { results } = await query.all<WordRow>();
    return jsonResponse({
      cloudEnabled: true,
      words: results.map(mapRow)
    });
  } catch {
    return jsonResponse({ cloudEnabled: false, words: [] });
  }
}

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const { request, env } = context;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const phonemeId = String(body['phonemeId'] ?? '').trim();
  const word = String(body['word'] ?? '').trim();
  const ipa = String(body['ipa'] ?? '').trim();
  const meaning = String(body['meaning'] ?? '').trim();
  const lang = String(body['lang'] ?? 'en').trim();
  const highlightedGrapheme = String(body['highlightedGrapheme'] ?? '').trim();
  const contributorName = String(body['contributorName'] ?? 'Community').trim() || 'Community';

  if (!phonemeId || phonemeId.length > 40 || !/^[a-z0-9_]+$/i.test(phonemeId)) {
    return jsonResponse({ error: 'Invalid phonemeId' }, 400);
  }
  if (word.length < 1 || word.length > 40) {
    return jsonResponse({ error: 'Word must be 1–40 characters' }, 400);
  }
  if (meaning.length < 1 || meaning.length > 120) {
    return jsonResponse({ error: 'Meaning must be 1–120 characters' }, 400);
  }
  if (ipa.length > 50 || highlightedGrapheme.length > 10 || contributorName.length > 30) {
    return jsonResponse({ error: 'Optional field exceeds max length' }, 400);
  }

  const id = crypto.randomUUID();
  const sourceLang: SupportedLang =
    lang === 'vi' || lang === 'de' || lang === 'en' ? lang : 'en';

  const { meaningVi, meaningDe, meaningEn } = await translateWordMeanings({
    word,
    meaning,
    sourceLang,
    ai: env.AI
  });

  if (!env.DB) {
    return jsonResponse({
      cloudEnabled: false,
      status: 'local',
      word: {
        id,
        phonemeId,
        word,
        ipa,
        meaningVi,
        meaningDe,
        meaningEn,
        highlightedGrapheme,
        contributorName,
        status: 'local',
        createdAt: new Date().toISOString()
      }
    });
  }

  try {
    const existing = await env.DB.prepare(
      `SELECT id FROM community_words
       WHERE phoneme_id = ? AND LOWER(word) = LOWER(?) AND status != 'rejected'
       LIMIT 1`
    )
      .bind(phonemeId, word)
      .first<{ id: string }>();

    if (existing) {
      return jsonResponse({ error: 'Word already submitted for this phoneme' }, 409);
    }

    await env.DB.prepare(
      `INSERT INTO community_words
         (id, phoneme_id, word, ipa, meaning_vi, meaning_de, meaning_en,
          highlighted_grapheme, contributor_name, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
    )
      .bind(
        id,
        phonemeId,
        word,
        ipa,
        meaningVi,
        meaningDe,
        meaningEn,
        highlightedGrapheme,
        contributorName
      )
      .run();

    return jsonResponse(
      {
        cloudEnabled: true,
        status: 'pending',
        word: {
          id,
          phonemeId,
          word,
          ipa,
          meaningVi,
          meaningDe,
          meaningEn,
          highlightedGrapheme,
          contributorName,
          status: 'pending',
          createdAt: new Date().toISOString()
        }
      },
      201
    );
  } catch {
    return jsonResponse({ error: 'Failed to store submission in D1' }, 500);
  }
}
