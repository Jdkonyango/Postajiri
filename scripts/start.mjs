import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const php = spawn('php', ['-S', '127.0.0.1:8080', '-t', 'api'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
})
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const vite = spawn(process.execPath, [viteBin, '--host', '127.0.0.1'], {
  cwd: root,
  stdio: 'inherit',
})

const stop = () => {
  php.kill()
  vite.kill()
  process.exit(0)
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
