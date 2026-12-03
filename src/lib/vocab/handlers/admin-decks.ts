import { publicError } from "@/lib/http/public-error";
import { jsonReadError, readJsonLimited } from "@/lib/http/read-json";
import { sharedRateLimit } from "@/lib/shared-rate-limit";
import { jsonResponse, requireStaff, restFetch } from "../rest";

type DeckPatch = { title?: unknown };

type CardPatch = {
  word?: unknown;
  part_of_speech?: unknown;
  definition?: unknown;
  dsat_passage?: unknown;
  roots_etymology?: unknown;
  synonyms?: unknown;
  sat_traps?: unknown;
  difficulty_tier?: unknown;
  example_sentence?: unknown;
  antonym?: unknown;
  set_label?: unknown;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function handleVocabAdminDeck(
  request: Request,
  env: unknown,
  deckId: string,
): Promise<Response> {
  const auth = await requireStaff(request, env);
  if (!auth.ok) return auth.response;
  if (!UUID_RE.test(deckId)) return jsonResponse({ error: "Invalid deck ID" }, 400);

  const limit = await sharedRateLimit(env, `vocab-admin:${auth.user.id}`, 60, 20);
  if (!limit.ok) {
    return jsonResponse(
      { error: "Too many requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(limit.retryAfter || 5) } },
    );
  }

  if (request.method === "PATCH") {
    const read = await readJsonLimited<DeckPatch>(request, 65_536);
    if (!read.ok) return jsonResponse(jsonReadError(read.status), read.status);
    const body = read.value ?? {};
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return jsonResponse({ error: "title required" }, 400);

    const patch = await restFetch(
      auth.config,
      auth.token,
      `vocab_decks?id=eq.${encodeURIComponent(deckId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title }),
        headers: { Prefer: "return=representation" },
      },
    );
    if (patch.error) {
      return jsonResponse(
        { error: publicError("vocab/admin-deck/patch", patch.error, "Could not update deck.") },
        patch.status,
      );
    }
    const deckRows = (patch.data ?? []) as { id: string }[];
    return jsonResponse({ deck: deckRows[0] ?? null });
  }

  if (request.method === "DELETE") {
    const del = await restFetch(
      auth.config,
      auth.token,
      `vocab_decks?id=eq.${encodeURIComponent(deckId)}`,
      {
        method: "DELETE",
      },
    );
    if (del.error) {
      return jsonResponse(
        { error: publicError("vocab/admin-deck/delete", del.error, "Could not delete deck.") },
        del.status,
      );
    }
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: "Method not allowed" }, 405);
}

export async function handleVocabAdminCard(
  request: Request,
  env: unknown,
  cardId: string,
): Promise<Response> {
  const auth = await requireStaff(request, env);
  if (!auth.ok) return auth.response;
  if (!UUID_RE.test(cardId)) return jsonResponse({ error: "Invalid card ID" }, 400);

  const limit = await sharedRateLimit(env, `vocab-admin:${auth.user.id}`, 60, 20);
  if (!limit.ok) {
    return jsonResponse(
      { error: "Too many requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(limit.retryAfter || 5) } },
    );
  }

  if (request.method === "PATCH") {
    const read = await readJsonLimited<CardPatch>(request, 65_536);
    if (!read.ok) return jsonResponse(jsonReadError(read.status), read.status);
    const body = read.value ?? {};

    const patch: Record<string, unknown> = {};
    if (typeof body.word === "string") patch.word = body.word.trim();
    if (typeof body.part_of_speech === "string") patch.part_of_speech = body.part_of_speech.trim();
    if (typeof body.definition === "string") patch.definition = body.definition.trim();
    if (typeof body.dsat_passage === "string") patch.dsat_passage = body.dsat_passage.trim();
    if (typeof body.roots_etymology === "string") patch.roots_etymology = body.roots_etymology.trim();
    if (typeof body.sat_traps === "string") patch.sat_traps = body.sat_traps.trim();
    if (typeof body.difficulty_tier === "string") patch.difficulty_tier = body.difficulty_tier;
    if (typeof body.example_sentence === "string") patch.example_sentence = body.example_sentence.trim();
    if (typeof body.antonym === "string") patch.antonym = body.antonym.trim();
    if (typeof body.set_label === "string") patch.set_label = body.set_label.trim();
    if (Array.isArray(body.synonyms)) {
      patch.synonyms = body.synonyms.filter((s): s is string => typeof s === "string");
    }

    if (Object.keys(patch).length === 0) {
      return jsonResponse({ error: "No fields to update" }, 400);
    }

    const result = await restFetch(
      auth.config,
      auth.token,
      `vocab_cards?id=eq.${encodeURIComponent(cardId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
        headers: { Prefer: "return=representation" },
      },
    );
    if (result.error) {
      return jsonResponse(
        { error: publicError("vocab/admin-card/patch", result.error, "Could not update card.") },
        result.status,
      );
    }
    const cardRows = (result.data ?? []) as { id: string }[];
    return jsonResponse({ card: cardRows[0] ?? null });
  }

  if (request.method === "DELETE") {
    const del = await restFetch(
      auth.config,
      auth.token,
      `vocab_cards?id=eq.${encodeURIComponent(cardId)}`,
      {
        method: "DELETE",
      },
    );
    if (del.error) {
      return jsonResponse(
        { error: publicError("vocab/admin-card/delete", del.error, "Could not delete card.") },
        del.status,
      );
    }
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: "Method not allowed" }, 405);
}
