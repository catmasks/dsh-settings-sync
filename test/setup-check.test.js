import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  DEFAULT_WORKSPACE_DIR_NAME,
  defaultWorkspacePath,
  describeMissingSettings,
  missingConnectionSettings,
  resolveDshHome,
} from '../src/host/core/setup-check.js'
import { assertWorkspaceAllowed } from '../src/host/sync/local-state.js'

test('missingConnectionSettings reports nothing when the repository is set', () => {
  assert.deepEqual(missingConnectionSettings({ repo: 'https://gitee.com/o/r.git' }), [])
})

test('missingConnectionSettings names only the repository when it is empty', () => {
  const missing = missingConnectionSettings({ repo: '' })
  assert.deepEqual(missing, ['repo'])
  // The regressions this guards: (1) a user who had entered a repository was told
  // to set both fields; (2) the workspace path was reported as required even
  // though the panel offers a default location.
  const message = describeMissingSettings(missing)
  assert.equal(message, 'missing required setting(s): repo')
  assert.ok(!message.includes('workspacePath'), message)
})

test('missingConnectionSettings treats a cleared or blank repository as missing', () => {
  // A schema field that was cleared arrives as null, and a stray space in the
  // panel produces a whitespace-only string. Both used to slip past a strict
  // `=== ''` check and surface later as INVALID_REPO, which names no field.
  assert.deepEqual(missingConnectionSettings({ repo: null }), ['repo'])
  assert.deepEqual(missingConnectionSettings({ repo: '   ' }), ['repo'])
  assert.deepEqual(missingConnectionSettings({}), ['repo'])
  assert.deepEqual(missingConnectionSettings(undefined), ['repo'])
})

test('describeMissingSettings renders the field list verbatim', () => {
  assert.equal(
    describeMissingSettings(['repo']),
    'missing required setting(s): repo',
  )
})

test('defaultWorkspacePath places the workspace under the home directory', () => {
  assert.equal(
    defaultWorkspacePath('C:\\Users\\IT'),
    join('C:\\Users\\IT', DEFAULT_WORKSPACE_DIR_NAME),
  )
})

test('defaultWorkspacePath keeps the default directory name stable', () => {
  // The panel displays this name, so changing it silently would point existing
  // users at a different workspace.
  assert.equal(DEFAULT_WORKSPACE_DIR_NAME, '.dsh-settings-sync')
})

test('the default workspace is a sibling of DSH_HOME, not inside it', () => {
  // DSH_HOME is a protected root: a default nested under it would be rejected by
  // assertWorkspaceAllowed and sync would fail out of the box with no user fix
  // available. It must stay a sibling directory.
  const home = 'C:\\Users\\IT'
  const dshHome = join(home, '.dsh')
  const workspace = defaultWorkspacePath(home)
  assert.ok(!workspace.startsWith(dshHome + '\\'), workspace)
  assert.equal(assertWorkspaceAllowed(workspace, [dshHome]), workspace)
})

test('resolveDshHome prefers the host-provided DSH_HOME', () => {
  // The host tells us where its data really is. Guessing the location instead is
  // how the skills/MCP layers ended up reading an empty directory and backing up
  // nothing at all.
  assert.equal(
    resolveDshHome({ DSH_HOME: 'D:\\data\\dsh' }, 'C:\\Users\\IT'),
    'D:\\data\\dsh',
  )
})

test('resolveDshHome falls back to ~/.dsh, never to the bare home directory', () => {
  // os.homedir() is C:\Users\IT; DSH keeps everything in C:\Users\IT\.dsh.
  // Using the former made <home>/skills, <home>/.agent-presets and <home>/AGENTS.md
  // point at directories that never exist, so those layers silently collected
  // zero files on every backup — and could therefore never be restored.
  for (const env of [{}, { DSH_HOME: '' }, { DSH_HOME: '   ' }, { DSH_HOME: undefined }]) {
    assert.equal(resolveDshHome(env, 'C:\\Users\\IT'), join('C:\\Users\\IT', '.dsh'))
  }
})
