import { type FileLike, isImage, isPdf } from './file-kind'
import { MAX_IMAGES } from './image-names'

const picture = (file: FileLike) => !isPdf(file) && isImage(file)

// Assign by position, even if the same File occurs more than once. PDFs keep
// their position among the certificates and never take a picture slot.
export function examFiles<T extends FileLike>(files: T[]) {
  const roles: T[] = [], certificates: T[] = []
  for (const file of files) {
    if (roles.length < 2 && picture(file)) roles.push(file)
    else certificates.push(file)
  }
  return { photo: roles[0], signature: roles[1], certificates }
}

export function certificateProblem(files: FileLike[]) {
  let count = 0
  for (const file of files) if (picture(file)) count++
  if (count > MAX_IMAGES)
    return `${count} certificate images selected. Choose ${MAX_IMAGES} or fewer, or convert some to PDF first.`
}
