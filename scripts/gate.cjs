'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const allowed = new Set([
  'server.js', 'web/index.html', 'web/app.js', 'web/style.css', 'tools/storyboard-tool.cjs',
  'tests/api-smoke.cjs', 'tests/tool-contract.cjs', 'tests/smoke.cjs',
  'README.md', 'CONTEXT.md', '使用说明.txt', 'docs/api.md', 'docs/data.md', 'docs/tools.md'
]);
const secret = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\bsk-[\w-]{16,}|(?:api[_-]?key|token|password|secret)["']?\s*[:=]\s*["']?[^\s"',}]{6,}/i;
const imports = /(?:\brequire\s*\(\s*|\bimport\s*(?:\(\s*)?|\bfrom\s*)['"]([^'"]+)['"]/g;

function checkIndex() {
  const changes = git('diff', '--cached', '--no-renames', '--name-only', '--relative', '-z', 'HEAD', '--', '.').split('\0').filter(Boolean);
  for (const name of changes) {
    if (!allowed.has(name)) throw new Error('范围外文件 ' + name);
    if (!git('ls-files', '--stage', '--', name).startsWith('100644 ')) {
      throw new Error('禁止删除或改变文件类型 ' + name);
    }
  }
  const files = new Map();
  for (const name of allowed) {
    const content = git('show', ':./' + name);
    if (secret.test(content)) throw new Error('疑似凭证 ' + name);
    if (/\.(?:js|cjs)$/.test(name)) {
      for (const [, spec] of content.matchAll(imports)) {
        if (!spec.startsWith('node:') && !spec.startsWith('./') && !spec.startsWith('../')) {
          throw new Error('外部依赖 ' + name);
        }
      }
    }
    files.set(name, content);
  }
  git('diff', '--cached', '--check', 'HEAD', '--', '.');
  console.log('PASS 暂存范围、凭证模式、依赖与空白');
  return files;
}

function run(dir, label, ...args) {
  const result = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 60000 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout);
    throw new Error(label + ' 未通过');
  }
  if (args[0] !== '--check') {
    const count = (result.stdout.match(/^PASS /gm) || []).length;
    const minimum = label === '接口冒烟' ? 13 : 10;
    if (count < minimum) throw new Error(label + ' 低于实验5基线 ' + minimum + ' 项');
    console.log('PASS ' + label + ' ' + count + ' 项');
  }
}

function gate() {
  const files = checkIndex();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storyboard-gate-'));
  try {
    for (const [name, content] of files) {
      const target = path.join(dir, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
      if (/\.(?:js|cjs)$/.test(name)) run(dir, name, '--check', name);
    }
    console.log('PASS JavaScript 语法');
    run(dir, '接口冒烟', 'tests/api-smoke.cjs');
    run(dir, '工具契约', 'tests/tool-contract.cjs');
    console.log('PASS 质量门禁');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

try { gate(); }
catch (error) {
  if (error.stdout) console.error(error.stdout);
  console.error('BLOCK ' + error.message);
  process.exitCode = 1;
}
