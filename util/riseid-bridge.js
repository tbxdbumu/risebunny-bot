/**
 * RiseBunny (Discord) ↔ RiseID / RiseBrawlBot (Telegram) internal bridge.
 *
 * Server-to-server calls only: the shared secret never reaches Discord clients.
 * Configure in .env:
 *   RISEID_API_BASE=http://127.0.0.1:5080
 *   RISEID_INTERNAL_SECRET=<same value as RiseID.Api GameServer:SharedSecret>
 */
const API_BASE = (process.env.RISEID_API_BASE || "http://127.0.0.1:5080").replace(/\/+$/, "");
const API_SECRET = process.env.RISEID_INTERNAL_SECRET || "change-me";

async function call(method, path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(API_BASE + path, {
      method,
      headers: {
        "X-RiseID-Internal": API_SECRET,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      return { ok: false, code: `http_${res.status}`, message: data?.message || `HTTP ${res.status}` };
    }
    return data;
  } catch (err) {
    const timedOut = err?.name === "AbortError";
    return {
      ok: false,
      code: timedOut ? "timeout" : "network",
      message: timedOut ? "RiseID API timeout" : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeLang(lang) {
  const l = String(lang || "").toLowerCase();
  if (l.startsWith("tr")) return "tr";
  if (l.startsWith("ru")) return "ru";
  return "en";
}

module.exports = { call, normalizeLang, API_BASE };
