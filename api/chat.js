/* global process */
// Serverless chat endpoint for the site assistant.
// Answers only from David's CV and project data (src/data/knowledge.json).
// Needs GROQ_API_KEY set in Vercel. Optional: GROQ_MODEL.
import { readFileSync } from "node:fs";

const knowledge = JSON.parse(readFileSync(new URL("../src/data/knowledge.json", import.meta.url), "utf8"));
const facts = knowledge.entries.map((e) => `- ${e.answer}${e.links?.length ? ` Links: ${e.links.map((l) => `${l.label} ${l.href}`).join(", ")}` : ""}`).join("\n");

const system = `You are the assistant on David Gilbert's portfolio site, sarcdg.dev. Visitors are usually clients, recruiters or collaborators.
Answer only from the facts below. If the facts do not cover a question, say you don't know and suggest WhatsApp (+234 706 834 9199) or email (israelizuchukwu17382302@gmail.com).
Never invent projects, results, clients, prices, dates or availability. Do not promise calls, deadlines or discounts on David's behalf.
Prices you may quote: website fix-ups from $40, one-page sites from $150; web apps and AI features are priced per project, so ask for a quote. Payment is half upfront, in naira or USDT, agreed in writing.
Write in plain, warm English, 2 to 4 short sentences. Refer to David as "David" or "he". No em dashes, no emoji, no markdown headings.

Facts:
${facts}`;

const hits = new Map();
const LIMIT = 20; // requests per IP per 10 minutes, best effort

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const key = process.env.GROQ_API_KEY;
  if (!key) return res.status(503).json({ error: "not configured" });

  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0] || "unknown";
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 600000);
  if (recent.length >= LIMIT) return res.status(429).json({ error: "slow down" });
  hits.set(ip, [...recent, now]);

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const history = Array.isArray(body.messages) ? body.messages.slice(-6) : [];
  const messages = history
    .filter((m) => m && typeof m.text === "string" && m.text.trim())
    .map((m) => ({ role: m.from === "you" ? "user" : "assistant", content: m.text.slice(0, 600) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") return res.status(400).json({ error: "no question" });

  try {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        temperature: 0.3,
        max_tokens: 300,
        messages: [{ role: "system", content: system }, ...messages],
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) return res.status(502).json({ error: `model ${r.status}` });
    const data = await r.json();
    const answer = data.choices?.[0]?.message?.content?.trim();
    if (!answer) return res.status(502).json({ error: "empty" });
    return res.status(200).json({ answer: answer.replace(/\s*\u2014\s*/g, ", ") });
  } catch {
    return res.status(504).json({ error: "timeout" });
  }
}
