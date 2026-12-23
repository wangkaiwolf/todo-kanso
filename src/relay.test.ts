import { assert, test } from 'orca/testing'
import { cliCandidates, psToWorkspaces, relayReal, toFsPath, wslDistro } from './relay'

test('wslDistro reads the distro of a wsl env id and nothing else', () => {
  assert.equal(wslDistro('wsl:ubuntu'), 'ubuntu')
  assert.equal(wslDistro('wsl:'), null)
  assert.equal(wslDistro('runtime:wsl%3Aubuntu'), null)
})

test('toFsPath maps WSL paths to the per-distro UNC share, and only on Windows', () => {
  assert.equal(toFsPath('/home/u/repo', 'wsl:ubuntu', 'win32'), '\\\\wsl.localhost\\ubuntu\\home\\u\\repo')
  assert.equal(toFsPath('/home/u/repo', 'wsl:ubuntu', 'linux'), '/home/u/repo')
  assert.equal(toFsPath('/srv/repo', 'runtime:x', 'win32'), '/srv/repo')
  assert.equal(toFsPath('C:\\repos\\web', 'wsl:ubuntu', 'win32'), 'C:\\repos\\web')
})

test('cliCandidates prefers the CLI bundled with the running app, then PATH folders', () => {
  const win = cliCandidates('win32', 'C:\\Program Files\\orca\\Orca.exe', 'C:\\tools;;relative;C:\\tools;C:\\Program Files\\orca\\resources\\bin')
  assert.equal(win[0], 'C:\\Program Files\\orca\\resources\\bin\\orca.exe')
  // PATH duplicates collapse, relative entries are skipped, and the bundled CLI is not listed twice.
  assert.deepEqual(win.slice(1), ['C:\\tools\\orca.exe'])
  assert.deepEqual(cliCandidates('linux', '/usr/bin/orca', ''), ['/Applications/Orca.app/Contents/Resources/bin/orca', 'orca'])
})

test('relayReal passes through anything not on a WSL share', async () => {
  assert.equal(await relayReal('C:\\repo\\todos'), 'C:\\repo\\todos')
  assert.equal(await relayReal('/home/u/repo/todos'), '/home/u/repo/todos')
})

test('psToWorkspaces keeps git rows that name a repo, display name first', () => {
  const rows = psToWorkspaces(
    [
      { workspaceKind: 'git', repo: 'web', path: '/home/u/web', branch: 'main', worktreeId: 'r1::/home/u/web', displayName: 'Web App' },
      { workspaceKind: 'git', repo: 'api', path: '/home/u/api', worktreeId: 'r2::/home/u/api', displayName: '  ' },
      { workspaceKind: 'folder', repo: 'notes', path: '/home/u/notes' },
      { workspaceKind: 'git', path: '/home/u/nameless' }
    ],
    'wsl:ubuntu',
    'linux'
  )
  assert.deepEqual(
    rows.map((w) => [w.id, w.name, w.project, w.hostId, w.path]),
    [
      ['relay:wsl:ubuntu:r1::/home/u/web', 'Web App', 'web', 'wsl:ubuntu', '/home/u/web'],
      ['relay:wsl:ubuntu:r2::/home/u/api', 'api', 'api', 'wsl:ubuntu', '/home/u/api']
    ]
  )
  assert.equal(rows[0].branch, 'main')
  assert.equal(rows[1].branch, null)
})
