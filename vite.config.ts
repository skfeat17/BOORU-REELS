import { Readable } from 'node:stream';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function semanticSearchPlugin(geminiApiKey: string): Plugin {
  const stopWords = new Set([
    'a', 'an', 'the', 'with', 'in', 'on', 'at', 'of', 'for', 'to', 'and', 'or', 'by',
    'is', 'are', 'was', 'were', 'be', 'very', 'pretty', 'cute', 'hot', 'anime', 'art',
    'image', 'picture', 'gif', 'video', 'show', 'me', 'find',
  ]);

  async function lookupDanbooruTag(candidate: string): Promise<{ name: string; post_count: number } | null> {
    const clean = candidate.toLowerCase().replace(/[^a-z0-9_]/g, '').trim();
    if (clean.length < 2) return null;
    try {
      // Wildcard match ordered by post_count so "sandrone" resolves to "sandrone_(genshin_impact)"
      // instead of stopping at a low-count exact match.
      const wildUrl = `https://danbooru.donmai.us/tags.json?search[name_matches]=*${encodeURIComponent(clean)}*&search[order]=count&limit=5`;
      const res = await fetch(wildUrl, { headers: { 'User-Agent': 'BooruReels/1.0' } });
      if (res.ok) {
        const list = (await res.json()) as any[];
        if (Array.isArray(list) && list.length > 0 && list[0]?.name) {
          return { name: String(list[0].name), post_count: Number(list[0].post_count) || 0 };
        }
      }
      // Prefix fallback if contains returned nothing
      const prefixUrl = `https://danbooru.donmai.us/tags.json?search[name_matches]=${encodeURIComponent(clean)}*&search[order]=count&limit=5`;
      const res2 = await fetch(prefixUrl, { headers: { 'User-Agent': 'BooruReels/1.0' } });
      if (res2.ok) {
        const list = (await res2.json()) as any[];
        if (Array.isArray(list) && list.length > 0 && list[0]?.name) {
          return { name: String(list[0].name), post_count: Number(list[0].post_count) || 0 };
        }
      }
    } catch {
      // ignore individual lookup errors
    }
    return null;
  }

  return {
    name: 'semantic-search-proxy',
    configureServer(server) {
      server.middlewares.use('/api/semantic-search', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }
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

            let candidates: string[] = [];
            let usedGemini = false;

            if (geminiApiKey) {
              try {
                const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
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
                  const data: any = await upstream.json();
                  const text: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
                  candidates = text
                    .toLowerCase()
                    .replace(/[`"']/g, '')
                    .trim()
                    .split(/\s+/)
                    .filter(Boolean);
                  usedGemini = candidates.length > 0;
                }
              } catch {
                // fallback to query tokens
              }
            }

            if (candidates.length === 0) {
              const tokens = query
                .toLowerCase()
                .split(/[^a-z0-9_]+/)
                .filter((w) => w.length >= 2 && !stopWords.has(w));
              // Try adjacent bigrams first (e.g. "blue hair" -> "blue_hair"), then single tokens
              const bigrams: string[] = [];
              for (let i = 0; i < tokens.length - 1; i++) {
                bigrams.push(`${tokens[i]}_${tokens[i + 1]}`);
              }
              candidates = [...bigrams, ...tokens];
            }

            const uniqueCandidates = Array.from(new Set(candidates)).slice(0, 6);
            const matches = await Promise.all(uniqueCandidates.map(lookupDanbooruTag));
            const verified: string[] = [];
            const seen = new Set<string>();
            for (const m of matches) {
              if (m && !seen.has(m.name)) {
                seen.add(m.name);
                verified.push(m.name);
              }
            }

            const finalTags = verified.slice(0, 2).join(' ');
            res.statusCode = 200;
            res.end(
              JSON.stringify({
                tags: finalTags,
                matched: verified,
                usedGemini,
              })
            );
          } catch {
            res.statusCode = 200;
            res.end(JSON.stringify({ tags: '', usedGemini: false }));
          }
        });
      });
    },
  };
}

function mediaProxyPlugin(): Plugin {
  return {
    name: 'media-proxy',
    configureServer(server) {
      server.middlewares.use('/api/media', async (req, res) => {
        const controller = new AbortController();
        req.on('close', () => controller.abort());

        try {
          const reqUrl = new URL(req.url || '', 'http://localhost');
          const target = reqUrl.searchParams.get('url');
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
          const headers: Record<string, string> = {
            'User-Agent': 'BooruReels/1.0',
            Referer: isDanbooru ? 'https://danbooru.donmai.us/' : 'https://gelbooru.com/',
            Accept: '*/*',
          };
          if (req.headers.range) {
            headers['Range'] = String(req.headers.range);
          }

          const upstream = await fetch(target, { headers, signal: controller.signal });
          res.statusCode = upstream.status;

          const passHeaders = [
            'content-type',
            'content-length',
            'content-range',
            'accept-ranges',
          ];
          for (const h of passHeaders) {
            const val = upstream.headers.get(h);
            if (val) res.setHeader(h, val);
          }
          res.setHeader('Cache-Control', 'public, max-age=86400');

          if (!upstream.body) {
            res.end();
            return;
          }
          const nodeStream = Readable.fromWeb(upstream.body as any);
          nodeStream.on('error', () => {
            if (!res.writableEnded) res.end();
          });
          nodeStream.pipe(res);
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
          if (!res.headersSent) {
            res.statusCode = 502;
          }
          if (!res.writableEnded) {
            res.end(err instanceof Error ? err.message : 'Proxy error');
          }
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const geminiApiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';

  return {
    plugins: [react(), mediaProxyPlugin(), semanticSearchPlugin(geminiApiKey)],
    server: {
      port: 5173,
      proxy: {
        '/api/gelbooru': {
          target: 'https://gelbooru.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/gelbooru/, ''),
          headers: {
            'User-Agent': 'BooruReels/1.0',
            Referer: 'https://gelbooru.com/',
          },
        },
        '/api/danbooru': {
          target: 'https://danbooru.donmai.us',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/danbooru/, ''),
          headers: {
            'User-Agent': 'BooruReels/1.0',
            Referer: 'https://danbooru.donmai.us/',
          },
        },
      },
    },
  };
});
