import { execFileSync } from 'node:child_process'

export function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

export function initGitRepo(root) {
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Superteam Test'])
  git(root, ['config', 'user.email', 'superteam-test@example.com'])
  git(root, ['commit', '--allow-empty', '-q', '-m', 'base'])
}
