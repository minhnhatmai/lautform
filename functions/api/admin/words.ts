import { PagesContext, jsonResponse } from '../_types';

interface AdminWordRow {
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

function mapAdminRow(row: AdminWordRow) {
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

function authorizeAdmin(context: PagesContext): Response | null {
  const { request, env } = context;
  if (!env.DB || !env.ADMIN_TOKEN) {
    return jsonResponse(
      { error: 'Moderation backend requires D1 DB binding and ADMIN_TOKEN secret' },
      503
    );
  }

  const authHeader = request.headers.get('authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || token !== env.ADMIN_TOKEN.trim()) {
    return jsonResponse({ error: 'Unauthorized admin token' }, 401);
  }
  return null;
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const authError = authorizeAdmin(context);
  if (authError) return authError;

  const { request, env } = context;
  const url = new URL(request.url);
  const statusParam = url.searchParams.get('status') ?? 'pending';

  const baseSelect = `SELECT id, phoneme_id, word, ipa, meaning_vi, meaning_de, meaning_en,
    highlighted_grapheme, contributor_name, status, created_at FROM community_words`;

  const stmt =
    statusParam === 'all'
      ? env.DB!.prepare(`${baseSelect} ORDER BY datetime(created_at) DESC LIMIT 300`)
      : env.DB!.prepare(
          `${baseSelect} WHERE status = ? ORDER BY datetime(created_at) DESC LIMIT 300`
        ).bind(statusParam);

  const { results } = await stmt.all<AdminWordRow>();
  return jsonResponse({ words: results.map(mapAdminRow) });
}

export async function onRequestPatch(context: PagesContext): Promise<Response> {
  const authError = authorizeAdmin(context);
  if (authError) return authError;

  let body: Record<string, unknown>;
  try {
    body = (await context.request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const id = String(body['id'] ?? '').trim();
  const status = String(body['status'] ?? '').trim();
  if (!id || (status !== 'approved' && status !== 'rejected')) {
    return jsonResponse({ error: 'Expected valid id and status (approved|rejected)' }, 400);
  }

  const result = await context.env
    .DB!.prepare(`UPDATE community_words SET status = ? WHERE id = ?`)
    .bind(status, id)
    .run();

  return jsonResponse({ updated: result.success, id, status });
}

export async function onRequestDelete(context: PagesContext): Promise<Response> {
  const authError = authorizeAdmin(context);
  if (authError) return authError;

  const url = new URL(context.request.url);
  const id = url.searchParams.get('id')?.trim();
  if (!id) {
    return jsonResponse({ error: 'Missing id query parameter' }, 400);
  }

  const result = await context.env
    .DB!.prepare(`DELETE FROM community_words WHERE id = ?`)
    .bind(id)
    .run();

  return jsonResponse({ deleted: result.success, id });
}
