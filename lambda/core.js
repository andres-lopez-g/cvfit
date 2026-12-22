"use strict";

/**
 * CVFit — logica pura (sin AWS SDK) para poder testearla con `node --test`.
 */

const MAX_TIP_CHARS = 200;

const round = (value, decimals) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify(body),
});

function parseBody(event) {
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body || "", "base64").toString("utf8")
    : event.body || "{}";

  return JSON.parse(raw);
}

/** Saca el JSON de la respuesta aunque venga con ```json o texto alrededor. */
function extractJson(text) {
  const clean = String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();

  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("NO_JSON_IN_RESPONSE");
  }

  return JSON.parse(clean.slice(start, end + 1));
}

/** Recorta el tip a 200 caracteres sin cortar una palabra al medio. */
function clampTip(value, maxChars = MAX_TIP_CHARS) {
  const text = String(value || "")
    .replace(/\s+/g, " ")
    .trim();

  if (text.length <= maxChars) return text;

  const cut = text.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut}…`;
}

function toStringList(value, max) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim().slice(0, 300))
    .slice(0, max);
}

function normalize(raw) {
  const score = Number(raw.match_score);
  const cv = typeof raw.cv_adapted === "string" ? raw.cv_adapted.trim() : "";

  if (!cv) throw new Error("EMPTY_CV");

  return {
    match_score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : 0,
    cv_adapted: cv,
    changes: toStringList(raw.changes, 5),
    missing_keywords: toStringList(raw.missing_keywords, 8),
    interview_tip: clampTip(raw.interview_tip),
  };
}

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Guardarrail anti-invencion: palabras que el modelo marco como faltantes y
 * que, sin embargo, aparecen en el CV adaptado pero no en el CV original.
 */
function findFabrications(cv, adapted, missing) {
  const cvText = normalizeText(cv);
  const adaptedText = normalizeText(adapted);

  return (missing || []).filter((keyword) => {
    const needle = normalizeText(keyword).trim();
    return needle.length >= 3 && adaptedText.includes(needle) && !cvText.includes(needle);
  });
}

function buildUserPrompt(cv, job, isPdf) {
  const cvBlock = isPdf
    ? "CV DEL CANDIDATO: es el documento PDF adjunto."
    : ["CV DEL CANDIDATO:", "<<<CV", cv, "CV>>>"].join("\n");

  return [
    "OFERTA DE TRABAJO:",
    "<<<OFERTA",
    job,
    "OFERTA>>>",
    "",
    cvBlock,
    "",
    "Devolve el objeto JSON con el esquema indicado.",
  ].join("\n");
}

function textOf(response) {
  return (response.output?.message?.content || [])
    .map((block) => block.text || "")
    .join("");
}

module.exports = {
  MAX_TIP_CHARS,
  round,
  json,
  parseBody,
  extractJson,
  clampTip,
  toStringList,
  normalize,
  normalizeText,
  findFabrications,
  buildUserPrompt,
  textOf,
};
