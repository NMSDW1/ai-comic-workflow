'use strict';
// Black-box checks derived from docs/tools.md. The HTTP fixture supplies saved projects.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const projectId = '10000000-0000-4000-8000-000000000001';
const failureId = '10000000-0000-4000-8000-000000000002';
const invalidId = '10000000-0000-4000-8000-000000000003';
const endpoint = '/api/projects/';
const requests = [];
const project = {
  id: projectId,
  sourceText: '船靠岸。灯亮了。',
  shots: [
    { number: 1, source: '船靠岸。', duration: 8 },
    { number: 2, source: '原文以外。', duration: 6 }
  ]
};
const fixture = http.createServer((req, res) => {
  requests.push([req.method, req.url]);
  const id = req.url.slice(endpoint.length);
  const status = id === failureId ? 503 : [projectId, invalidId].includes(id) ? 200 : 404;
  const body = id === projectId ? project : {};
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
});

async function main() {
  const tempParent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tempParent, 'storyboard-contract-'));
  const cli = path.join(root, 'tools', 'storyboard-tool.cjs');
  try {
    fs.mkdirSync(path.dirname(cli));
    fs.copyFileSync(path.resolve(__dirname, '../tools/storyboard-tool.cjs'), cli);
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');

    async function invoke(tool, input) {
      const child = spawn(process.execPath, [cli, tool, JSON.stringify(input)], {
        cwd: root,
        env: { ...process.env, AIGC_PORT: String(fixture.address().port) },
        windowsHide: true
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', part => { stdout += part; });
      child.stderr.setEncoding('utf8').on('data', part => { stderr += part; });
      const [exitCode] = await once(child, 'close');
      assert.equal(stderr, '');
      return { exitCode, output: JSON.parse(stdout) };
    }

    const summary = await invoke('storyboard.summary', { projectId });
    assert.equal(summary.exitCode, 0);
    assert.deepEqual(Object.keys(summary.output.result).sort(), ['projectId', 'shotCount', 'totalDuration'], 'summary 必须返回 projectId、shotCount、totalDuration');
    assert.deepEqual(summary.output, {
      ok: true, tool: 'storyboard.summary', result: { projectId, shotCount: 2, totalDuration: 14 }
    });
    console.log('PASS summary 字段、类型、镜头数与时长');

    const verify = await invoke('storyboard.verify', { projectId });
    assert.deepEqual(verify, {
      exitCode: 0,
      output: { ok: true, tool: 'storyboard.verify', result: { projectId, checkedCount: 2, matchedCount: 1, mismatchedNumbers: [2] } }
    });
    assert.deepEqual(requests, [['GET', endpoint + projectId], ['GET', endpoint + projectId]]);
    console.log('PASS verify 依据计数、镜头编号及只读固定路由');

    const failures = [
      ['file.read', { path: '.env' }, 'FORBIDDEN_TOOL', '此工具未登记，调用已拒绝。'],
      ['storyboard.summary', { path: '.env' }, 'FORBIDDEN_PARAMETER', '只允许提供项目ID，拒绝路径、网址和其他参数。'],
      ['storyboard.summary', { projectId: 1 }, 'INVALID_INPUT', '请提供一个只含有效项目ID的JSON对象。'],
      ['storyboard.summary', { projectId: '10000000-0000-4000-8000-000000000099' }, 'NOT_FOUND', '未找到已保存的分镜项目。'],
      ['storyboard.summary', { projectId: failureId }, 'UNAVAILABLE', '本地项目服务暂不可用。'],
      ['storyboard.summary', { projectId: invalidId }, 'INVALID_PROJECT', '项目记录格式有误，无法核对。']
    ];
    for (const [tool, input, code, message] of failures) {
      const callsBefore = requests.length;
      assert.deepEqual(await invoke(tool, input), { exitCode: 1, output: { ok: false, error: { code, message } } });
      if (!input.projectId || typeof input.projectId !== 'string') assert.equal(requests.length, callsBefore, '越权请求不得调用项目接口');
      console.log(`PASS 失败类型 ${code}`);
    }

    const auditPath = path.join(root, 'logs', 'tool-calls.jsonl');
    const auditText = fs.readFileSync(auditPath, 'utf8');
    assert(!auditText.includes('.env') && !auditText.includes(project.sourceText));
    const audit = auditText.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(audit.length, 8);
    assert(audit.every(entry => new Date(entry.time).toISOString() === entry.time));
    assert.deepEqual(audit.map(({ tool, params, outcome, reason }) => ({ tool, params, outcome, reason })), [
      { tool: 'storyboard.summary', params: { projectId }, outcome: 'success', reason: null },
      { tool: 'storyboard.verify', params: { projectId }, outcome: 'success', reason: null },
      ...failures.map(([tool, input, reason], i) => ({
        tool: i === 0 ? 'unregistered' : tool, params: i < 3 ? {} : { projectId: input.projectId },
        outcome: i < 3 ? 'denied' : 'error', reason
      }))
    ]);
    console.log('PASS 调用记录完整，未留越权参数原值');

    fs.unlinkSync(auditPath);
    fs.rmdirSync(path.dirname(auditPath));
    fs.writeFileSync(path.dirname(auditPath), '阻挡测试日志目录');
    assert.deepEqual(await invoke('storyboard.summary', { projectId }), {
      exitCode: 1, output: { ok: false, error: { code: 'AUDIT_UNAVAILABLE', message: '调用记录写入失败，结果未发布。' } }
    });
    console.log('PASS 失败类型 AUDIT_UNAVAILABLE');
  } finally {
    if (fixture.listening) fixture.close();
    const resolved = fs.realpathSync(root);
    if (path.dirname(resolved) === tempParent && path.basename(resolved).startsWith('storyboard-contract-')) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
