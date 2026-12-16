export interface FileLike { name: string; type: string }

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif', 'image/heic', 'image/heif', 'image/tiff'])
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i
// An audio-only WebM can be labelled video/webm. Preflight checks the tracks.
const AUDIO_EXT = new Set(['.aac', '.flac', '.m4a', '.mp3', '.oga', '.ogg', '.opus', '.wav', '.wave', '.weba', '.webm'])
export const audioAccept = ['audio/*', ...AUDIO_EXT].join(',')

export const isPdf = (f: FileLike) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
export const isImage = (f: FileLike) => IMAGE_TYPES.has(f.type) || (!f.type.startsWith('image/') && IMAGE_EXT.test(f.name))
export const isAudio = (f: FileLike) => f.type.startsWith('audio/') || AUDIO_EXT.has(f.name.slice(f.name.lastIndexOf('.')).toLowerCase())
export const isSupported = (f: FileLike) => isPdf(f) || isImage(f)
