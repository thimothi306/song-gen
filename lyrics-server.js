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
// ---------- titles written in English letters ("Neeve leka nenu lenu") ----------
// Telugu text is turned into English letters, then both sides are reduced to a "sound key" that
// ignores spelling differences (ee/i, oo/u, th/t, double letters…), so the two can be compared.
const TE_CONS = {
  "క": "k", "ఖ": "kh", "గ": "g", "ఘ": "gh", "ఙ": "n", "చ": "ch", "ఛ": "chh", "జ": "j", "ఝ": "jh", "ఞ": "n",
  "ట": "t", "ఠ": "th", "డ": "d", "ఢ": "dh", "ణ": "n", "త": "t", "థ": "th", "ద": "d", "ధ": "dh", "న": "n",
  "ప": "p", "ఫ": "ph", "బ": "b", "భ": "bh", "మ": "m", "య": "y", "ర": "r", "ఱ": "r", "ల": "l", "ళ": "l",
  "ఴ": "l", "వ": "v", "శ": "sh", "ష": "sh", "స": "s", "హ": "h", "ౘ": "ts", "ౙ": "dz", "ౚ": "r"
};
const TE_VOWELS = { "అ": "a", "ఆ": "aa", "ఇ": "i", "ఈ": "ii", "ఉ": "u", "ఊ": "uu", "ఋ": "ru", "ౠ": "ruu", "ఌ": "lu", "ఎ": "e", "ఏ": "ee", "ఐ": "ai", "ఒ": "o", "ఓ": "oo", "ఔ": "au" };
const TE_SIGNS = { "ా": "aa", "ి": "i", "ీ": "ii", "ు": "u", "ూ": "uu", "ృ": "ru", "ౄ": "ruu", "ె": "e", "ే": "ee", "ై": "ai", "ొ": "o", "ో": "oo", "ౌ": "au" };
const VIRAMA = "్";

function romanize(text) {
  const ch = [...String(text || "")];
  let out = "";
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i], next = ch[i + 1];
    if (TE_CONS[c]) {
      out += TE_CONS[c];
      if (TE_SIGNS[next]) { out += TE_SIGNS[next]; i++; }
      else if (next === VIRAMA) i++;
      else out += "a";
    } else if (TE_VOWELS[c]) out += TE_VOWELS[c];
    else if (c === "ం") out += TE_CONS[next] ? "n" : "m";
    else if (c === "ఁ") out += "n";
    else if (c === "ః") out += "h";
    else out += c;
  }
  return out;
}

function soundKey(text) {
  return romanize(text).toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/chh|ch/g, "c").replace(/sh/g, "s").replace(/th/g, "t").replace(/dh/g, "d")
    .replace(/kh/g, "k").replace(/gh/g, "g").replace(/ph/g, "p").replace(/bh/g, "b").replace(/jh/g, "j")
    .replace(/w/g, "v").replace(/z/g, "j").replace(/q/g, "k").replace(/f/g, "p").replace(/x/g, "ks")
    .replace(/[ei]/g, "i").replace(/[ou]/g, "u").replace(/y(?=i)/g, "")
    .replace(/(.)\1+/g, "$1");
}

// Best match of the title anywhere inside a longer text (0..1).
function bestWindow(t, text) {
  if (t.length < 2 || text.length < 2) return 0;
  if (text.length <= t.length + 4) return dice(t, text);
  let best = 0;
  for (let i = 0; i + t.length <= text.length; i++) best = Math.max(best, dice(t, text.slice(i, i + t.length)));
  return best;
}

// How well a page matches the song title (0..1): the lyrics' opening lines, compared in Telugu
// letters and by sound, and the page's title and web address (often "neeve-leka-nenu-lenu-lyrics").
function relevance(title, lyrics, pageTitle, url) {
  const t = normalize(title);
  const k = soundKey(title);
  const lines = lyrics.split("\n").filter(Boolean).slice(0, 12);
  let score = 0;
  for (const l of lines) {
    if (/[ఀ-౿]/.test(title)) score = Math.max(score, dice(t, normalize(l).slice(0, t.length + 4)));
    score = Math.max(score, dice(k, soundKey(l).slice(0, k.length + 3)), bestWindow(k, soundKey(l)) * 0.9);
  }
  let slug = "";
  try { slug = decodeURIComponent(new URL(url).pathname); } catch (_) {}
  score = Math.max(score, bestWindow(k, soundKey(slug)) * 0.9, bestWindow(k, soundKey(pageTitle || "")) * 0.9);
  return score;
}

// Song credit lines: writer, singer, music, album.
const CREDIT_RE = /^(పాట\s*)?(రచయిత|రచన|గానం|గాయకులు|గాయకుడు|గాయని|సంగీతం|స్వరకల్పన|ఆల్బమ్|ఆల్బం|నిర్మాత)\s*[:：\-–]/;

