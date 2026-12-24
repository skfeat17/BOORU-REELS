import type { ApiCredentials, BooruPost, ContentMode, MediaKind, SourceName, TagSuggestion } from './types';

const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov']);
const ANIMATED_EXTS = new Set(['gif', 'mp4', 'webm', 'mov']);
const UNSUPPORTED_EXTS = new Set(['zip', 'swf', 'rar']);

export function proxyMediaUrl(url: string): string {
  if (!url) return '';
  // Danbooru media is hosted on its CDN and can be displayed directly by the browser.
  // This keeps large image/video responses out of the Render media proxy.
  if (/^https?:\/\/(?:cdn\.)?donmai\.us\//i.test(url)) return url;
  if (url.startsWith('/api/media')) return url;
  return `/api/media?url=${encodeURIComponent(url)}`;
}

function getExt(url: string): string {
  const clean = url.split('?')[0];
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : '';
}

function normalizeGelbooruPost(raw: any): BooruPost | null {
  const fileUrl: string = raw.file_url || '';
  if (!fileUrl) return null;
  const ext = getExt(fileUrl);
  if (UNSUPPORTED_EXTS.has(ext)) return null;
  const isVideo = VIDEO_EXTS.has(ext);
  const isAnimated = ANIMATED_EXTS.has(ext);
  const parentId =
    raw.parent_id && Number(raw.parent_id) > 0 ? Number(raw.parent_id) : null;
  const tags = typeof raw.tags === 'string' ? raw.tags.trim().split(/\s+/).filter(Boolean) : [];

  return {
    id: Number(raw.id),
    source: 'gelbooru',
    uid: `gelbooru-${raw.id}`,
    fileUrl,
    previewUrl: raw.preview_url || raw.sample_url || fileUrl,
    sampleUrl: raw.sample_url || fileUrl,
    isAnimated,
    isVideo,
    ext,
    width: Number(raw.width) || 0,
    height: Number(raw.height) || 0,
    rating: String(raw.rating || 'general'),
    score: Number(raw.score) || 0,
    tags,
    parentId,
    hasChildren: Boolean(raw.has_children === 'true' || raw.has_children === true),
    sourceUrl: String(raw.source || ''),
    pageUrl: `https://gelbooru.com/index.php?page=post&s=view&id=${raw.id}`,
    createdAt: String(raw.created_at || ''),
  };
}

function normalizeDanbooruPost(raw: any): BooruPost | null {
  const fileUrl: string = raw.file_url || raw.large_file_url || '';
  if (!fileUrl) return null;
  const ext = String(raw.file_ext || getExt(fileUrl)).toLowerCase();
  if (UNSUPPORTED_EXTS.has(ext)) return null;
  const isVideo = VIDEO_EXTS.has(ext);
  const isAnimated = ANIMATED_EXTS.has(ext);
  const parentId = raw.parent_id && Number(raw.parent_id) > 0 ? Number(raw.parent_id) : null;
  const tags = typeof raw.tag_string === 'string' ? raw.tag_string.trim().split(/\s+/).filter(Boolean) : [];

  return {
    id: Number(raw.id),
    source: 'danbooru',
    uid: `danbooru-${raw.id}`,
    fileUrl,
    previewUrl: raw.preview_file_url || raw.large_file_url || fileUrl,
    sampleUrl: raw.large_file_url || fileUrl,
    isAnimated,
    isVideo,
    ext,
    width: Number(raw.image_width) || 0,
    height: Number(raw.image_height) || 0,
    rating: String(raw.rating || 'g'),
    score: Number(raw.score) || 0,
    tags,
    parentId,
    hasChildren: Boolean(raw.has_children),
    sourceUrl: String(raw.source || ''),
    pageUrl: `https://danbooru.donmai.us/posts/${raw.id}`,
    createdAt: String(raw.created_at || ''),
  };
}

function buildGelbooruTags(query: string, mode: ContentMode, mediaKind: MediaKind): string {
  const parts = query.trim().split(/\s+/).filter(Boolean);
  if (mode === 'sfw') {
    parts.push('rating:general');
  } else {
    parts.push('-rating:general');
  }
  if (mediaKind === 'gif') {
    parts.push('animated');
  } else {
    parts.push('-animated', '-video', '-webm', '-mp4');
  }
  return parts.join(' ');
}

function buildDanbooruTags(query: string, mode: ContentMode, mediaKind: MediaKind, hasAuth: boolean): string {
  const parts = query.trim().split(/\s+/).filter(Boolean);
  if (mode === 'sfw') {
    parts.push('rating:g');
  } else if (hasAuth || parts.length === 0) {
    parts.push('-rating:g');
  }
  if (hasAuth || parts.length < 2) {
    if (mediaKind === 'gif') {
      parts.push('animated');
    } else if (hasAuth || parts.length < 2) {
      parts.push('-animated');
    }
  }
  return parts.join(' ');
}

export async function fetchGelbooruPosts(opts: {
  query: string;
  mode: ContentMode;
  mediaKind: MediaKind;
  page: number;
  limit?: number;
  creds?: ApiCredentials;
}): Promise<BooruPost[]> {
  const { query, mode, mediaKind, page, limit = 20, creds } = opts;
  const tags = buildGelbooruTags(query, mode, mediaKind);
  const params = new URLSearchParams({
    page: 'dapi',
    s: 'post',
    q: 'index',
    json: '1',
    limit: String(limit),
    pid: String(Math.max(0, page - 1)),
    tags,
  });
  if (creds?.gelbooruApiKey && creds?.gelbooruUserId) {
    params.set('api_key', creds.gelbooruApiKey);
    params.set('user_id', creds.gelbooruUserId);
  }
  const res = await fetch(`/api/gelbooru/index.php?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Gelbooru HTTP ${res.status}`);
  }
  const data = await res.json();
  const list = Array.isArray(data?.post) ? data.post : [];
  return list
    .map(normalizeGelbooruPost)
    .filter((p: BooruPost | null): p is BooruPost => {
      if (!p) return false;
      if (mediaKind === 'gif') return p.isAnimated;
      return !p.isAnimated;
    });
}

