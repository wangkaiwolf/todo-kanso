// Relay discovery: a desktop host whose projects live on relayed runtimes (e.g. WSL distros)
// lists no workspaces through the host API, while the `orca` CLI sees them all. The pure parts
// (shape mapping and path translation) live here so they can be tested without a host or a CLI.
import { execFile } from 'node:child_process'

/** The workspace shape `checkouts` and `workspaces` consume, from either source. */
export type RelayWorkspace = {
  id: string
  name: string
  branch: string | null
  project: string | null
  path: string
  hostId: string
}

/** One `worktree ps --json` worktree row, as far as relay discovery reads it. */
export type PsWorktree = {
  worktreeId?: string
  workspaceKind?: string
  repo?: string
  path?: string
  branch?: string | null
  displayName?: string | null
}

/** The distro behind a relay environment id (`wsl:ubuntu` → `ubuntu`); null for hosts a worker
 * cannot open through the local filesystem. */
export const wslDistro = (envId: string): string | null =>
  envId.startsWith('wsl:') ? envId.slice(4) || null : null

/**
 * A Windows worker opens files of a WSL workspace through the per-distro UNC share; the same path
 * on Linux or macOS, and any non-WSL relay, passes through untouched.
 */
export const toFsPath = (path: string, envId: string, platform: string): string => {
  const distro = platform === 'win32' ? wslDistro(envId) : null
  return distro && path.startsWith('/') ? `\\\\wsl.localhost\\${distro}${path.replaceAll('/', '\\')}` : path
}

/**
 * Absolute paths to try for the `orca` CLI. A plugin worker's PATH usually lacks it: on Windows
 * the CLI ships next to the running app, on macOS inside the app bundle; each absolute PATH
 * folder may hold it too. The running app binary itself is skipped (its name is not `orca`).
 */
export const cliCandidates = (platform: string, execPath: string, pathEnv = ''): string[] => {
  if (platform !== 'win32') return ['/Applications/Orca.app/Contents/Resources/bin/orca', 'orca']
  const bundled = execPath.replace(/[^\\/]*$/, '') + 'resources\\bin\\orca.exe'
  const seen = new Set([execPath.replace(/\//g, '\\').toLowerCase(), bundled.toLowerCase()])
  const candidates = [bundled]
  for (const entry of pathEnv.split(';')) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1')
    if (!/^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(dir)) continue
    const file = dir.replace(/[\\/]+$/, '') + '\\orca.exe'
    if (seen.has(file.replace(/\//g, '\\').toLowerCase())) continue
    seen.add(file.replace(/\//g, '\\').toLowerCase())
    candidates.push(file)
  }
  return candidates
}

/**
 * The realpath of a mapped UNC folder, resolved on the WSL side. The Windows 9P bridge surfaces
 * Linux directory symlinks as reparse points it does not follow, so a folder that is a symlink
 * inside its repo (e.g. a localstore-managed `docs/todos`) is invisible through the share path
 * that maps the repo. Ask WSL for the real path and re-map it; idempotent, and any failure
 * keeps the original path.
 */
export const relayReal = async (path: string): Promise<string> => {
  const m = path.match(/^\\\\wsl\.localhost\\([^\\]+)\\(.*)$/)
  if (!m) return path
  const posix = '/' + m[2].replaceAll('\\', '/')
  const real = await new Promise<string>((resolve) => execFile('wsl.exe', ['-d', m[1], '--exec', 'realpath', posix],
    { timeout: 10_000, windowsHide: true }, (error, stdout) => resolve(error ? '' : stdout.trim())))
  return real.startsWith('/') ? `\\\\wsl.localhost\\${m[1]}\\${real.slice(1).replaceAll('/', '\\')}` : path
}

/**
 * `worktree ps` rows of the environment `envId` as workspace rows: git worktrees that name a repo,
 * with paths mapped for this platform. Linked worktrees keep their own rows — their folders are
 * real directories the same way, and folder sync treats each checkout on its own.
 */
export const psToWorkspaces = (rows: readonly PsWorktree[], envId: string, platform: string): RelayWorkspace[] => {
  const out: RelayWorkspace[] = []
  for (const row of rows) {
    if (row.workspaceKind !== 'git' || !row.repo || !row.path) continue
    out.push({
      id: `relay:${envId}:${row.worktreeId ?? row.path}`,
      name: row.displayName?.trim() || row.repo,
      branch: row.branch ?? null,
      project: row.repo,
      path: toFsPath(row.path, envId, platform),
      hostId: envId
    })
  }
  return out
}
