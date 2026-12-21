export type SourceName = 'gelbooru' | 'danbooru';
export type ContentMode = 'sfw' | 'nsfw';
export type MediaKind = 'static' | 'gif';

export interface BooruPost {
  id: number;
  source: SourceName;
  uid: string;
  fileUrl: string;
  previewUrl: string;
  sampleUrl: string;
  isAnimated: boolean;
  isVideo: boolean;
  ext: string;
  width: number;
  height: number;
  rating: string;
  score: number;
  tags: string[];
  parentId: number | null;
  hasChildren: boolean;
  sourceUrl: string;
  pageUrl: string;
  createdAt: string;
}

export interface TagSuggestion {
  name: string;
  count: number;
  category?: number;
}

export interface ApiCredentials {
  gelbooruUserId: string;
  gelbooruApiKey: string;
  danbooruLogin: string;
  danbooruApiKey: string;
}
