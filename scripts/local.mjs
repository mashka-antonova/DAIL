// Use a private Python environment. No global installation or PATH changes.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const windows = process.platform === 'win32'
const home = join(process.env.LOCALAPPDATA || join(process.env.HOME, '.local', 'share'), 'DAIL')
const envDir = join(home, 'venv')
const python = join(envDir, windows ? 'Scripts/python.exe' : 'bin/python')
const options = { cwd: root, windowsHide: true, encoding: 'utf8' }
const req = join(root, 'server', 'requirements.txt')
const check = 'import sys; assert (3,12)<=sys.version_info[:2]<=(3,14)'
function run(exe, args) {
  const child = spawnSync(exe, args, { ...options, stdio: 'inherit' })
  if (child.error) console.error(child.error.message)
  if (child.status !== 0) process.exit(child.status ?? 1)
}
function pythonCandidates() {
  const normal = process.env.PATH.split(delimiter)
    .filter((d) => !d.endsWith('Microsoft\\WindowsApps'))
    .map((d) => join(d, windows ? 'python.exe' : 'python3'))
    .filter((p) => existsSync(p))
  const bundled = process.env.PATH.split(delimiter)
    .filter((d) => d.includes('CodexPrimaryRuntime') && d.endsWith('node\\bin'))
    .map((d) => join(d, '..', '..', 'python', 'python.exe'))
  return [process.env.DAIL_PYTHON, ...normal, ...bundled].filter(Boolean)
}
if (spawnSync(python, ['-I', '-B', '-c', check], options).status !== 0) {
  const candidates = pythonCandidates()
  const supported = (p) => spawnSync(p, ['-I', '-B', '-c', check], options).status === 0
  let base = candidates.find(supported)
  if (windows && !base) {
    const found = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime* | Select-Object -First 1).InstallLocation',
      ],
      options,
    )
    if (found.stdout?.trim()) {
      const path = join(found.stdout.trim(), 'dependencies', 'python', 'python.exe')
      if (supported(path)) base = path
    }
  }
  if (!base) throw new Error('Python 3.12-3.14 required. Set DAIL_PYTHON to the path of python.exe.')
  run(base, ['-I', '-B', '-m', 'venv', envDir])
}
const pins = readFileSync(req, 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((line) => line.split('=='))
const verify =
  'import sys,json,importlib.metadata as m; assert all(m.version(k)==v for k,v in json.loads(sys.argv[1]))'
if (spawnSync(python, ['-I', '-B', '-c', verify, JSON.stringify(pins)], options).status !== 0)
  run(python, [
    '-I',
    '-B',
    '-m',
    'pip',
    '--disable-pip-version-check',
    'install',
    '--only-binary=:all:',
    '-r',
    req,
  ])
const task = process.argv[2] || 'start'
const args = ['-E', '-X', 'utf8', '-B', '-m']
if (task === 'test')
  run(python, [...args, 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py', '-v'])
else if (task === 'bench') run(python, [...args, 'tests.bench_csv'])
else if (task === 'quality') run(python, [...args, 'tests.bench_quality'])
else if (task === 'versions') run(python, [...args, 'tests.bench_versions'])
else if (task === 'start') run(python, [...args, 'server', '--open', ...process.argv.slice(3)])
else if (task === 'serve') run(python, [...args, 'server', ...process.argv.slice(3)])
else if (task !== 'setup') throw new Error('Unknown DAIL task')