export async function fetchDanbooruPosts(opts: {
  query: string;
  mode: ContentMode;
  mediaKind: MediaKind;
  page: number;
  limit?: number;
  creds?: ApiCredentials;
}): Promise<BooruPost[]> {
  const { query, mode, mediaKind, page, limit = 20, creds } = opts;
  const hasAuth = Boolean(creds?.danbooruLogin && creds?.danbooruApiKey);
  const tags = buildDanbooruTags(query, mode, mediaKind, hasAuth);
  const params = new URLSearchParams({
    limit: String(limit),
    page: String(Math.max(1, page)),
    tags,
  });
  if (creds?.danbooruLogin && creds?.danbooruApiKey) {
    params.set('login', creds.danbooruLogin);
    params.set('api_key', creds.danbooruApiKey);
  }
  const res = await fetch(`/api/danbooru/posts.json?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Danbooru HTTP ${res.status}`);
  }
  const data = await res.json();
  const list = Array.isArray(data) ? data : [];
  return list
    .map(normalizeDanbooruPost)
    .filter((p: BooruPost | null): p is BooruPost => {
      if (!p) return false;
      if (mediaKind === 'gif') return p.isAnimated;
      return !p.isAnimated;
    });
}

export async function fetchCombinedPosts(opts: {
  query: string;
  mode: ContentMode;
  mediaKind: MediaKind;
  page: number;
  sources: SourceName[];
  creds?: ApiCredentials;
}): Promise<{ posts: BooruPost[]; errors: string[] }> {
  const { sources, ...rest } = opts;
  const errors: string[] = [];
  const tasks: Promise<BooruPost[]>[] = [];

  if (sources.includes('gelbooru')) {
    tasks.push(
      fetchGelbooruPosts({ ...rest, limit: 15 }).catch((err) => {
        const msg = err instanceof Error ? err.message : 'Gelbooru error';
        // Don't surface Gelbooru 401 when no Gelbooru API key is set
        if (!msg.includes('401') || (opts.creds?.gelbooruApiKey && opts.creds?.gelbooruUserId)) {
          errors.push(msg);
        }
        return [];
      })
    );
  }
  if (sources.includes('danbooru')) {
    tasks.push(
      fetchDanbooruPosts({ ...rest, limit: 15 }).catch((err) => {
        errors.push(err instanceof Error ? err.message : 'Danbooru error');
        return [];
      })
    );
  }

  const results = await Promise.all(tasks);
  // Interleave results so both sources show up smoothly in the reel feed
  const interleaved: BooruPost[] = [];
  const maxLen = Math.max(0, ...results.map((r) => r.length));
  for (let i = 0; i < maxLen; i++) {
    for (const r of results) {
      if (r[i]) interleaved.push(r[i]);
    }
  }
  return { posts: interleaved, errors };
}

