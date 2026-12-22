// Cleans and checks everything people type into forms.

export class InputError extends Error {
  constructor(message, field) {
    super(message);
    this.status = 400;
    this.field = field;
  }
}

const LIMITS = { name: 60, act: 40, bio: 200, roomName: 60, link: 300 };

const PLATFORMS = {
  instagram: {
    label: 'Instagram',
    hosts: ['instagram.com'],
    handle: /^[A-Za-z0-9._]{1,30}$/,
    toUrl: (h) => `https://www.instagram.com/${h}`,
  },
  tiktok: {
    label: 'TikTok',
    hosts: ['tiktok.com'],
    handle: /^[A-Za-z0-9._]{2,24}$/,
    toUrl: (h) => `https://www.tiktok.com/@${h}`,
  },
  spotify: { label: 'Spotify', hosts: ['spotify.com', 'spotify.link'] },
  youtube: {
    label: 'YouTube',
    hosts: ['youtube.com', 'youtu.be'],
    handle: /^[\p{L}\p{N}._-]{3,30}$/u,
    toUrl: (h) => `https://www.youtube.com/@${encodeURIComponent(h)}`,
  },
  website: { label: 'Website' },
};

export function cleanText(value, max, label, field) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new InputError(`${label} must be text.`, field);
  // Strip control characters and the invisible ones that can reverse or hide text.
  const text = value
    .replace(/[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if ([...text].length > max) {
    throw new InputError(`${label} can be at most ${max} characters.`, field);
  }
  return text;
}

export function cleanLink(platform, value) {
  const { label, hosts, handle, toUrl } = PLATFORMS[platform];
  const text = cleanText(value, LIMITS.link, label, platform);
  if (!text) return '';

  if (handle) {
    const bare = text.replace(/^@/, '');
    // "instagram.com" on its own also looks like a handle; treat it as a URL.
    if (handle.test(bare) && !hosts.includes(bare.toLowerCase())) return toUrl(bare);
  }

  const help = handle
    ? `Enter your ${label} @handle or a link to your profile.`
    : `Enter a full ${label} link, starting with https://`;

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/:]+\.[^/:]+:\d/.test(text);
  let url;
  try {
    url = new URL(hasScheme ? text : `https://${text}`);
  } catch {
    throw new InputError(help, platform);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new InputError(help, platform);
  }
  const host = url.hostname.toLowerCase();
  if (!host.includes('.')) throw new InputError(help, platform);
  if (hosts && !hosts.some((h) => host === h || host.endsWith(`.${h}`))) {
    throw new InputError(`That isn't a ${label} link. ${help}`, platform);
  }
  return url.href;
}

export function cleanProfile(input) {
  const body = input && typeof input === 'object' ? input : {};
  const name = cleanText(body.name, LIMITS.name, 'Stage name', 'name');
  if (!name) throw new InputError('Enter your stage name.', 'name');
  const links = {};
  for (const platform of Object.keys(PLATFORMS)) {
    const url = cleanLink(platform, body.links?.[platform]);
    if (url) links[platform] = url;
  }
  return {
    name,
    act: cleanText(body.act, LIMITS.act, 'Type of act', 'act'),
    bio: cleanText(body.bio, LIMITS.bio, 'Bio', 'bio'),
    links,
  };
}

export function cleanRoomName(value) {
  return cleanText(value, LIMITS.roomName, 'Night name', 'name') || 'Open Mic Night';
}
