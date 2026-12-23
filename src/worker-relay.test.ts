// When the host API lists no workspaces (a Windows desktop whose projects live on a relayed
// runtime), the folder features fall back to the `orca` CLI's relay view.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { afterEach, assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import * as workerModule from './worker'

const realRun = workerModule.cli.run

let worker: TestWorker | undefined
let dir: string | undefined
afterEach(async () => {
  await worker?.deactivate()
  worker = undefined
  workerModule.cli.run = realRun
  workerModule.resetRelayCache()
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = undefined
})

test('an empty host listing falls back to the CLI relay view for repos and connect', async () => {
  dir = await mkdtemp(`${tmpdir()}/kanso-relay-`)
  const repo = `${dir}/web`
  await mkdir(`${repo}/todos`, { recursive: true })
  await writeFile(`${repo}/todos/WEB-1.md`, '---\nref: WEB-1\ntitle: Ship it\nstatus: ready\n---\n\nBody.\n')
  workerModule.resetRelayCache()
  workerModule.cli.run = async (args) => {
    if (args[0] === 'environment') return { environments: [{ id: 'wsl:ubuntu' }] }
    if (args[0] === 'worktree' && args[1] === 'ps') {
      return { worktrees: [{ workspaceKind: 'git', repo: 'web', path: repo, branch: 'main', worktreeId: `p1::${repo}`, displayName: 'web' }] }
    }
    return null
  }
  worker = await mountWorker(workerModule, { host: mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false } } }) })
  const list = (await worker.request('workspaces.list', {})) as { workspaces: { project: string | null }[] }
  assert.deepEqual(list.workspaces.map((w) => w.project), ['web'])
  await worker.request('projects.add', { name: 'Web' })
  const connected = (await worker.request('projects.connect', { name: 'Web', folder: 'todos' })) as {
    project: { repo: string | null; folder: string | null }
  }
  assert.equal(connected.project.repo, 'web')
  assert.equal(connected.project.folder, 'todos')
})

test('a host listing with workspaces never asks the CLI', async () => {
  const calls: (readonly string[])[] = []
  workerModule.cli.run = async (args) => {
    calls.push(args)
    return null
  }
  worker = await mountWorker(workerModule, {
    host: mockHost({
      results: {
        'workspace.list': {
          workspaces: [{ id: 'w0', kind: 'worktree', name: 'main', project: 'web', projectId: 'p0', path: '/w/web', branch: 'main', hostId: 'local' }],
          truncated: false
        }
      }
    })
  })
  await worker.request('workspaces.list', {})
  assert.deepEqual(calls, [])
})
