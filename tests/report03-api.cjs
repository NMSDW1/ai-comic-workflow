'use strict';
// Run against an explicitly supplied isolated app directory, never the user's data.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const [stage, rootArg, evidenceArg, base = 'http://127.0.0.1:8893'] = process.argv.slice(2);
const root = path.resolve(rootArg);
const evidence = path.resolve(evidenceArg);
const sha = data => createHash('sha256').update(data).digest('hex');
async function call(route, data) {
  const response = await fetch(base + route, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return { status: response.status, body: await response.json() };
}
(async () => {
  fs.mkdirSync(evidence, { recursive: true });
  const health = await call('/api/health');
  assert.equal(health.body.version, '0.1.1');
  if (stage === 'before') {
    const request = { title: '接口实测', sourceText: '演示者打开工作台。', shots: [{ source: '演示者打开工作台。', visual: '浏览器显示离线工作台。', duration: 8 }] };
    fs.writeFileSync(path.join(evidence, 'request-success.json'), JSON.stringify(request, null, 2));
    const success = await call('/api/projects', request);
    assert.equal(success.status, 201);
    const file = path.join(root, 'data', 'projects', success.body.id + '.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), success.body);
    const fileHash = sha(fs.readFileSync(file));
    const filesBefore = fs.readdirSync(path.dirname(file));
    const failures = [];
    for (const [name, data, message] of [
      ['duration=0', { ...request, shots: [{ ...request.shots[0], duration: 0 }] }, '镜头时长须为1—60之间的整数。'],
      ['missing-title', { sourceText: request.sourceText, shots: request.shots }, '请输入不超过80字的项目名称。'],
      ['source-not-in-input', { ...request, shots: [{ ...request.shots[0], source: '不在输入中的句子。' }] }, '分镜依据必须来自输入原文。']
    ]) {
      fs.writeFileSync(path.join(evidence, 'request-' + name.replace('=', '-') + '.json'), JSON.stringify(data, null, 2));
      const result = await call('/api/projects', data);
      assert.equal(result.status, 400); assert.equal(result.body.error, message);
      failures.push({ name, ...result });
    }
    assert.deepEqual(fs.readdirSync(path.dirname(file)), filesBefore);
    const missing = await call('/api/projects/00000000-0000-4000-8000-000000000000');
    assert.equal(missing.status, 404);
    const output = { time: new Date().toISOString(), node: process.version, health, request, success, failures, missing, rejectedWritesCreatedFiles: false, fileHash };
    fs.writeFileSync(path.join(evidence, 'api-before-restart.json'), JSON.stringify(output, null, 2));
    console.log(JSON.stringify(output, null, 2));
  } else if (stage === 'after') {
    const before = JSON.parse(fs.readFileSync(path.join(evidence, 'api-before-restart.json'), 'utf8'));
    assert.notEqual(health.body.pid, before.health.body.pid);
    const loaded = await call('/api/projects/' + before.success.body.id);
    assert.equal(loaded.status, 200); assert.deepEqual(loaded.body, before.success.body);
    const fileHash = sha(fs.readFileSync(path.join(root, 'data', 'projects', loaded.body.id + '.json')));
    assert.equal(fileHash, before.fileHash);
    const output = { time: new Date().toISOString(), pidBefore: before.health.body.pid, pidAfter: health.body.pid, loaded, fileHash, sameFields: true, sameFileHash: true };
    fs.writeFileSync(path.join(evidence, 'api-after-restart.json'), JSON.stringify(output, null, 2));
    console.log(JSON.stringify(output, null, 2));
  } else throw new Error('stage must be before or after');
})().catch(error => { console.error(error); process.exitCode = 1; });
