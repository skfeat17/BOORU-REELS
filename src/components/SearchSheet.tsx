import { useEffect, useState } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import type { ApiCredentials, ContentMode, SourceName, TagSuggestion } from '../types';
import { fetchTagSuggestions, optimizeSearchQuery } from '../api';

function formatReadableName(tag: string): string {
  return tag
    .replace(/_/g, ' ')
    .replace(/\(([^)]+)\)/g, (_, inner: string) => `(${inner.replace(/\b\w/g, (c) => c.toUpperCase())})`)
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

interface SearchSheetProps {
  open: boolean;
  onClose: () => void;
  query: string;
  mode: ContentMode;
  sources: SourceName[];
  creds: ApiCredentials;
  watchedCount: number;
  onClearWatched: () => void;
  onApplySearch: (newQuery: string) => void;
  onToggleSource: (source: SourceName) => void;
  onUpdateCreds: (creds: ApiCredentials) => void;
}

const SFW_QUICK = ['scenery', 'original', 'catgirl', 'sunset', 'cyberpunk', 'sky'];
const NSFW_QUICK = ['original', 'solo', 'long_hair', 'blush', 'bikini', 'lingerie'];

export function SearchSheet({
  open,
  onClose,
  query,
  mode,
  sources,
  creds,
  watchedCount,
  onClearWatched,
  onApplySearch,
  onToggleSource,
  onUpdateCreds,
}: SearchSheetProps) {
  const [draft, setDraft] = useState(query);
  const [suggestions, setSuggestions] = useState<TagSuggestion[]>([]);
  const [optimizing, setOptimizing] = useState(false);

  useEffect(() => {
    setDraft(query);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => {
      if (draft.trim().length >= 2) {
        fetchTagSuggestions(draft, creds).then(setSuggestions);
      } else {
        setSuggestions([]);
      }
    }, 220);
    return () => clearTimeout(id);
  }, [draft, open, creds]);

  if (!open) return null;

  const quickTags = mode === 'sfw' ? SFW_QUICK : NSFW_QUICK;

  const pickSuggestion = (tagName: string) => {
    setSuggestions([]);
    onApplySearch(tagName);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = draft.trim();
    if (!raw) {
      onApplySearch('');
      onClose();
      return;
    }
    setOptimizing(true);
    try {
      const { tags } = await optimizeSearchQuery(raw);
      onApplySearch(tags || raw);
      onClose();
    } finally {
      setOptimizing(false);
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-header">
          <h2>Search &amp; Sources</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="search-box">
            <Search size={18} color="#a1a1aa" />
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Search Gelbooru tags (e.g. scenery sunset)..."
            />
            {draft && (
              <button type="button" onClick={() => setDraft('')} aria-label="Clear search">
                <X size={16} color="#a1a1aa" />
              </button>
            )}
          </div>

          {suggestions.length > 0 && (
            <div className="suggestion-list">
              {suggestions.map((s) => (
                <button
                  type="button"
                  key={s.name}
                  className="suggestion-item"
                  onClick={() => pickSuggestion(s.name)}
                >
                  <span>{formatReadableName(s.name)}</span>
                </button>
              ))}
            </div>
          )}

          <button type="submit" className="primary-btn" disabled={optimizing}>
            {optimizing ? <Sparkles size={16} /> : <Search size={16} />}
            <span>{optimizing ? 'Matching Danbooru tags...' : 'Smart Search'}</span>
          </button>
        </form>

        <div>
          <div className="section-label">Popular Tags ({mode.toUpperCase()})</div>
          <div className="quick-tags">
            {quickTags.map((tag) => (
              <button
                key={tag}
                className="tag-chip"
                onClick={() => {
                  onApplySearch(tag);
                  onClose();
                }}
              >
                #{tag}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="section-label">Media Sources</div>
          <div className="source-toggles">
            <button
              className={`source-pill ${sources.includes('gelbooru') ? 'active' : ''}`}
              onClick={() => onToggleSource('gelbooru')}
            >
              Gelbooru
            </button>
            <button
              className={`source-pill ${sources.includes('danbooru') ? 'active' : ''}`}
              onClick={() => onToggleSource('danbooru')}
            >
              Danbooru
            </button>
          </div>
        </div>

        <div>
          <div className="section-label">Watched History ({watchedCount})</div>
          <button
            type="button"
            className="source-pill"
            style={{ width: '100%' }}
            onClick={onClearWatched}
            disabled={watchedCount === 0}
          >
            {watchedCount > 0 ? `Clear ${watchedCount} Watched Posts` : 'No Watched Posts Yet'}
          </button>
        </div>

        <div>
          <div className="section-label">Optional API Credentials (Gelbooru / Danbooru)</div>
          <div className="creds-grid">
            <input
              className="creds-input"
              placeholder="Gelbooru User ID"
              value={creds.gelbooruUserId}
              onChange={(e) => onUpdateCreds({ ...creds, gelbooruUserId: e.target.value })}
            />
            <input
              className="creds-input"
              placeholder="Gelbooru API Key"
              type="password"
              value={creds.gelbooruApiKey}
              onChange={(e) => onUpdateCreds({ ...creds, gelbooruApiKey: e.target.value })}
            />
            <input
              className="creds-input"
              placeholder="Danbooru Login"
              value={creds.danbooruLogin}
              onChange={(e) => onUpdateCreds({ ...creds, danbooruLogin: e.target.value })}
            />
            <input
              className="creds-input"
              placeholder="Danbooru API Key"
              type="password"
              value={creds.danbooruApiKey}
              onChange={(e) => onUpdateCreds({ ...creds, danbooruApiKey: e.target.value })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
