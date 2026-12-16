export interface FileLike { name: string; type: string }

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif', 'image/heic', 'image/heif', 'image/tiff'])
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i

export const isPdf = (f: FileLike) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
export const isImage = (f: FileLike) => IMAGE_TYPES.has(f.type) || (!f.type.startsWith('image/') && IMAGE_EXT.test(f.name))
export const isAudio = (f: FileLike) => f.type.startsWith('audio/') || /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav|wave|weba)$/i.test(f.name)
export const isSupported = (f: FileLike) => isPdf(f) || isImage(f)
