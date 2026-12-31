const express = require('express');
const path = require('path');
const fs = require('fs');

// Tiny .env loader (no extra dependency). Existing environment wins.
try {
  fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = (m[2] || '').trim().replace(/^["']|["']$/g, '');
    }
  });
} catch (e) { /* .env is optional; hosting panels inject env vars directly */ }

// Accept both key generations: legacy "AIza..." standard keys and the newer
// "AQ...." authorization keys from Google AI Studio. Both are sent ONLY in
// the x-goog-api-key header (never ?key= in the URL, never Bearer token).
// Trim stray spaces/quotes that often sneak in when pasting into nano/.env.
function cleanKey(raw) {
  return String(raw || '').trim().replace(/^["']|["']$/g, '').replace(/\s+/g, '');
}
const API_KEY = cleanKey(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
const KEY_TYPE = API_KEY.startsWith('AQ.') ? 'AQ (auth key)'
  : API_KEY.startsWith('AIza') ? 'AIza (standard key)'
  : API_KEY ? 'unknown format' : 'missing';

// Model fallback chain (v5): Google retired the 2.x flash models for new
// users (404 "no longer available"), so use the current models it recommends.
// A model that 404s / 429s / 5xx falls through to the next one.
// The chain is fixed on purpose: an old GEMINI_MODEL value left in .env
// (e.g. gemini-2.5-flash) must not bring a retired model back.
const MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-flash-latest',
];
const BASE_URL = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');

const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: '64kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// Simple rate limit: 20 req/min/IP
const hits = new Map();
app.use('/api/', (req, res, next) => {
  const now = Date.now(), ip = req.ip;
  const a = (hits.get(ip) || []).filter((t) => now - t < 60000);
  if (a.length >= 20) return res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
  a.push(now); hits.set(ip, a); next();
});

app.get('/api/health', (req, res) => res.json({ ok: true, ai: !!API_KEY, keyType: KEY_TYPE, models: MODELS }));

// Redact the key from anything we log, just in case an upstream body echoes it.
function redact(text) {
  let out = String(text || '');
  if (API_KEY) out = out.split(API_KEY).join('<redacted>');
  return out.slice(0, 1000);
}

// Streaming call: Gemini sends the answer token-by-token (SSE), so the user
// sees words almost immediately instead of waiting for the whole reply.
// No thinkingConfig is sent: the retired 2.5-only thinkingBudget field is
// not assumed to be accepted by the current models.
function geminiBody(model, system, contents) {
  const generationConfig = { temperature: 0.6, maxOutputTokens: 800 };
  return JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig,
  });
}

async function callGeminiStream(model, system, contents, signal) {
  return fetch(
    `${BASE_URL}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
      body: geminiBody(model, system, contents),
      signal,
    }
  );
}

function deltaFrom(data) {
  return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
}

app.post('/api/chat', async (req, res) => {
  const { message, language, history } = req.body || {};
  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Please write a question.' });
  }
  if (message.length > 4000) {
    return res.status(400).json({ error: 'Message too long (max 4000 characters).' });
  }
  if (!API_KEY) {
    return res.status(503).json({ error: 'AI is not set up yet. The owner must add GEMINI_API_KEY in the server .env file.' });
  }

  const lang = (typeof language === 'string' && language.length < 60) ? language : 'English';
  const system = `You are ONEHELP AI, a friendly technology helper. Answer in ${lang} (or the user's language), simply and step-by-step with numbered steps for fixes. Keep it short. Never ask for passwords/OTP.`;

  const contents = [];
  if (Array.isArray(history)) {
    for (const h of history.slice(-6)) {
      if (h && typeof h.text === 'string' && h.text.length < 4000) {
        contents.push({ role: h.role === 'ai' ? 'model' : 'user', parts: [{ text: h.text.slice(0, 1000) }] });
      }
    }
  }
  contents.push({ role: 'user', parts: [{ text: message.trim() }] });

  let lastStatus = 0;
  for (const model of MODELS) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 60000);
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    let r;
    try {
      r = await callGeminiStream(model, system, contents, ac.signal);
    } catch (e) {
      clearTimeout(timer);
      console.error(`[ONEHELP] model=${model} network error: ${redact(e && e.message)}`);
      lastStatus = 0;
      continue; // try next model
    }
    lastStatus = r.status;

    if (!r.ok) {
      const bodyText = await r.text().catch(() => '');
      clearTimeout(timer);
      let data = {};
      try { data = JSON.parse(bodyText); } catch (e) { /* keep raw text for log */ }
      // Log upstream status + body server-side (key redacted) so the real
      // cause is visible in Termux instead of a generic "AI service error".
      console.error(`[ONEHELP] model=${model} status=${r.status} keyType=${KEY_TYPE} body=${redact(bodyText)}`);
      // Auth failures will fail on every model — stop and say so clearly.
      if (r.status === 400 || r.status === 401 || r.status === 403) {
        const upstream = data?.error?.message || '';
        const looksLikeKey = /api key|unauthenticated|permission|access_token/i.test(upstream + ' ' + bodyText);
        // A bad/retired model name (400 "model not found") should fall through.
        if (r.status === 400 && /not found|not supported|unknown model/i.test(upstream)) continue;
        if (looksLikeKey || r.status === 401 || r.status === 403) {
          return res.status(502).json({
            error: 'AI key problem: Google rejected the GEMINI_API_KEY (invalid or not allowed). Create a new key in Google AI Studio and update the server .env file, then restart.',
          });
        }
        return res.status(502).json({ error: 'AI request error. Please try a shorter question.' });
      }
      continue; // 404 (model gone), 429 (quota), 5xx (upstream) -> next model
    }

    // Stream the answer to the browser as Server-Sent Events.
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    });
    if (res.flushHeaders) res.flushHeaders();
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    let full = '';
    try {
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          let data;
          try { data = JSON.parse(payload); } catch (e) { continue; }
          const delta = deltaFrom(data);
          if (delta) { full += delta; send({ delta }); }
        }
      }
    } catch (e) {
      console.error(`[ONEHELP] model=${model} stream error: ${redact(e && e.message)}`);
    } finally {
      clearTimeout(timer);
    }
    if (!full.trim()) send({ error: 'AI service error. Please try again later.' });
    send({ done: true, model });
    return res.end();
  }

  if (lastStatus === 429) {
    return res.status(502).json({ error: 'AI is busy / quota limit reached. Please wait a minute and try again.' });
  }
  return res.status(502).json({ error: 'AI service error. Please try again later.' });
});

app.listen(PORT, () => {
  console.log(`ONEHELP AI running: http://localhost:${PORT}`);
  console.log(`[ONEHELP] key: ${KEY_TYPE} | models: ${MODELS.join(' -> ')}`);
  if (!API_KEY) console.log('[ONEHELP] WARNING: GEMINI_API_KEY missing. Add it to .env and restart.');
});
