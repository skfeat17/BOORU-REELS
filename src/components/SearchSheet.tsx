import { useEffect, useState } from 'react';
import { Plus, Search, Sparkles, Star, Tag, X } from 'lucide-react';
import type { ApiCredentials, ContentMode, SourceName, TagSuggestion } from '../types';
import { fetchTagSuggestions, optimizeSearchQuery } from '../api';

const RECENT_TAGS_KEY = 'booru-reels-recent-tags';
const FAVORITE_TAGS_KEY = 'booru-reels-favorite-tags';
const RECENT_SEARCHES_KEY = 'booru-reels-recent-searches';
const FAVORITE_SEARCHES_KEY = 'booru-reels-favorite-searches';
const MAX_RECENT_TAGS = 100;
const MAX_SAVED_SEARCHES = 50;

function loadSavedTags(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? Array.from(new Set(parsed.filter((tag): tag is string => typeof tag === 'string'))).slice(
          0,
          MAX_RECENT_TAGS
        )
      : [];
  } catch {
    return [];
  }
}

function loadRecentTags(): string[] {
  return loadSavedTags(RECENT_TAGS_KEY);
}

function loadSearches(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? Array.from(new Set(parsed.filter((search): search is string => typeof search === 'string'))).slice(
          0,
          MAX_SAVED_SEARCHES
        )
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
}: SearchSheetProps) {
  const [draft, setDraft] = useState(query);
  const [suggestions, setSuggestions] = useState<TagSuggestion[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [tagSuggestions, setTagSuggestions] = useState<TagSuggestion[]>([]);
  const [recentTags, setRecentTags] = useState<string[]>(loadRecentTags);
  const [favoriteTags, setFavoriteTags] = useState<string[]>(() => loadSavedTags(FAVORITE_TAGS_KEY));
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    loadSearches(RECENT_SEARCHES_KEY)
  );
  const [favoriteSearches, setFavoriteSearches] = useState<string[]>(() =>
    loadSearches(FAVORITE_SEARCHES_KEY)
  );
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

    const localNames = new Set<string>();
    const localMatches = [...favoriteTags, ...recentTags]
      .filter((tag) => {
        const key = tag.toLowerCase();
        if (!key.startsWith(term) || localNames.has(key)) return false;
        localNames.add(key);
        return true;
      })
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
  }, [tagDraft, open, creds, recentTags, favoriteTags]);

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

  const rememberSearch = (search: string) => {
    const normalized = search.trim();
    if (!normalized) return;
    const next = [
      normalized,
      ...recentSearches.filter((recent) => recent.toLowerCase() !== normalized.toLowerCase()),
    ].slice(0, MAX_SAVED_SEARCHES);
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const removeRecentSearch = (search: string) => {
    const next = recentSearches.filter((recent) => recent !== search);
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {
      // ignore storage errors
    }
  };

  const toggleFavoriteSearch = (search: string) => {
    const next = favoriteSearches.some((favorite) => favorite.toLowerCase() === search.toLowerCase())
      ? favoriteSearches.filter((favorite) => favorite.toLowerCase() !== search.toLowerCase())
      : [search, ...favoriteSearches].slice(0, MAX_SAVED_SEARCHES);
    setFavoriteSearches(next);
    try {
      localStorage.setItem(FAVORITE_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const selectSearch = (search: string) => {
    rememberSearch(search);
    setDraft(search);
    setAddedTags([]);
    setMainSuggestionSelected(true);
    onApplySearch(search);
    onClose();
  };

  const toggleFavoriteTag = (tag: string) => {
    const next = favoriteTags.some((favorite) => favorite.toLowerCase() === tag.toLowerCase())
      ? favoriteTags.filter((favorite) => favorite.toLowerCase() !== tag.toLowerCase())
      : [tag, ...favoriteTags].slice(0, MAX_RECENT_TAGS);
    setFavoriteTags(next);
    try {
      localStorage.setItem(FAVORITE_TAGS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const appendTag = (value: string) => {
    const tag = value.trim().replace(/\s+/g, '_');
    if (!tag) return;

    const currentTags = draft.trim().split(/\s+/).filter(Boolean);
    if (!currentTags.some((current) => current.toLowerCase() === tag.toLowerCase())) {
      setDraft([...currentTags, tag].join(' '));
      setAddedTags((previous) =>
        previous.some((added) => added.toLowerCase() === tag.toLowerCase())
          ? previous
          : [...previous, tag]
      );
    }
    rememberTag(tag);
  };

  const pickSuggestion = (tagName: string) => {
    setSuggestions([]);
    rememberTag(tagName);
    setDraft(tagName);
    setAddedTags([]);
    setMainSuggestionSelected(true);
  };

  const addTag = () => {
    appendTag(tagDraft);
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
    if (addedTags.length > 0 || mainSuggestionSelected) {
      rememberSearch(raw);
      onApplySearch(raw);
      onClose();
      return;
    }
    setOptimizing(true);
    try {
      const { tags } = await optimizeSearchQuery(raw);
      const finalTags = tags || raw;
      rememberTags(finalTags.split(/\s+/).filter(Boolean));
      rememberSearch(finalTags);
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
                  <div className="suggestion-row" key={suggestion.name}>
                    <button
                      type="button"
                      className="suggestion-item"
                      onClick={() => setTagDraft(suggestion.name)}
                    >
                      <span>{formatReadableName(suggestion.name)}</span>
                    </button>
                    <button
                      type="button"
                      className={`tag-favorite-btn ${favoriteTags.includes(suggestion.name) ? 'active' : ''}`}
                      onClick={() => toggleFavoriteTag(suggestion.name)}
                      aria-label={
                        favoriteTags.includes(suggestion.name)
                          ? `Remove ${suggestion.name} from favorite tags`
                          : `Add ${suggestion.name} to favorite tags`
                      }
                      aria-pressed={favoriteTags.includes(suggestion.name)}
                      title={favoriteTags.includes(suggestion.name) ? 'Unfavorite tag' : 'Favorite tag'}
                    >
                      <Star
                        size={17}
                        fill={favoriteTags.includes(suggestion.name) ? 'currentColor' : 'none'}
                      />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {favoriteTags.length > 0 && (
              <div className="favorite-tags">
                <div className="section-label">Favorite Tags</div>
                <div className="favorite-tag-list">
                  {favoriteTags.map((tag) => (
                    <div className="favorite-tag-chip" key={tag}>
                      <button
                        type="button"
                        className="favorite-tag-name"
                        onClick={() => appendTag(tag)}
                      >
                        #{formatReadableName(tag)}
                      </button>
                      <button
                        type="button"
                        className="favorite-tag-remove"
                        onClick={() => toggleFavoriteTag(tag)}
                        aria-label={`Remove ${tag} from favorite tags`}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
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

        {recentSearches.length > 0 && (
          <div className="search-history-section">
            <div className="search-history-header">
              <div className="section-label">Recent Searches</div>
              <button type="button" className="search-history-clear" onClick={clearRecentSearches}>
                Clear
              </button>
            </div>
            <div className="search-entry-list">
              {recentSearches.map((search) => {
                const isFavorite = favoriteSearches.some(
                  (favorite) => favorite.toLowerCase() === search.toLowerCase()
                );
                return (
                  <div className="search-entry-row recent-search-row" key={search}>
                    <button
                      type="button"
                      className="search-entry-query"
                      onClick={() => selectSearch(search)}
                      title={search}
                    >
                      {search}
                    </button>
                    <button
                      type="button"
                      className={`search-entry-action ${isFavorite ? 'active' : ''}`}
                      onClick={() => toggleFavoriteSearch(search)}
                      aria-label={isFavorite ? `Unfavorite search ${search}` : `Favorite search ${search}`}
                      aria-pressed={isFavorite}
                    >
                      <Star size={16} fill={isFavorite ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      type="button"
                      className="search-entry-remove"
                      onClick={() => removeRecentSearch(search)}
                      aria-label={`Remove recent search ${search}`}
                    >
                      <X size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {favoriteSearches.length > 0 && (
          <div className="search-history-section">
            <div className="section-label">Favorite Searches</div>
            <div className="search-entry-list">
              {favoriteSearches.map((search) => (
                <div className="search-entry-row" key={search}>
                  <button
                    type="button"
                    className="search-entry-query"
                    onClick={() => selectSearch(search)}
                    title={search}
                  >
                    {search}
                  </button>
                  <button
                    type="button"
                    className="search-entry-action active"
                    onClick={() => toggleFavoriteSearch(search)}
                    aria-label={`Unfavorite search ${search}`}
                    aria-pressed="true"
                  >
                    <Star size={16} fill="currentColor" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="section-label">Popular Tags ({mode.toUpperCase()})</div>
          <div className="quick-tags">
            {quickTags.map((tag) => (
              <button
                key={tag}
                className="tag-chip"
                onClick={() => {
                  rememberTag(tag);
                  selectSearch(tag);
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

      </div>
    </div>
  );
}
