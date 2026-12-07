import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const easCli = path.join(projectDirectory, 'node_modules', 'eas-cli', 'bin', 'run')
const profile = process.argv[2] ?? 'preview'
if (!['development', 'preview', 'production'].includes(profile)) {
  console.error(`Unsupported Android build profile: ${profile}`)
  process.exit(1)
}

const result = spawnSync(process.execPath, [easCli, 'build', '--platform', 'android', '--profile', profile], {
  cwd: projectDirectory,
  env: { ...process.env, EAS_NO_VCS: '1', EAS_PROJECT_ROOT: projectDirectory },
  stdio: 'inherit',
})

if (result.error) {
  console.error(result.error)
  process.exit(1)
}

process.exit(result.status ?? 1)
