// Lyrics helper: runs on your PC, searches the web for each song and reads the lyrics
// from the first good result, using a real Chrome/Edge browser (Playwright).
//
// Start:  npm install   (first time only)
//         npm start     (or double-click start-lyrics-helper.bat)
// Then open http://localhost:3000

const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SKIP_SITES = /youtube\.|youtu\.be|facebook\.|instagram\.|spotify\.|jiosaavn\.|gaana\.|wynk\.|apple\.com|amazon\.|pinterest\.|twitter\.|x\.com|paroles-musique/i;
const MAX_RESULTS_TO_TRY = 5;

// ---------- matching helpers ----------
const normalize = (s) => String(s || "").toLowerCase().replace(/[​-‍﻿]/g, "").replace(/[^ఀ-౿a-z]/g, "");
function bigrams(s) {
  const m = new Map();
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
  return m;
}
function dice(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b);
  let overlap = 0;
  A.forEach((c, g) => { overlap += Math.min(c, B.get(g) || 0); });
  return (2 * overlap) / (a.length + b.length - 2);
}
// How well the lyrics' opening lines match the song title (0..1).
function relevance(title, lyrics) {
  const t = normalize(title);
  const lines = lyrics.split("\n").filter(Boolean).slice(0, 12);
  return Math.max(0, ...lines.map((l) => dice(t, normalize(l).slice(0, t.length + 4))));
}

