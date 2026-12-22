import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  Layers,
  Maximize2,
  Play,
  RefreshCw,
  Tag,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ApiCredentials, BooruPost } from '../types';
import { fetchRelatedPosts, proxyMediaUrl } from '../api';

interface ReelCardProps {
  post: BooruPost;
  favoriteUids: Set<string>;
  onToggleFavorite: (post: BooruPost) => void;
  isActive: boolean;
  isNear: boolean;
  hideOverlays: boolean;
  muted: boolean;
  onToggleMute: (muted: boolean) => void;
  onRelatedLoaded?: (parentUid: string, relatedUids: string[]) => void;
  creds?: ApiCredentials;
  onTagClick: (tag: string) => void;
}

export function ReelCard({ post, favoriteUids, onToggleFavorite, isActive, isNear, hideOverlays, muted, onToggleMute, onRelatedLoaded, creds, onTagClick }: ReelCardProps) {
  const [slides, setSlides] = useState<BooruPost[]>([post]);
  const [slideIdx, setSlideIdx] = useState(0);
  const [loadingLinked, setLoadingLinked] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const [paused, setPaused] = useState(false);
  const [readyMap, setReadyMap] = useState<Record<string, boolean>>({});
  const [errorMap, setErrorMap] = useState<Record<string, boolean>>({});
  const [retryMap, setRetryMap] = useState<Record<string, number>>({});
  const [showAllTags, setShowAllTags] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [videoTime, setVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);

  const fetchedRelated = useRef(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<Record<number, HTMLVideoElement | null>>({});
  const pinchStartDist = useRef<number | null>(null);
  const pinchStartZoom = useRef<number>(1);
  const panStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const hasLinks = Boolean(post.parentId || post.hasChildren);
  const currentPost = slides[slideIdx] || post;
  const liked = favoriteUids.has(currentPost.uid);

  // Lazily fetch parent/child posts when this reel becomes active
  useEffect(() => {
    if (!isActive || !hasLinks || fetchedRelated.current) return;
    fetchedRelated.current = true;
    setLoadingLinked(true);
    fetchRelatedPosts(post, creds)
      .then((related) => {
        if (related.length > 0) {
          setSlides([post, ...related]);
          onRelatedLoaded?.(post.uid, related.map((r) => r.uid));
        }
      })
      .finally(() => setLoadingLinked(false));
  }, [isActive, hasLinks, post, creds, onRelatedLoaded]);

  // Auto-unmute when user presses the hardware Volume Up key
  useEffect(() => {
    if (!isActive || !currentPost.isVideo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'AudioVolumeUp') {
        onToggleMute(false);
        const vid = videoRefs.current[slideIdx];
        if (vid) {
          vid.muted = false;
          if (vid.volume === 0) vid.volume = 0.5;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, currentPost.isVideo, slideIdx, onToggleMute]);

  // Reset pause & zoom state when leaving slide
  useEffect(() => {
    if (!isActive) {
      setPaused(false);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [isActive]);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [slideIdx]);

  const resetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const cycleZoom = () => {
    if (zoom < 1.8) {
      setZoom(2);
    } else if (zoom < 2.8) {
      setZoom(3);
    } else {
      resetZoom();
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDist.current = Math.hypot(dx, dy);
      pinchStartZoom.current = zoom;
      panStart.current = null;
    } else if (e.touches.length === 1 && zoom > 1) {
      panStart.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        panX: pan.x,
        panY: pan.y,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartDist.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const nextZoom = Math.min(4, Math.max(1, pinchStartZoom.current * (dist / pinchStartDist.current)));
      setZoom(nextZoom);
      if (nextZoom <= 1.02) {
        setPan({ x: 0, y: 0 });
      }
    } else if (e.touches.length === 1 && zoom > 1 && panStart.current) {
      const dx = e.touches[0].clientX - panStart.current.x;
      const dy = e.touches[0].clientY - panStart.current.y;
      setPan({ x: panStart.current.panX + dx, y: panStart.current.panY + dy });
    }
  };

  const handleTouchEnd = () => {
    pinchStartDist.current = null;
    panStart.current = null;
    if (zoom <= 1.05) {
      resetZoom();
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (zoom <= 1) return;
    panStart.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (zoom <= 1 || !panStart.current) return;
    setPan({
      x: panStart.current.panX + (e.clientX - panStart.current.x),
      y: panStart.current.panY + (e.clientY - panStart.current.y),
    });
  };

  const handleMouseUp = () => {
    panStart.current = null;
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.3 : -0.3;
    setZoom((prev) => {
      const next = Math.min(4, Math.max(1, Number((prev + delta).toFixed(2))));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  // Explicitly control HTML5 video play/pause to prevent stuck playback
  useEffect(() => {
    slides.forEach((item, idx) => {
      if (!item.isVideo) return;
      const vid = videoRefs.current[idx];
      if (!vid) return;

      if (isActive && idx === slideIdx && !paused) {
        vid.play().catch(() => {
          // Autoplay fallback if unmuted was blocked
          vid.muted = true;
          onToggleMute(true);
          vid.play().catch(() => {});
        });
      } else {
        vid.pause();
        if (!isActive) {
          vid.currentTime = 0;
        }
      }
    });
  }, [isActive, slideIdx, paused, slides]);

  const handleScroll = () => {
    const el = trackRef.current;
    if (!el) return;
    const idx = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
    if (idx !== slideIdx && idx >= 0 && idx < slides.length) {
      setSlideIdx(idx);
    }
  };

  const goToSlide = (idx: number) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollTo({ left: idx * el.clientWidth, behavior: 'smooth' });
    setSlideIdx(idx);
  };

  const handleSeek = (nextTime: number) => {
    const vid = videoRefs.current[slideIdx];
    if (!vid) return;
    vid.currentTime = nextTime;
    setVideoTime(nextTime);
  };

  const handleFullscreen = () => {
    const vid = videoRefs.current[slideIdx] as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!vid) return;
    if (vid.requestFullscreen) {
      vid.requestFullscreen().catch(() => {});
    } else if (vid.webkitEnterFullscreen) {
      vid.webkitEnterFullscreen();
    }
  };

  const formatTime = (sec: number) => {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handleDoubleClick = () => {
    if (!liked) onToggleFavorite(currentPost);
    setBurstKey((k) => k + 1);
  };

  const markReady = (uid: string) => {
    setReadyMap((prev) => (prev[uid] ? prev : { ...prev, [uid]: true }));
    setErrorMap((prev) => (prev[uid] ? { ...prev, [uid]: false } : prev));
  };

  const markError = (uid: string) => {
    setErrorMap((prev) => ({ ...prev, [uid]: true }));
    setReadyMap((prev) => ({ ...prev, [uid]: true }));
  };

  const retryMedia = (uid: string) => {
    setErrorMap((prev) => ({ ...prev, [uid]: false }));
    setReadyMap((prev) => ({ ...prev, [uid]: false }));
    setRetryMap((prev) => ({ ...prev, [uid]: (prev[uid] || 0) + 1 }));
  };

  return (
    <article className="reel-slide" onDoubleClick={handleDoubleClick}>
      {/* Horizontal Instagram-like Carousel */}
      <div
        ref={trackRef}
        className={`carousel-track ${slides.length <= 1 || zoom > 1 ? 'single' : ''}`}
        onScroll={handleScroll}
      >
        {slides.map((item, idx) => {
          const retryCount = retryMap[item.uid] || 0;
          const isReady = Boolean(readyMap[item.uid]);
          const hasError = Boolean(errorMap[item.uid]);
          // GIFs must use fileUrl because sampleUrl is often a static JPG
          const primaryImageUrl = item.isAnimated
            ? item.fileUrl
            : item.sampleUrl || item.fileUrl;
          // Prefer compressed sampleUrl for videos when available so playback starts faster
          const primaryVideoUrl = item.sampleUrl || item.fileUrl;
          const mediaSrc =
            retryCount > 0
              ? `${proxyMediaUrl(item.fileUrl)}&r=${retryCount}`
              : proxyMediaUrl(primaryImageUrl);
          const videoSrc =
            retryCount > 0
              ? `${proxyMediaUrl(item.fileUrl)}&r=${retryCount}`
              : proxyMediaUrl(primaryVideoUrl);

          return (
            <div
              key={`${item.uid}-${idx}`}
              className="carousel-item"
              style={{
                touchAction: zoom > 1 ? 'none' : undefined,
                cursor: zoom > 1 ? 'grab' : undefined,
              }}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              onWheel={handleWheel}
            >
              {isNear && item.previewUrl && !item.isVideo && (
                <img
                  src={proxyMediaUrl(item.previewUrl)}
                  alt=""
                  aria-hidden="true"
                  className="media-backdrop"
                  draggable={false}
                />
              )}

              {!isNear ? (
                <div className="media-loader">
                  <div className="spinner" />
                </div>
              ) : item.isVideo ? (
                <div
                  className="zoom-stage"
                  style={
                    idx === slideIdx
                      ? { transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }
                      : undefined
                  }
                >
                  {!isReady && item.previewUrl && (
                    <img
                      src={proxyMediaUrl(item.previewUrl)}
                      alt=""
                      aria-hidden="true"
                      className="media-preview-blur"
                      draggable={false}
                    />
                  )}
                  <video
                    ref={(el) => {
                      videoRefs.current[idx] = el;
                    }}
                    src={videoSrc}
                    poster={item.previewUrl ? proxyMediaUrl(item.previewUrl) : undefined}
                    className="media-el fade-in"
                    style={{ opacity: isReady ? 1 : 0 }}
                    loop
                    muted={muted}
                    playsInline
                    preload={isActive && idx === slideIdx ? 'auto' : 'metadata'}
                    onClick={() => {
                      if (zoom <= 1) setPaused((p) => !p);
                    }}
                    onLoadedData={() => markReady(item.uid)}
                    onLoadedMetadata={(e) => {
                      if (idx === slideIdx) setVideoDuration(e.currentTarget.duration || 0);
                    }}
                    onTimeUpdate={(e) => {
                      if (idx === slideIdx) setVideoTime(e.currentTarget.currentTime || 0);
                    }}
                    onVolumeChange={(e) => {
                      if (idx === slideIdx && e.currentTarget.volume > 0 && muted && !e.currentTarget.muted) {
                        onToggleMute(false);
                      }
                    }}
                    onCanPlay={() => markReady(item.uid)}
                    onPlaying={() => markReady(item.uid)}
                    onWaiting={() => {
                      if (isActive && idx === slideIdx) {
                        setReadyMap((prev) => ({ ...prev, [item.uid]: false }));
                      }
                    }}
                    onError={(e) => {
                      const vid = e.currentTarget;
                      if (!vid.dataset.fallbackTried && primaryVideoUrl !== item.fileUrl) {
                        vid.dataset.fallbackTried = '1';
                        vid.src = proxyMediaUrl(item.fileUrl);
                        vid.load();
                      } else {
                        markError(item.uid);
                      }
                    }}
                  />
                  {paused && isActive && idx === slideIdx && (
                    <div className="play-indicator">
                      <Play size={26} fill="currentColor" />
                    </div>
                  )}
                </div>
              ) : (
                <div
                  className="zoom-stage"
                  style={
                    idx === slideIdx
                      ? { transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }
                      : undefined
                  }
                >
                  {!isReady && item.previewUrl && (
                    <img
                      src={proxyMediaUrl(item.previewUrl)}
                      alt=""
                      aria-hidden="true"
                      className="media-preview-blur"
                      draggable={false}
                    />
                  )}
                  <img
                    src={mediaSrc}
                    alt={item.tags.slice(0, 5).join(' ')}
                    className="media-el fade-in"
                    style={{ opacity: isReady ? 1 : 0 }}
                    draggable={false}
                    loading="eager"
                    decoding="async"
                    onLoad={() => markReady(item.uid)}
                    onError={(e) => {
                      const img = e.currentTarget;
                      const fallback = proxyMediaUrl(item.fileUrl);
                      if (!img.dataset.fallbackTried && primaryImageUrl !== item.fileUrl) {
                        img.dataset.fallbackTried = '1';
                        img.src = fallback;
                      } else {
                        markError(item.uid);
                      }
                    }}
                  />
                </div>
              )}

              {isNear && !isReady && !hasError && (
                <div className="media-loader">
                  {!item.previewUrl && (
                    <div className="skeleton-media-box skeleton-bg" />
                  )}
                  <div className="spinner" />
                </div>
              )}

              {hasError && (
                <div className="media-loader" style={{ pointerEvents: 'auto' }}>
                  <p>Failed to load media</p>
                  <button
                    className="tag-chip"
                    onClick={() => retryMedia(item.uid)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 12px' }}
                  >
                    <RefreshCw size={13} />
                    <span>Retry</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Double-tap heart burst */}
      {burstKey > 0 && (
        <div key={burstKey} className="heart-burst">
          <Heart size={88} fill="currentColor" />
        </div>
      )}

      {/* Zoom Reset Pill when zoomed in */}
      {zoom > 1 && (
        <button className="zoom-reset-pill" onClick={resetZoom}>
          <ZoomOut size={13} />
          <span>{zoom.toFixed(1)}x • Reset</span>
        </button>
      )}

      {/* Dots indicator when linked posts exist */}
      {!hideOverlays && slides.length > 1 && (
        <div className="carousel-dots" aria-label={`Slide ${slideIdx + 1} of ${slides.length}`}>
          {slides.map((s, idx) => (
            <button
              key={s.uid}
              className={`carousel-dot ${idx === slideIdx ? 'active' : ''}`}
              onClick={() => goToSlide(idx)}
              aria-label={`View post ${idx + 1}`}
            />
          ))}
        </div>
      )}

      {/* Prev/Next buttons for desktop / accessibility */}
      {!hideOverlays && slides.length > 1 && slideIdx > 0 && (
        <button
          className="carousel-nav prev"
          onClick={() => goToSlide(slideIdx - 1)}
          aria-label="Previous linked post"
        >
          <ChevronLeft size={18} />
        </button>
      )}
      {!hideOverlays && slides.length > 1 && slideIdx < slides.length - 1 && (
        <button
          className="carousel-nav next"
          onClick={() => goToSlide(slideIdx + 1)}
          aria-label="Next linked post"
        >
          <ChevronRight size={18} />
        </button>
      )}

      {/* Swipe hint for linked parent/child posts */}
      {!hideOverlays && hasLinks && slideIdx === 0 && (
        <div className="swipe-badge">
          <Layers size={12} />
          <span>
            {loadingLinked
              ? 'Loading...'
              : slides.length > 1
              ? `Swipe (${slides.length})`
              : 'Parent/Child'}
          </span>
        </div>
      )}

      {/* Right Action Rail */}
      {!hideOverlays && (
      <div className="action-rail">
        <button
          className="rail-btn"
          onClick={() => onToggleFavorite(currentPost)}
          aria-label={liked ? 'Unlike post' : 'Like post'}
          aria-pressed={liked}
        >
          <span className={`rail-circle ${liked ? 'liked' : ''}`}>
            <Heart size={20} fill={liked ? 'currentColor' : 'none'} />
          </span>
          <span>{currentPost.score + (liked ? 1 : 0)}</span>
        </button>

        <button
          className="rail-btn"
          onClick={cycleZoom}
          aria-label="Zoom media"
        >
          <span className="rail-circle">
            {zoom > 1 ? <ZoomOut size={19} /> : <ZoomIn size={19} />}
          </span>
          <span>{zoom > 1 ? `${zoom.toFixed(1)}x` : 'Zoom'}</span>
        </button>

        {currentPost.isVideo && currentPost.ext === 'mp4' && (
          <button
            className="rail-btn"
            onClick={handleFullscreen}
            aria-label="Fullscreen video"
          >
            <span className="rail-circle">
              <Maximize2 size={18} />
            </span>
            <span>Full</span>
          </button>
        )}

        {currentPost.isVideo && (
          <button
            className="rail-btn"
            onClick={() => onToggleMute(!muted)}
            aria-label={muted ? 'Unmute video' : 'Mute video'}
          >
            <span className="rail-circle">
              {muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
            </span>
            <span>{muted ? 'Muted' : 'Sound'}</span>
          </button>
        )}

        <button
          className="rail-btn"
          onClick={() => setShowAllTags((v) => !v)}
          aria-label="Toggle tags"
        >
          <span className="rail-circle">
            <Tag size={19} />
          </span>
          <span>Tags</span>
        </button>

        <a
          className="rail-btn"
          href={currentPost.pageUrl}
          target="_blank"
          rel="noreferrer"
          aria-label="Open original post"
        >
          <span className="rail-circle">
            <ExternalLink size={18} />
          </span>
          <span>Open</span>
        </a>
      </div>
      )}

      {/* Bottom Metadata & Tags */}
      {!hideOverlays && (
      <div className="reel-overlay">
        <div className="reel-meta-row">
          <span className={`meta-chip ${currentPost.source}`}>
            {currentPost.source} #{currentPost.id}
          </span>
          {currentPost.ext && (
            <span className="meta-chip">{currentPost.ext}</span>
          )}
          {slides.length > 1 && (
            <span className="meta-chip linked">
              <Layers size={11} />
              {slideIdx === 0 ? 'Current' : currentPost.id === post.parentId ? 'Parent' : 'Linked'} {slideIdx + 1}/{slides.length}
            </span>
          )}
        </div>

        <div
          className="tag-preview"
          style={showAllTags ? { maxHeight: '160px', overflowY: 'auto' } : undefined}
        >
          {(showAllTags ? currentPost.tags : currentPost.tags.slice(0, 3)).map((tag) => (
            <button
              key={tag}
              className="tag-chip"
              onClick={() => onTagClick(tag)}
            >
              #{tag}
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Instagram-style slim white progress line */}
      {!hideOverlays && currentPost.isVideo && videoDuration > 0 && (
        <div className="video-scrubber">
          <input
            type="range"
            className="video-range"
            min={0}
            max={videoDuration}
            step={0.05}
            value={Math.min(videoTime, videoDuration)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="Seek video"
            style={{
              background: `linear-gradient(to right, #ffffff ${(Math.min(videoTime, videoDuration) / videoDuration) * 100}%, rgba(255, 255, 255, 0.25) ${(Math.min(videoTime, videoDuration) / videoDuration) * 100}%)`,
            }}
          />
        </div>
      )}
    </article>
  );
}