// Websites often put a Bible verse or other text above the song. Start the lyrics at the line
// that matches the song title (when one clearly does) and drop everything before it.
function trimToSong(title, lyrics) {
  const lines = lyrics.split("\n");
  const k = soundKey(title), t = normalize(title);
  let bestIndex = -1, best = 0;
  for (let i = 0; i < Math.min(lines.length, 25); i++) {
    if (!lines[i]) continue;
    let sc = dice(k, soundKey(lines[i]).slice(0, k.length + 3));
    if (/[ఀ-౿]/.test(title)) sc = Math.max(sc, dice(t, normalize(lines[i]).slice(0, t.length + 4)));
    if (sc > best + 0.05) { best = sc; bestIndex = i; }
  }
  if (bestIndex <= 0 || best < 0.55) return lyrics;
  // Only cut when the text above is clearly not part of the song (a Bible verse or other prose),
  // so a song whose title is a later line (e.g. the అను పల్లవి) keeps its opening lines.
  const above = lines.slice(0, bestIndex).filter(Boolean);
  const isProse = (l) => l.length > 70 || /[.;]\s/.test(l) || /[.;]$/.test(l);
  if (!above.some(isProse)) return lyrics;
  return lines.slice(bestIndex).join("\n").trim();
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
    if (CREDIT_RE.test(line) || /^(తెలుగు|ఇంగ్లీష్|english|telugu)$/i.test(line)) continue; // "పాట రచయిత: …", language tabs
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

function pageText(page) {
  return page.evaluate(() => document.title).catch(() => "").then(async (pageTitle) => ({ pageTitle, text: cleanLyrics(await page.evaluate(extractInPage)) }));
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

// Search engines, tried in turn. A search engine sometimes blocks the helper after many searches
// (it then returns no results), so the next one is used, and the one that worked is tried first next time.
const ENGINES = [
  {
    name: "DuckDuckGo",
    run: async (page, q) => {
      await page.goto("https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(q), { waitUntil: "domcontentloaded", timeout: 20000 });
      return page.$$eval("a.result-link", (as) => as.map((a) => a.href));
    }
  },
  {
    name: "Yahoo",
    run: async (page, q) => {
      await page.goto("https://search.yahoo.com/search?p=" + encodeURIComponent(q), { waitUntil: "domcontentloaded", timeout: 20000 });
      return page.$$eval("#web h3 a, #web .compTitle a", (as) => as.map((a) => a.href));
    }
  },
  {
    name: "Brave",
    run: async (page, q) => {
      await page.goto("https://search.brave.com/search?q=" + encodeURIComponent(q), { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForSelector("#results a[href^='http']", { timeout: 8000 }).catch(() => {});
      return page.$$eval("#results .snippet a[href^='http']", (as) => as.map((a) => a.href));
    }
  },
  {
    name: "DuckDuckGo (full)",
    run: async (page, q) => {
      await page.goto("https://duckduckgo.com/?q=" + encodeURIComponent(q), { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForSelector('a[data-testid="result-title-a"]', { timeout: 8000 }).catch(() => {});
      return page.$$eval('a[data-testid="result-title-a"]', (as) => as.map((a) => a.href));
    }
  }
];
let preferredEngine = 0;

function realLink(h) {
  let m = h.match(/[?&]uddg=([^&]+)/);           // DuckDuckGo redirect
  if (m) return decodeURIComponent(m[1]);
  m = h.match(/\/RU=([^/]+)\/R[KS]=/);            // Yahoo redirect
  if (m) return decodeURIComponent(m[1]);
  return h;
}

async function searchLinks(page, query) {
  for (let cycle = 0; cycle < 2; cycle++) {
    for (let n = 0; n < ENGINES.length; n++) {
      const index = (preferredEngine + n) % ENGINES.length;
      const engine = ENGINES[index];
      try {
        const links = (await engine.run(page, query))
          .map(realLink)
          .filter((u) => /^https?:/.test(u) && !SKIP_SITES.test(u) && !/duckduckgo\.com|yahoo\.com|brave\.com|bing\.com/.test(u));
        if (links.length) {
          if (index !== preferredEngine) console.log(`   (searching with ${engine.name} now)`);
          preferredEngine = index;
          return [...new Set(links)];
        }
      } catch (_) { /* engine failed, try the next one */ }
      await sleep(500);
    }
    await sleep(3000);
  }
  return [];
}

async function readLyrics(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
  let result = await pageText(page);
  if (result.text.split("\n").filter(Boolean).length < 4) {
    // Some sites load the lyrics a moment later.
    await page.waitForTimeout(2000);
    await page.reload({ waitUntil: "load", timeout: 20000 }).catch(() => {});
    result = await pageText(page);
  }
  return result;
}

// Each retry round (the page checks up to 3 times) uses different search words and looks at more results.
function queriesFor(title, attempt) {
  if (!/[ఀ-౿]/.test(title)) {
    // Title in English letters: ask for the Telugu-script lyrics.
    if (attempt === 2) return [title + " lyrics in telugu", title + " telugu christian song lyrics telugu script"];
    if (attempt >= 3) return [title + " jesus song telugu lyrics", '"' + title + '" lyrics', title + " song"];
    return [title + " telugu christian song lyrics", title + " lyrics"];
  }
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
          const { text: lyrics, pageTitle } = await readLyrics(page, url);
          const lines = lyrics.split("\n").filter(Boolean).length;
          if (lines < 4) continue;
          const score = relevance(title, lyrics, pageTitle, url);
          if (process.env.DEBUG_LYRICS) console.log(`   ${Math.round(score * 100)}%  ${url}`);
          if (!best || score > best.score) best = { lyrics: trimToSong(title, lyrics), url, score };
          if (score >= 0.8) return best; // a clearly matching result wins; otherwise keep the best one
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