// Keep only real lyric lines: Telugu text, no site headings or mostly-English lines.
function cleanLyrics(text) {
  const out = [];
  for (let line of String(text || "").split("\n")) {
    line = line.replace(/\s+/g, " ").trim();
    if (!line) { if (out.length && out[out.length - 1] !== "") out.push(""); continue; }
    const telugu = (line.match(/[ఀ-౿]/g) || []).length;
    const latin = (line.match(/[A-Za-z]/g) || []).length;
    if (telugu < 3) continue;                                  // stray letters / English-only lines
    if (latin > telugu * 0.3) continue;                        // "… – Song Lyrics", transliteration headings
    if (/»|https?:|www\.|©|lyrics|download|mp3/i.test(line)) continue;
    if (out.length && out[out.length - 1] === line && line.length < 4) continue;
    out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

// Runs inside the web page: find the block that holds most of the Telugu text.
function extractInPage() {
  const TEL = /[ఀ-౿]/g;
  const count = (el) => ((el.innerText || "").match(TEL) || []).length;
  document.querySelectorAll(
    "script,style,noscript,nav,header,footer,aside,form,iframe,button,#comments,.comments,.sidebar,.widget,[class*='related'],[class*='comment'],[class*='share'],[class*='breadcrumb']"
  ).forEach((e) => e.remove());
  let node = document.body;
  let total = count(node);
  if (total < 40) return "";
  for (;;) {
    let next = null;
    for (const child of node.children) { if (count(child) >= total * 0.8) { next = child; break; } }
    if (!next) break;
    node = next;
    total = count(node);
  }
  return node.innerText || "";
}

// ---------- browser ----------
let browserPromise = null;
async function getBrowser() {
  if (!browserPromise) {
    browserPromise = (async () => {
      const tries = [
        process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH },
        { channel: "chrome" },
        { channel: "msedge" }
      ].filter(Boolean);
      let lastError;
      for (const opt of tries) {
        try { return await chromium.launch({ headless: true, ...opt }); } catch (e) { lastError = e; }
      }
      throw new Error("Could not start Chrome or Edge. Install Google Chrome, or set CHROME_PATH. " + (lastError ? lastError.message : ""));
    })().catch((e) => { browserPromise = null; throw e; });
  }
  return browserPromise;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function searchLinks(page, query) {
  const attempts = [
    async () => {
      await page.goto("https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(query), { waitUntil: "domcontentloaded", timeout: 20000 });
      return page.$$eval("a.result-link", (as) => as.map((a) => a.href));
    },
    async () => {
      await page.goto("https://duckduckgo.com/?q=" + encodeURIComponent(query), { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForSelector('a[data-testid="result-title-a"]', { timeout: 8000 }).catch(() => {});
      return page.$$eval('a[data-testid="result-title-a"]', (as) => as.map((a) => a.href));
    }
  ];
  for (let i = 0; i < attempts.length * 2; i++) {
    try {
      const raw = await attempts[i % attempts.length]();
      const links = raw
        .map((h) => { const m = h.match(/[?&]uddg=([^&]+)/); return m ? decodeURIComponent(m[1]) : h; })
        .filter((u) => /^https?:/.test(u) && !SKIP_SITES.test(u) && !/duckduckgo\.com/.test(u));
      if (links.length) return [...new Set(links)];
    } catch (_) { /* try the next way */ }
    await sleep(1500 * (i + 1));
  }
  return [];
}

async function readLyrics(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
  let text = cleanLyrics(await page.evaluate(extractInPage));
  if (text.split("\n").filter(Boolean).length < 4) {
    // Some sites load the lyrics a moment later.
    await page.waitForTimeout(2000);
    await page.reload({ waitUntil: "load", timeout: 20000 }).catch(() => {});
    text = cleanLyrics(await page.evaluate(extractInPage));
  }
  return text;
}

// Each retry round (the page checks up to 3 times) uses different search words and looks at more results.
function queriesFor(title, attempt) {
  if (attempt === 2) return [title + " telugu christian lyrics", '"' + title + '" lyrics telugu'];
  if (attempt >= 3) return [title + " పాట lyrics", title + " jesus song lyrics in telugu", title];
  return [title + " lyrics", title + " telugu christian song lyrics"];
}

async function findLyrics(title, attempt = 1) {
  const browser = await getBrowser();
  const context = await browser.newContext({ userAgent: USER_AGENT, locale: "en-IN" });
  const page = await context.newPage();
  const maxResults = MAX_RESULTS_TO_TRY + (attempt - 1) * 2;
  const seen = new Set();
  try {
    let best = null;
    for (const query of queriesFor(title, attempt)) {
      const links = (await searchLinks(page, query)).filter((u) => !seen.has(u)).slice(0, maxResults);
      for (const url of links) {
        seen.add(url);
        try {
          const lyrics = await readLyrics(page, url);
          const lines = lyrics.split("\n").filter(Boolean).length;
          if (lines < 4) continue;
          const score = relevance(title, lyrics);
          if (!best || score > best.score) best = { lyrics, url, score };
          if (score >= 0.5) return best; // first good result wins
        } catch (_) { /* site failed, try the next result */ }
      }
      await sleep(1000);
    }
    // Nothing matched well; return the closest one only if it is somewhat related.
    return best && best.score >= 0.3 ? best : null;
  } finally {
    await context.close();
  }
}

// One search at a time, so the search engine does not block us.
const cache = new Map();
let queue = Promise.resolve();
function findLyricsQueued(title, attempt) {
  const key = normalize(title);
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  const job = queue.then(async () => {
    if (cache.has(key)) return cache.get(key);
    const result = await findLyrics(title, attempt);
    if (result) cache.set(key, result);
    await sleep(800);
    return result;
  });
  queue = job.catch(() => {});
  return job;
}

// ---------- web server ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".xml": "application/xml" };

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Private-Network": "true",
    "Cache-Control": "no-store"
  });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Private-Network": "true"
    });
    return res.end();
  }

  if (url.pathname === "/api/health") return send(res, 200, { ok: true });

  if (url.pathname === "/api/lyrics") {
    const title = (url.searchParams.get("title") || "").trim();
    if (!title) return send(res, 400, { ok: false, error: "Missing title" });
    const attempt = Math.min(3, Math.max(1, Number(url.searchParams.get("attempt")) || 1));
    const started = Date.now();
    try {
      const result = await findLyricsQueued(title, attempt);
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      if (!result) {
        console.log(`✗ ${title}  (not found, try ${attempt}, ${secs}s)`);
        return send(res, 200, { ok: false, error: "Not found" });
      }
      console.log(`✓ ${title}  (${Math.round(result.score * 100)}%, ${secs}s)  ${result.url}`);
      return send(res, 200, { ok: true, lyrics: result.lyrics, url: result.url, score: Math.round(result.score * 100) });
    } catch (e) {
      console.error(`! ${title}: ${e.message}`);
      return send(res, 500, { ok: false, error: e.message });
    }
  }

  // Serve the app files (index.html etc.) from this folder.
  const file = path.normalize(path.join(ROOT, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT) || /node_modules|\.git/.test(file)) return send(res, 403, "Forbidden", "text/plain");
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, "Not found", "text/plain");
    send(res, 200, data, TYPES[path.extname(file).toLowerCase()] || "application/octet-stream");
  });
});

server.listen(PORT, () => {
  console.log(`\n🎵 Lyrics helper is running.  Open:  http://localhost:${PORT}\n   (keep this window open while you use the song sheet generator)\n`);
});

process.on("SIGINT", async () => {
  try { if (browserPromise) (await browserPromise).close(); } catch (_) {}
  process.exit(0);
});