export async function fetchRelatedPosts(
  post: BooruPost,
  creds?: ApiCredentials
): Promise<BooruPost[]> {
  const related: BooruPost[] = [];
  const seen = new Set<number>([post.id]);

  if (post.source === 'gelbooru') {
    // 1. Fetch parent post if it exists
    if (post.parentId) {
      try {
        const params = new URLSearchParams({
          page: 'dapi',
          s: 'post',
          q: 'index',
          json: '1',
          id: String(post.parentId),
        });
        if (creds?.gelbooruApiKey && creds?.gelbooruUserId) {
          params.set('api_key', creds.gelbooruApiKey);
          params.set('user_id', creds.gelbooruUserId);
        }
        const res = await fetch(`/api/gelbooru/index.php?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          const p = Array.isArray(data?.post) ? normalizeGelbooruPost(data.post[0]) : null;
          if (p && !seen.has(p.id)) {
            seen.add(p.id);
            related.push(p);
          }
        }
      } catch {
        // ignore
      }
    }
    // 2. Fetch children of this post or siblings sharing the parentId
    const rootId = post.parentId ?? post.id;
    try {
      const params = new URLSearchParams({
        page: 'dapi',
        s: 'post',
        q: 'index',
        json: '1',
        limit: '15',
        tags: `parent:${rootId}`,
      });
      if (creds?.gelbooruApiKey && creds?.gelbooruUserId) {
        params.set('api_key', creds.gelbooruApiKey);
        params.set('user_id', creds.gelbooruUserId);
      }
      const res = await fetch(`/api/gelbooru/index.php?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data?.post) ? data.post : [];
        for (const raw of list) {
          const p = normalizeGelbooruPost(raw);
          if (p && !seen.has(p.id)) {
            seen.add(p.id);
            related.push(p);
          }
        }
      }
    } catch {
      // ignore
    }
  } else {
    // Danbooru
    if (post.parentId) {
      try {
        const params = new URLSearchParams();
        if (creds?.danbooruLogin && creds?.danbooruApiKey) {
          params.set('login', creds.danbooruLogin);
          params.set('api_key', creds.danbooruApiKey);
        }
        const qs = params.toString();
        const res = await fetch(`/api/danbooru/posts/${post.parentId}.json${qs ? `?${qs}` : ''}`);
        if (res.ok) {
          const raw = await res.json();
          const p = normalizeDanbooruPost(raw);
          if (p && !seen.has(p.id)) {
            seen.add(p.id);
            related.push(p);
          }
        }
      } catch {
        // ignore
      }
    }
    const rootId = post.parentId ?? post.id;
    try {
      const params = new URLSearchParams({
        limit: '15',
        tags: `parent:${rootId}`,
      });
      if (creds?.danbooruLogin && creds?.danbooruApiKey) {
        params.set('login', creds.danbooruLogin);
        params.set('api_key', creds.danbooruApiKey);
      }
      const res = await fetch(`/api/danbooru/posts.json?${params.toString()}`);
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list)) {
          for (const raw of list) {
            const p = normalizeDanbooruPost(raw);
            if (p && !seen.has(p.id)) {
              seen.add(p.id);
              related.push(p);
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return related;
}

export async function fetchTagSuggestions(
  term: string,
  creds?: ApiCredentials
): Promise<TagSuggestion[]> {
  const clean = term.trim().split(/\s+/).pop() || '';
  if (clean.length < 2) return [];

  // Query real Danbooru tags first (works without an API key)
  try {
    const dbParams = new URLSearchParams({
      'search[name_matches]': `*${clean}*`,
      'search[order]': 'count',
      limit: '8',
    });
    const dbRes = await fetch(`/api/danbooru/tags.json?${dbParams.toString()}`);
    if (dbRes.ok) {
      const dbList = await dbRes.json();
      if (Array.isArray(dbList) && dbList.length > 0) {
        return dbList.map((t: any) => ({
          name: String(t.name),
          count: Number(t.post_count) || 0,
          category: Number(t.category) || 0,
        }));
      }
    }
  } catch {
    // fall through to Gelbooru
  }

  try {
    const params = new URLSearchParams({
      page: 'dapi',
      s: 'tag',
      q: 'index',
      json: '1',
      limit: '8',
      orderby: 'count',
      name_pattern: `${clean}%`,
    });
    if (creds?.gelbooruApiKey && creds?.gelbooruUserId) {
      params.set('api_key', creds.gelbooruApiKey);
      params.set('user_id', creds.gelbooruUserId);
    }
    const res = await fetch(`/api/gelbooru/index.php?${params.toString()}`);
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data?.tag) ? data.tag : [];
    return list.map((t: any) => ({
      name: String(t.name),
      count: Number(t.count) || 0,
      category: Number(t.type) || 0,
    }));
  } catch {
    return [];
  }
}

const FILLER_WORDS = new Set([
  'a', 'an', 'the', 'with', 'in', 'on', 'at', 'of', 'for', 'to', 'and', 'or', 'by', 'is', 'are', 'very', 'pretty', 'cute', 'hot', 'anime', 'art', 'image', 'picture', 'gif', 'video',
]);

const SEMANTIC_MAP: Record<string, string> = {
  catgirl: 'cat_ears',
  'cat girl': 'cat_ears',
  bunnygirl: 'bunny_ears',
  'bunny girl': 'bunny_ears',
  foxgirl: 'fox_ears',
  'fox girl': 'fox_ears',
  longhair: 'long_hair',
  'long hair': 'long_hair',
  shorthair: 'short_hair',
  'short hair': 'short_hair',
  blueeyes: 'blue_eyes',
  'blue eyes': 'blue_eyes',
  redeyes: 'red_eyes',
  'red eyes': 'red_eyes',
  schoolgirl: 'school_uniform',
  'school girl': 'school_uniform',
  nightsky: 'night_sky',
  'night sky': 'night_sky',
  beach: 'beach',
  ocean: 'ocean',
  rain: 'rain',
  snow: 'snow',
  sunset: 'sunset',
  cyberpunk: 'cyberpunk',
};

function localSemanticTags(input: string): string {
  let lower = input.toLowerCase().trim();
  if (!lower) return '';
  const found: string[] = [];
  for (const [phrase, tag] of Object.entries(SEMANTIC_MAP)) {
    if (phrase.includes(' ') && lower.includes(phrase)) {
      found.push(tag);
      lower = lower.replace(phrase, ' ');
    }
  }
  const tokens = lower
    .split(/[^a-z0-9_:-]+/)
    .filter((w) => w && !FILLER_WORDS.has(w));
  for (const t of tokens) {
    found.push(SEMANTIC_MAP[t] || t);
  }
  return Array.from(new Set(found)).slice(0, 2).join(' ');
}

export async function optimizeSearchQuery(
  rawQuery: string
): Promise<{ tags: string; usedGemini: boolean }> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return { tags: '', usedGemini: false };

  // If user entered a single exact tag with underscore or operator, keep it as-is
  if (!trimmed.includes(' ') && (trimmed.includes('_') || trimmed.includes(':'))) {
    return { tags: trimmed, usedGemini: false };
  }

  try {
    const res = await fetch('/api/semantic-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: trimmed }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.tags) {
        return { tags: String(data.tags), usedGemini: Boolean(data.usedGemini) };
      }
    }
  } catch {
    // fall through to local semantic fallback
  }

  return { tags: localSemanticTags(trimmed), usedGemini: false };
}
