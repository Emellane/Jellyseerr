export type MediaType = 'movie' | 'tv';

export interface MediaItem {
  id: string;
  title: string;
  type: MediaType;
  overview: string;
  releaseDate: string;
  rating: number; // 0-10
  genres: string[];
  posterUrl: string;
  backdropUrl: string;
  cast: string[];
  creator: string;
  status?: 'none' | 'pending' | 'requested' | 'approved' | 'downloading' | 'error' | 'available' | 'partially_available' | 'declined';
  progress?: number;
  originalTitle?: string;
  tagline?: string;
  productionStatus?: string;
  runtime?: number;
  originalLanguage?: string;
  productionCountries?: string[];
  studios?: string[];
  networks?: string;
  networkItems?: Array<{ id: number; name: string }>;
  seasons?: any[];
  autoRequestNewSeasons?: boolean;
  tags?: (string | { id: number; name: string })[];
  collection?: {
    id: number;
    name: string;
    posterUrl?: string | null;
    backdropUrl?: string | null;
  } | null;
  tmdbId?: string;
  tvdbId?: string;
  imdbId?: string;
  jellyfinId?: string;
  radarrId?: string;
  sonarrId?: string;
  libraryId?: string;
}

export interface RequestedByObj {
  userId: string;
  userName: string;
}

export interface RequestedSeason {
  seasonNumber: number;
  status: 'pending' | 'requested' | 'approved' | 'declined' | 'available' | 'partially_available';
  episodeCount: number;
  requestedBy?: RequestedByObj;
  approvedBy?: RequestedByObj;
  approvedAt?: string;
}

export interface MediaRequest {
  id: string;
  mediaId: string;
  tmdbId?: string;
  title: string;
  type: MediaType;
  posterUrl: string;
  posterPath?: string;
  releaseDate: string;
  releaseYear?: string;
  overview?: string;
  status: 'pending' | 'requested' | 'approved' | 'downloading' | 'error' | 'available' | 'partially_available' | 'declined';
  progress: number; // 0-100
  requestedBy: string | RequestedByObj; // Support both string and object
  requestedAt: string; // ISO string
  approvedBy?: RequestedByObj;
  approvedAt?: string;
  createdAt?: string; // ISO string
  qualityProfile: string;
  rootFolder: string;
  seasonsSelected?: number[]; // For backward compatibility
  seasons?: RequestedSeason[]; // Detail of requested seasons
  autoRequestNewSeasons?: boolean;
  needsApproval?: boolean;
  forwardError?: string;
}

export interface RootFolderInfo {
  path: string;
  freeSpace?: number;
  totalSpace?: number;
  freeSpaceFormatted?: string;
}

export interface AppSettings {
  radarrUrl: string;
  radarrApiKey: string;
  radarrEnabled: boolean;
  sonarrUrl: string;
  sonarrApiKey: string;
  sonarrEnabled: boolean;
  jellyfinUrl: string;
  jellyfinApiKey: string;
  jellyfinEnabled: boolean;
  qbittorrentUrl?: string;
  qbittorrentUsername?: string;
  qbittorrentPassword?: string;
  qbittorrentEnabled?: boolean;
  autoApproveMovies: boolean;
  autoApproveTV: boolean;
  tmdbApiKey?: string;
}

export interface ActivityLog {
  id: string;
  timestamp: string;
  service: 'Radarr' | 'Sonarr' | 'Jellyfin' | 'qBittorrent' | 'Jellyseerr' | 'System';
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface DashboardStats {
  totalRequests: number;
  pendingRequests: number;
  approvedRequests: number;
  availableRequests: number;
}

export type UserRole = 'admin' | 'user' | 'requestor';

export interface UserPermissions {
  canRequest: boolean;
  canApprove: boolean;
  canReject: boolean;
  canManageSettings: boolean;
}

export interface User {
  id: string;
  username: string;
  email: string;
  role: UserRole;
  permissions: UserPermissions;
}

export interface CollectionPart {
  id: string;
  tmdbId: number;
  title: string;
  overview: string;
  releaseDate?: string;
  posterUrl: string;
  backdropUrl?: string;
  rating?: number;
  status: 'available' | 'partially_available' | 'pending' | 'requested' | 'approved' | 'downloading' | 'none';
}

export interface CollectionItem {
  id: number;
  name: string;
  overview: string;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  status: 'available' | 'partially_available' | 'not_available';
  parts: CollectionPart[];
  recommendations?: MediaItem[];
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profileUrl: string | null;
  order?: number;
}

export interface CrewMember {
  id: number;
  name: string;
  job: string;
  department: string;
  profileUrl: string | null;
}

export interface PersonDetails {
  id: number;
  name: string;
  biography: string;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  profileUrl: string | null;
  imdbId: string | null;
  tmdbId: number;
  alsoKnownAs: string[];
  homepage: string | null;
}

export interface PersonAppearanceMedia extends MediaItem {
  character?: string;
}

export type FollowType = 'person' | 'studio' | 'network' | 'collection' | 'genre';

export interface UserFollow {
  followType: FollowType;
  targetId: string;
  name: string;
  imageUrl?: string | null;
  meta?: Record<string, any> | null;
  addedAt: string;
}

export interface FollowedFeedItem extends MediaItem {
  followedSource?: {
    followType: FollowType;
    targetId: string;
    name: string;
  };
}



