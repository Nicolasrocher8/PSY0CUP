// Psy0 Cup : fonction serveur "validate".
// Reçoit un score + une capture, la fait lire par Claude, et n'enregistre le score que s'il est validé.
// Secrets nécessaires : ANTHROPIC_API_KEY (à ajouter). SUPABASE_URL, SUPABASE_ANON_KEY et
// SUPABASE_SERVICE_ROLE_KEY sont fournis automatiquement par Supabase.

import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MAX_IMAGE_BYTES = 4_500_000;
const MAX_ATTEMPTS_PER_10_MIN = 12;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    valid: { type: "boolean" },
    score_lu: { anyOf: [{ type: "number" }, { type: "null" }] },
    exercice_reconnu: { anyOf: [{ type: "string" }, { type: "null" }] },
    confiance: { type: "number" },
    raison: { type: "string" },
  },
  required: ["valid", "score_lu", "exercice_reconnu", "confiance", "raison"],
  additionalProperties: false,
};

type Verdict = {
  valid: boolean;
  score_lu: number | null;
  exercice_reconnu: string | null;
  confiance: number;
  raison: string;
};

const anthropic = new Anthropic(); // lit ANTHROPIC_API_KEY

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function prompt(exName: string, unit: string, declared: number): string {
  return [
    "Tu es l'arbitre d'une compétition amicale entre candidats aux sélections Cadets Air France qui s'entraînent sur Pilotest (pilotest.com), étape Psy0.",
    "L'image jointe est une capture d'écran censée prouver un résultat.",
    `Exercice déclaré : « ${exName} ». Unité : ${unit}. Score déclaré : ${declared}.`,
    "Sur Pilotest, l'écran de fin de test affiche un pourcentage de réussite et une classe Stanine (de 1 à 9). Le score à lire est le pourcentage, pas la classe.",
    "Vérifie :",
    "1) L'image montre bien un écran de résultat d'un test d'entraînement (Pilotest ou plateforme équivalente), pas une image sans rapport.",
    "2) Le test affiché correspond plausiblement à l'exercice déclaré (le nom exact peut différer un peu).",
    "3) Lis le score affiché et exprime-le dans la même unité que le score déclaré (par ex. 17/20 avec l'unité % donne 85).",
    "4) Aucun signe évident de retouche (chiffres d'une police ou d'un alignement différents, zones floues ou collées).",
    "valid = true seulement si 1, 2 et 4 sont satisfaits et que le score est lisible.",
    "confiance : entre 0 et 1. raison : une phrase courte en français, en tutoyant le joueur.",
  ].join("\n");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  // --- qui appelle ? ---
  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) return json({ error: "Connecte-toi pour envoyer un score." }, 401);
  const uid = userData.user.id;

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // --- lecture de la requête ---
  let body: { exercise_id?: string; score?: number; image_base64?: string; media_type?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Requête illisible." }, 400);
  }
  const declared = Number(body.score);
  const mediaType = String(body.media_type || "image/jpeg");
  if (!body.exercise_id || !Number.isFinite(declared) || !body.image_base64) {
    return json({ error: "Il manque l'exo, le score ou la capture." }, 400);
  }
  if (!ALLOWED_TYPES.has(mediaType)) return json({ error: "Format d'image non accepté (JPEG, PNG ou WebP)." }, 400);

  let bytes: Uint8Array;
  try {
    bytes = b64ToBytes(body.image_base64);
  } catch {
    return json({ error: "Image corrompue." }, 400);
  }
  if (bytes.length > MAX_IMAGE_BYTES) return json({ error: "Image trop lourde (4,5 Mo max)." }, 413);

  // --- fenêtre de compétition ---
  const { data: comp } = await admin.from("competition").select("open_at, close_at").eq("id", 1).single();
  const now = Date.now();
  if (!comp || now < Date.parse(comp.open_at) || now > Date.parse(comp.close_at)) {
    return json({ error: "La compétition n'est pas ouverte en ce moment." }, 403);
  }

  // --- exercice ---
  const { data: exo } = await admin
    .from("exercises")
    .select("id, name, unit, higher_is_better")
    .eq("id", body.exercise_id)
    .single();
  if (!exo) return json({ error: "Exercice inconnu." }, 400);

  // --- anti-abus : cadence et capture réutilisée ---
  const since = new Date(now - 10 * 60 * 1000).toISOString();
  const { count } = await admin
    .from("attempts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", uid)
    .gte("created_at", since);
  if ((count ?? 0) >= MAX_ATTEMPTS_PER_10_MIN) {
    return json({ error: "Trop d'envois d'affilée. Attends quelques minutes." }, 429);
  }

  const hash = await sha256Hex(bytes);
  const { data: reused } = await admin
    .from("attempts")
    .select("user_id")
    .eq("image_hash", hash)
    .eq("accepted", true)
    .neq("user_id", uid)
    .limit(1);
  if (reused && reused.length) {
    await admin.from("attempts").insert({
      user_id: uid, exercise_id: exo.id, declared, read_score: null, accepted: false,
      reason: "Capture déjà utilisée par un autre joueur.", image_hash: hash,
    });
    return json({ accepted: false, reason: "Cette capture a déjà été envoyée par un autre joueur." });
  }

  // --- arbitrage par Claude ---
  let verdict: Verdict;
  try {
    const response = await anthropic.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: VERDICT_SCHEMA },
      },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: body.image_base64 } },
            { type: "text", text: prompt(exo.name, exo.unit, declared) },
          ],
        },
      ],
    });

    if (response.stop_reason === "refusal") {
      return json({ error: "L'arbitre IA a refusé d'analyser cette image. Essaie une autre capture." }, 422);
    }
    const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    verdict = JSON.parse(text) as Verdict;
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return json({ error: "L'arbitre IA est saturé, réessaie dans une minute." }, 503);
    }
    if (err instanceof SyntaxError) {
      return json({ error: "Réponse de l'arbitre IA illisible, réessaie." }, 502);
    }
    if (err instanceof Anthropic.APIError) {
      console.error("Anthropic API error", err.status, err.message);
      return json({ error: "L'arbitre IA est indisponible pour le moment." }, 502);
    }
    console.error(err);
    return json({ error: "Erreur inattendue pendant l'arbitrage." }, 500);
  }

  const read = typeof verdict.score_lu === "number" ? verdict.score_lu : NaN;
  const matches = Number.isFinite(read) && Math.abs(read - declared) <= Math.max(0.01, Math.abs(declared) * 0.005);
  const accepted = verdict.valid === true && matches && verdict.confiance >= 0.6;

  let reason = String(verdict.raison || "").slice(0, 300);
  if (!accepted && verdict.valid && !Number.isFinite(read)) reason = "Score illisible sur la capture. " + reason;
  if (!accepted && Number.isFinite(read) && !matches) {
    reason = `L'arbitre lit ${read}, tu as déclaré ${declared}. ` + reason;
  }

  await admin.from("attempts").insert({
    user_id: uid, exercise_id: exo.id, declared,
    read_score: Number.isFinite(read) ? read : null, accepted, reason, image_hash: hash,
  });

  if (!accepted) return json({ accepted: false, read_score: Number.isFinite(read) ? read : null, reason });

  // --- record ? ---
  const { data: current } = await admin
    .from("results")
    .select("score, proof_path")
    .eq("user_id", uid)
    .eq("exercise_id", exo.id)
    .maybeSingle();
  const prev = current ? Number(current.score) : null;
  const isRecord = prev === null || (exo.higher_is_better ? declared > prev : declared < prev);
  if (!isRecord) return json({ accepted: true, new_record: false, previous: prev, reason });

  const ext = mediaType === "image/png" ? "png" : mediaType === "image/webp" ? "webp" : "jpg";
  const path = `${uid}/${exo.id}-${now}.${ext}`;
  const up = await admin.storage.from("proofs").upload(path, bytes, { contentType: mediaType, upsert: false });
  if (up.error) {
    console.error(up.error);
    return json({ error: "Score validé mais la capture n'a pas pu être enregistrée. Réessaie." }, 500);
  }

  const { error: upsertErr } = await admin.from("results").upsert({
    user_id: uid, exercise_id: exo.id, score: declared, proof_path: path,
    image_hash: hash, verdict: reason, updated_at: new Date(now).toISOString(),
  });
  if (upsertErr) {
    console.error(upsertErr);
    return json({ error: "Score validé mais pas enregistré. Réessaie." }, 500);
  }
  if (current?.proof_path) await admin.storage.from("proofs").remove([current.proof_path]);

  return json({ accepted: true, new_record: true, previous: prev, reason });
});
