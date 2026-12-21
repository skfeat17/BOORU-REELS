import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Film, Flame, Image as ImageIcon, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import type { ApiCredentials, BooruPost, ContentMode, MediaKind, SourceName } from './types';
import { fetchCombinedPosts, proxyMediaUrl } from './api';
import { ReelCard } from './components/ReelCard';
import { SearchSheet } from './components/SearchSheet';

const CREDS_KEY = 'booru-reels-creds';
const WATCHED_KEY = 'booru-reels-watched';
const MAX_WATCHED = 2000;

const DEFAULT_CREDS: ApiCredentials = {
  gelbooruUserId: '',
  gelbooruApiKey: '',
  danbooruLogin: '',
  danbooruApiKey: '',
};

function loadCreds(): ApiCredentials {
  try {
    const raw = localStorage.getItem(CREDS_KEY);
    return raw ? { ...DEFAULT_CREDS, ...JSON.parse(raw) } : DEFAULT_CREDS;
  } catch {
    return DEFAULT_CREDS;
  }
}

function loadWatched(): string[] {
  try {
    const raw = localStorage.getItem(WATCHED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [mode, setMode] = useState<ContentMode>('sfw');
  const [mediaKind, setMediaKind] = useState<MediaKind>('static');
  const [query, setQuery] = useState('');
  const [sources, setSources] = useState<SourceName[]>(['gelbooru', 'danbooru']);
  const [creds, setCreds] = useState<ApiCredentials>(loadCreds);
  const [searchOpen, setSearchOpen] = useState(false);

  const [posts, setPosts] = useState<BooruPost[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [hideOverlays, setHideOverlays] = useState(false);
  const [muted, setMuted] = useState(true);

  const initialWatched = useRef<string[]>(loadWatched());
  const watchedSetRef = useRef<Set<string>>(new Set(initialWatched.current));
  const [watchedCount, setWatchedCount] = useState<number>(initialWatched.current.length);

  const feedRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const groupedRef = useRef<Set<string>>(new Set());
  const prefetchedRef = useRef<Set<string>>(new Set());
  const isFetchingRef = useRef(false);

  const handleRelatedLoaded = useCallback((parentUid: string, relatedUids: string[]) => {
    if (relatedUids.length === 0) return;
    let addedNew = false;
    for (const uid of relatedUids) {
      if (!groupedRef.current.has(uid)) {
        groupedRef.current.add(uid);
        seenRef.current.add(uid);
        addedNew = true;
      }
    }
    if (!addedNew) return;
    // Remove duplicate linked posts from the vertical feed (keeping the host reel intact)
    setPosts((prev) =>
      prev.filter((p) => p.uid === parentUid || !relatedUids.includes(p.uid))
    );
  }, []);

  const handleUpdateCreds = (next: ApiCredentials) => {
    setCreds(next);
    try {
      localStorage.setItem(CREDS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleClearWatched = () => {
    watchedSetRef.current = new Set();
    setWatchedCount(0);
    try {
      localStorage.removeItem(WATCHED_KEY);
    } catch {
      // ignore
    }
  };

  const markWatched = useCallback((uid: string) => {
    if (watchedSetRef.current.has(uid)) return;
    watchedSetRef.current.add(uid);
    const arr = Array.from(watchedSetRef.current);
    const trimmed = arr.length > MAX_WATCHED ? arr.slice(arr.length - MAX_WATCHED) : arr;
    if (trimmed.length !== arr.length) {
      watchedSetRef.current = new Set(trimmed);
    }
    setWatchedCount(trimmed.length);
    try {
      localStorage.setItem(WATCHED_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore quota errors
    }
  }, []);

  // Record the currently active post as watched in localStorage
  useEffect(() => {
    const activePost = posts[activeIndex];
    if (!activePost) return;
    const timer = setTimeout(() => {
      markWatched(activePost.uid);
    }, 500);
    return () => clearTimeout(timer);
  }, [activeIndex, posts, markWatched]);

  // Background prefetcher: prioritize active item by only fetching tiny thumbnails
  // for further-out items and only preloading full media for the very next post.
  useEffect(() => {
    const upcoming = posts.slice(activeIndex + 1, activeIndex + 4);
    upcoming.forEach((p, i) => {
      if (prefetchedRef.current.has(p.uid)) return;
      prefetchedRef.current.add(p.uid);

      if (p.previewUrl) {
        const thumb = new Image();
        thumb.src = proxyMediaUrl(p.previewUrl);
      }
      if (i === 0) {
        if (!p.isVideo) {
          const full = new Image();
          full.src = proxyMediaUrl(p.isAnimated ? p.fileUrl : p.sampleUrl || p.fileUrl);
        } else {
          fetch(proxyMediaUrl(p.sampleUrl || p.fileUrl), {
            headers: { Range: 'bytes=0-262143' },
          }).catch(() => {});
        }
      }
    });
  }, [activeIndex, posts]);

  const handleToggleSource = (source: SourceName) => {
    setSources((prev) => {
      if (prev.includes(source)) {
        if (prev.length === 1) return prev;
        return prev.filter((s) => s !== source);
      }
      return [...prev, source];
    });
  };

  const loadPosts = useCallback(
    async (startPage: number, reset: boolean) => {
      if (isFetchingRef.current && !reset) return;
      isFetchingRef.current = true;

      if (reset) {
        setLoading(true);
        setErrorMsg('');
        seenRef.current = new Set();
        groupedRef.current = new Set();
      } else {
        setLoadingMore(true);
      }

      try {
        let currentPage = startPage;
        let collected: BooruPost[] = [];
        let lastErrors: string[] = [];
        let gotAnyFromApi = false;

        // Fetch up to 4 pages if earlier pages were already watched
        for (let attempt = 0; attempt < 4; attempt++) {
          const { posts: fetched, errors } = await fetchCombinedPosts({
            query,
            mode,
            mediaKind,
            page: currentPage,
            sources,
            creds,
          });
          lastErrors = errors;
          if (fetched.length > 0) gotAnyFromApi = true;

          const fresh = fetched.filter((p) => {
            if (seenRef.current.has(p.uid)) return false;
            if (groupedRef.current.has(p.uid)) return false;
            if (watchedSetRef.current.has(p.uid)) return false;
            seenRef.current.add(p.uid);
            return true;
          });

          collected = [...collected, ...fresh];
          if (collected.length >= 6 || fetched.length === 0) break;
          currentPage += 1;
        }

        setPage(currentPage);
        setHasMore(gotAnyFromApi);

        if (reset) {
          setPosts(collected);
          setActiveIndex(0);
          feedRef.current?.scrollTo({ top: 0 });
          if (collected.length === 0 && lastErrors.length > 0) {
            setErrorMsg(lastErrors.join(' • '));
          }
        } else if (collected.length > 0) {
          setPosts((prev) => [...prev, ...collected]);
        }
      } catch (err) {
        if (reset) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load posts');
        }
      } finally {
        isFetchingRef.current = false;
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [query, mode, mediaKind, sources, creds]
  );

  // Reset & reload when mode, mediaKind, query, or sources change
  useEffect(() => {
    setPage(1);
    setHasMore(true);
    loadPosts(1, true);
  }, [mode, mediaKind, query, sources]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const idx = Math.round(el.scrollTop / Math.max(1, el.clientHeight));
    if (idx !== activeIndex && idx >= 0 && idx < posts.length) {
      setActiveIndex(idx);
    }
    if (
      hasMore &&
      !loading &&
      !loadingMore &&
      !isFetchingRef.current &&
      el.scrollTop + el.clientHeight * 2.5 >= el.scrollHeight
    ) {
      loadPosts(page + 1, false);
    }
  };

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || loading || loadingMore) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingRef.current) {
          loadPosts(page + 1, false);
        }
      },
      { root: feedRef.current, rootMargin: '600px' }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [hasMore, loading, loadingMore, page, loadPosts]);

  return (
    <div className="app-shell">
      <div className="phone-frame">
        {/* Floating Top Bar: Leftmost SFW/NSFW Toggle + Right Eye & Search */}
        <header className="top-bar">
          <div className="top-bar-left">
            <div className="mode-switch" role="group" aria-label="Content Mode">
              <button
                className={`mode-btn ${mode === 'sfw' ? 'active-sfw' : ''}`}
                onClick={() => setMode('sfw')}
              >
                <ShieldCheck size={12} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                SFW
              </button>
              <button
                className={`mode-btn ${mode === 'nsfw' ? 'active-nsfw' : ''}`}
                onClick={() => setMode('nsfw')}
              >
                <Flame size={12} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                NSFW
              </button>
            </div>
          </div>

          <div className="top-bar-right">
            <button
              className={`icon-btn ${hideOverlays ? 'active-eye' : ''}`}
              onClick={() => setHideOverlays((v) => !v)}
              aria-label={hideOverlays ? 'Show UI overlays' : 'Hide UI overlays'}
              title={hideOverlays ? 'Show UI' : 'Hide UI'}
            >
              {hideOverlays ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
            <button
              className="icon-btn"
              onClick={() => setSearchOpen(true)}
              aria-label="Search media"
            >
              <Search size={18} />
            </button>
          </div>
        </header>

        {/* Active Search Query Pill */}
        {query && !hideOverlays && (
          <div className="active-query-bar">
            <span>#{query}</span>
            <button onClick={() => setQuery('')} aria-label="Clear search tag">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Infinite Vertical Reel Feed */}
        <main
          ref={feedRef}
          className="reel-feed"
          onScroll={handleFeedScroll}
        >
          {loading ? (
            <div className="reel-skeleton" aria-label="Loading feed">
              <div className="skeleton-media-box skeleton-bg" />
              <div className="skeleton-rail">
                <div className="skeleton-circle skeleton-bg" />
                <div className="skeleton-circle skeleton-bg" />
                <div className="skeleton-circle skeleton-bg" />
              </div>
              <div className="skeleton-meta">
                <div className="skeleton-line skeleton-bg" style={{ width: '42%' }} />
                <div className="skeleton-line skeleton-bg" style={{ width: '74%' }} />
              </div>
            </div>
          ) : posts.length === 0 ? (
            <div className="center-state">
              <p style={{ color: '#fafafa', fontWeight: 600 }}>No unwatched posts found</p>
              <p style={{ fontSize: 13 }}>
                {errorMsg || 'Try another tag, or clear your watched history in Search.'}
              </p>
              <button
                className="primary-btn"
                style={{ padding: '0 20px', marginTop: 6 }}
                onClick={() => loadPosts(1, true)}
              >
                <RefreshCw size={15} />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <>
              {posts.map((post, idx) => (
                <ReelCard
                  key={post.uid}
                  post={post}
                  isActive={idx === activeIndex}
                  isNear={Math.abs(idx - activeIndex) <= 1}
                  hideOverlays={hideOverlays}
                  muted={muted}
                  onToggleMute={setMuted}
                  onRelatedLoaded={handleRelatedLoaded}
                  creds={creds}
                  onTagClick={(tag) => setQuery(tag)}
                />
              ))}
              <div ref={sentinelRef} style={{ height: 1 }} />
              {loadingMore && (
                <div
                  style={{
                    height: 80,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <div className="spinner" />
                </div>
              )}
            </>
          )}
        </main>

        {/* Two Floating Bottom Bars: Static Image & GIF */}
        {!hideOverlays && (
        <nav className="bottom-bars" aria-label="Media type switcher">
          <button
            className={`bottom-bar-pill ${mediaKind === 'static' ? 'active' : ''}`}
            onClick={() => setMediaKind('static')}
          >
            <ImageIcon size={18} />
            <span>Images</span>
          </button>

          <button
            className={`bottom-bar-pill ${mediaKind === 'gif' ? 'active' : ''}`}
            onClick={() => setMediaKind('gif')}
          >
            <Film size={18} />
            <span>GIFs</span>
          </button>
        </nav>
        )}

        {/* Modern Search & Source Sheet */}
        <SearchSheet
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          query={query}
          mode={mode}
          sources={sources}
          creds={creds}
          watchedCount={watchedCount}
          onClearWatched={handleClearWatched}
          onApplySearch={(q) => setQuery(q)}
          onToggleSource={handleToggleSource}
          onUpdateCreds={handleUpdateCreds}
        />
      </div>
    </div>
  );
}
