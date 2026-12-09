import { constants } from "node:fs"
import { access, copyFile, link, unlink } from "node:fs/promises"
import { join } from "node:path"

export const EXTENSIONS = ["mp4", "png", "txt"] as const
export type Extension = (typeof EXTENSIONS)[number]

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Picks `<base>.mp4/.png/.txt`, or `<base>-2`, `-3`, … so that none of the three names exists yet.
 * The set shares one suffix so the video, poster and text stay matched.
 */
export async function chooseBase(dir: string, base: string): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`
    const taken = await Promise.all(EXTENSIONS.map((ext) => exists(join(dir, `${candidate}.${ext}`))))
    if (!taken.some(Boolean)) return candidate
  }
  throw new Error(`Too many existing ${base} files in ${dir}`)
}

/** Moves a finished temp file to its final name without ever replacing an existing file. */
export async function publish(temp: string, target: string): Promise<void> {
  try {
    await link(temp, target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "EEXIST") throw new Error(`${target} already exists; not overwriting it`)
    // Some filesystems cannot hard-link; fall back to an exclusive copy.
    if (code === "EPERM" || code === "ENOTSUP" || code === "EXDEV" || code === "ENOSYS") {
      await copyFile(temp, target, constants.COPYFILE_EXCL)
    } else throw error
  }
  await unlink(temp).catch(() => {})
}
