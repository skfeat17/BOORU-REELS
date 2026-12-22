import { useEffect, useState } from 'react';
import { Plus, Search, Sparkles, Tag, X } from 'lucide-react';
import type { ApiCredentials, ContentMode, SourceName, TagSuggestion } from '../types';
import { fetchTagSuggestions, optimizeSearchQuery } from '../api';

const RECENT_TAGS_KEY = 'booru-reels-recent-tags';
const MAX_RECENT_TAGS = 100;

function loadRecentTags(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_TAGS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === 'string').slice(0, MAX_RECENT_TAGS)
      : [];
  } catch {
    return [];
  }
}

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
  const [tagDraft, setTagDraft] = useState('');
  const [tagSuggestions, setTagSuggestions] = useState<TagSuggestion[]>([]);
  const [recentTags, setRecentTags] = useState<string[]>(loadRecentTags);
  const [addedTags, setAddedTags] = useState<string[]>([]);
  const [mainSuggestionSelected, setMainSuggestionSelected] = useState(false);
  const [optimizing, setOptimizing] = useState(false);

  useEffect(() => {
    setDraft(query);
    setAddedTags([]);
    setTagDraft('');
    setTagSuggestions([]);
    setMainSuggestionSelected(false);
  }, [query, open]);

  useEffect(() => {
    if (!open || mainSuggestionSelected) {
      setSuggestions([]);
      return;
    }
    const id = setTimeout(() => {
      if (draft.trim().length >= 2) {
        fetchTagSuggestions(draft, creds).then(setSuggestions);
      } else {
        setSuggestions([]);
      }
    }, 220);
    return () => clearTimeout(id);
  }, [draft, open, creds, mainSuggestionSelected]);

  useEffect(() => {
    if (!open) return;
    const term = tagDraft.trim().replace(/\s+/g, '_').toLowerCase();
    if (!term) {
      setTagSuggestions([]);
      return;
    }

    const localMatches = recentTags
      .filter((tag) => tag.toLowerCase().startsWith(term))
      .map((name) => ({ name, count: 0 }));
    setTagSuggestions(localMatches.slice(0, 8));
    if (term.length < 2) return;

    let cancelled = false;
    const id = setTimeout(() => {
      fetchTagSuggestions(term, creds).then((remoteMatches) => {
        if (cancelled) return;
        const seen = new Set(localMatches.map((tag) => tag.name.toLowerCase()));
        const merged = [
          ...localMatches,
          ...remoteMatches.filter((tag) => {
            const key = tag.name.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }),
        ];
        setTagSuggestions(merged.slice(0, 8));
      });
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [tagDraft, open, creds, recentTags]);

  if (!open) return null;

  const quickTags = mode === 'sfw' ? SFW_QUICK : NSFW_QUICK;

  const rememberTags = (tags: string[]) => {
    let next = recentTags;
    for (const tag of tags) {
      next = [tag, ...next.filter((recent) => recent.toLowerCase() !== tag.toLowerCase())];
    }
    next = next.slice(0, MAX_RECENT_TAGS);
    setRecentTags(next);
    try {
      localStorage.setItem(RECENT_TAGS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const rememberTag = (tag: string) => rememberTags([tag]);

  const pickSuggestion = (tagName: string) => {
    setSuggestions([]);
    rememberTag(tagName);
    setDraft(tagName);
    setAddedTags([]);
    setMainSuggestionSelected(true);
  };

  const addTag = () => {
    const tag = tagDraft.trim().replace(/\s+/g, '_');
    if (!tag) return;

    const currentTags = draft.trim().split(/\s+/).filter(Boolean);
    if (!currentTags.some((current) => current.toLowerCase() === tag.toLowerCase())) {
      setDraft([...currentTags, tag].join(' '));
      setAddedTags([...addedTags, tag]);
    }
    rememberTag(tag);
    setTagDraft('');
    setTagSuggestions([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = draft.trim();
    if (!raw) {
      onApplySearch('');
      onClose();
      return;
    }
    if (addedTags.length > 0) {
      onApplySearch(raw);
      onClose();
      return;
    }
    setOptimizing(true);
    try {
      const { tags } = await optimizeSearchQuery(raw);
      const finalTags = tags || raw;
      rememberTags(finalTags.split(/\s+/).filter(Boolean));
      onApplySearch(finalTags);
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
              onChange={(e) => {
                setDraft(e.target.value);
                setAddedTags([]);
                setMainSuggestionSelected(false);
              }}
              placeholder="Search Gelbooru tags (e.g. scenery sunset)..."
            />
            {draft && (
              <button
                type="button"
                onClick={() => {
                  setDraft('');
                  setAddedTags([]);
                  setMainSuggestionSelected(false);
                }}
                aria-label="Clear search"
              >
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

          <div className="tag-builder">
            <div className="section-label">Add tags to this search</div>
            <div className="tag-entry-row">
              <div className="search-box">
                <Tag size={18} color="#a1a1aa" />
                <input
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  placeholder="Type a tag..."
                  autoComplete="off"
                />
                {tagDraft && (
                  <button type="button" onClick={() => setTagDraft('')} aria-label="Clear tag">
                    <X size={16} color="#a1a1aa" />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="add-tag-btn"
                onClick={addTag}
                disabled={!tagDraft.trim()}
              >
                <Plus size={16} />
                <span>Add Tag</span>
              </button>
            </div>

            {tagSuggestions.length > 0 && (
              <div className="suggestion-list">
                {tagSuggestions.map((suggestion) => (
                  <button
                    type="button"
                    key={suggestion.name}
                    className="suggestion-item"
                    onClick={() => setTagDraft(suggestion.name)}
                  >
                    <span>{formatReadableName(suggestion.name)}</span>
                  </button>
                ))}
              </div>
            )}

            {addedTags.length > 0 && (
              <div className="added-tags-note">
                Added: {addedTags.map((tag) => `#${tag}`).join(' ')}
              </div>
            )}
          </div>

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
                  rememberTag(tag);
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
