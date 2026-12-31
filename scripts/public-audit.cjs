'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const allow = new Set([
  '.gitattributes', '.gitignore', '.githooks/pre-commit', 'AGENTS.md', 'CONTEXT.md', 'README.md',
  'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/INITIAL_REVIEW.md',
  '.github/CODEOWNERS', '.github/PULL_REQUEST_TEMPLATE.md', '.github/workflows/review.yml',
  'docs/api.md', 'docs/data.md', 'docs/tools.md', 'scripts/gate.cjs', 'scripts/public-audit.cjs',
  'server.js', 'web/app.js', 'web/index.html', 'web/style.css', 'tools/storyboard-tool.cjs',
  'tests/api-smoke.cjs', 'tests/report03-api.cjs', 'tests/smoke.cjs', 'tests/tool-contract.cjs',
  '使用说明.txt', '启动.cmd', '启动.ps1', '停止.cmd', '停止.ps1'
]);
const secret = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/i;
const timestamp = /^## \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \+08:00(?:\s|$)/m;
const code = /^(?:server\.js|web\/|tools\/|tests\/|scripts\/|\.github\/workflows\/|\.githooks\/)/;
function audit() {
  const files = git('ls-files', '-z').split('\0').filter(Boolean);
  for (const file of files) {
    if (!allow.has(file)) throw new Error('Unreviewed public path: ' + file);
    const entry = git('ls-files', '--stage', '--', file);
    if (!/^100(?:644|755) /.test(entry)) throw new Error('Non-regular file: ' + file);
    const content = git('show', ':' + file);
    // This script contains its own pattern definitions; the expression itself is not a credential.
    if (file !== 'scripts/public-audit.cjs' && secret.test(content)) throw new Error('Potential credential in: ' + file);
    if (Buffer.byteLength(content) > 1024 * 1024) throw new Error('Oversize source file: ' + file);
    if (content.includes('\u0000')) throw new Error('Binary file: ' + file);
  }
  if (!timestamp.test(git('show', ':CHANGELOG.md'))) throw new Error('Missing timestamped changelog');
  const base = process.env.REVIEW_BASE_SHA || '';
  if (base && !/^0{40}$/.test(base)) {
    if (!/^[a-f0-9]{40}$/i.test(base)) throw new Error('Invalid review base');
    const changed = git('diff', '--name-only', '-z', base, 'HEAD').split('\0').filter(Boolean);
    git('diff', '--check', base, 'HEAD');
    if (changed.some(file => code.test(file))) {
      const delta = git('diff', '--unified=0', base, 'HEAD', '--', 'CHANGELOG.md');
      if (!/^\+## \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \+08:00(?:\s|$)/m.test(delta)) {
        throw new Error('Code update requires a new Beijing-time CHANGELOG heading');
      }
    }
  }
  console.log('PASS public source boundary, credential patterns and update timestamps (' + files.length + ' files)');
}
try { audit(); } catch(error) { console.error('BLOCK ' + error.message); process.exitCode = 1; }
