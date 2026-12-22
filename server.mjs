import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT) || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'with', 'in', 'on', 'at', 'of', 'for', 'to', 'and', 'or', 'by',
  'is', 'are', 'was', 'were', 'be', 'very', 'pretty', 'cute', 'hot', 'anime', 'art',
  'image', 'picture', 'gif', 'video', 'show', 'me', 'find',
]);

async function lookupDanbooruTag(candidate) {
  const clean = String(candidate || '').toLowerCase().replace(/[^a-z0-9_]/g, '').trim();
  if (clean.length < 2) return null;
  try {
    const wildUrl = `https://danbooru.donmai.us/tags.json?search[name_matches]=*${encodeURIComponent(clean)}*&search[order]=count&limit=5`;
    let res = await fetch(wildUrl, { headers: { 'User-Agent': 'BooruReels/1.0' } });
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0 && list[0]?.name) {
        return { name: String(list[0].name), post_count: Number(list[0].post_count) || 0 };
      }
    }
    const prefixUrl = `https://danbooru.donmai.us/tags.json?search[name_matches]=${encodeURIComponent(clean)}*&search[order]=count&limit=5`;
    res = await fetch(prefixUrl, { headers: { 'User-Agent': 'BooruReels/1.0' } });
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0 && list[0]?.name) {
        return { name: String(list[0].name), post_count: Number(list[0].post_count) || 0 };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function handleSemanticSearch(req, res) {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', async () => {
    res.setHeader('Content-Type', 'application/json');
    try {
      const parsed = JSON.parse(body || '{}');
      const query = String(parsed.query || '').trim();
      if (!query) {
        res.statusCode = 200;
        res.end(JSON.stringify({ tags: '', usedGemini: false }));
        return;
      }

      let candidates = [];
      let usedGemini = false;

      if (GEMINI_API_KEY) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
          const prompt = `Convert this natural language image search into 2 to 4 likely Danbooru tag keywords separated by spaces (lowercase, underscores for multi-word tags). Output ONLY the tags.\nQuery: "${query}"`;
          const upstream = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.1, maxOutputTokens: 32 },
            }),
          });
          if (upstream.ok) {
            const data = await upstream.json();
            const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            candidates = text
              .toLowerCase()
              .replace(/[`"']/g, '')
              .trim()
              .split(/\s+/)
              .filter(Boolean);
            usedGemini = candidates.length > 0;
          }
        } catch {
          // fallback
        }
      }

      if (candidates.length === 0) {
        const tokens = query
          .toLowerCase()
          .split(/[^a-z0-9_]+/)
          .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
        const bigrams = [];
        for (let i = 0; i < tokens.length - 1; i++) {
          bigrams.push(`${tokens[i]}_${tokens[i + 1]}`);
        }
        candidates = [...bigrams, ...tokens];
      }

      const uniqueCandidates = Array.from(new Set(candidates)).slice(0, 6);
      const matches = await Promise.all(uniqueCandidates.map(lookupDanbooruTag));
      const verified = [];
      const seen = new Set();
      for (const m of matches) {
        if (m && !seen.has(m.name)) {
          seen.add(m.name);
          verified.push(m.name);
        }
      }

      res.statusCode = 200;
      res.end(
        JSON.stringify({
          tags: verified.slice(0, 2).join(' '),
          matched: verified,
          usedGemini,
        })
      );
    } catch {
      res.statusCode = 200;
      res.end(JSON.stringify({ tags: '', usedGemini: false }));
    }
  });
}

async function handleMediaProxy(req, res, urlObj) {
  const controller = new AbortController();
  req.on('close', () => controller.abort());
  try {
    const target = urlObj.searchParams.get('url');
    if (!target) {
      res.statusCode = 400;
      res.end('Missing url param');
      return;
    }
    const parsed = new URL(target);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      res.statusCode = 400;
      res.end('Invalid protocol');
      return;
    }
    const isDanbooru = parsed.hostname.includes('donmai.us');
    const headers = {
      'User-Agent': 'BooruReels/1.0',
      Referer: isDanbooru ? 'https://danbooru.donmai.us/' : 'https://gelbooru.com/',
      Accept: '*/*',
    };
    if (req.headers.range) {
      headers['Range'] = String(req.headers.range);
    }
    const upstream = await fetch(target, { headers, signal: controller.signal });
    res.statusCode = upstream.status;
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (!upstream.body) {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (err?.name === 'AbortError') return;
    if (!res.headersSent) res.statusCode = 502;
    if (!res.writableEnded) res.end(err?.message || 'Proxy error');
  }
}

async function handleApiProxy(req, res, targetBase, prefix) {
  try {
    const upstreamPath = (req.url || '/').replace(new RegExp(`^${prefix}`), '');
    const targetUrl = `${targetBase}${upstreamPath}`;
    const upstream = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'BooruReels/1.0',
        Referer: `${targetBase}/`,
      },
    });
    res.statusCode = upstream.status;
    const ct = upstream.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.statusCode = 502;
    res.end(err?.message || 'Upstream proxy error');
  }
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  if (pathname === '/api/semantic-search' && req.method === 'POST') {
    handleSemanticSearch(req, res);
    return;
  }
  if (pathname === '/api/media') {
    handleMediaProxy(req, res, urlObj);
    return;
  }
  if (pathname.startsWith('/api/gelbooru')) {
    handleApiProxy(req, res, 'https://gelbooru.com', '/api/gelbooru');
    return;
  }
  if (pathname.startsWith('/api/danbooru')) {
    handleApiProxy(req, res, 'https://danbooru.donmai.us', '/api/danbooru');
    return;
  }

  // Serve static files from dist/ with SPA fallback
  let filePath = path.join(DIST_DIR, pathname === '/' ? 'index.html' : pathname);
  if (!filePath.startsWith(DIST_DIR)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});
