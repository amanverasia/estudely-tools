// Shared by the metadata-only destination checks and the lazy file tools.
export const MiB = 1024 * 1024
export const maxText = 4 * MiB
export const maxAudio = 16 * MiB
export const maxTemplate = 16 * MiB
export const maxOutputs = 1000
export const maxZipTotal = 256 * MiB
export const maxDigest = 128 * MiB
export const maxPlain = 64 * MiB
export const maxLockName = 4096
// Estudely v1: magic/version, salt, IV, name length, name and GCM tag.
export const maxEncrypted = maxPlain + 9 + 16 + 12 + 2 + maxLockName + 16
