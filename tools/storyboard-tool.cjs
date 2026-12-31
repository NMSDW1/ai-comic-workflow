'use strict';
const { appendFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');

const messages = {
  FORBIDDEN_TOOL: '此工具未登记，调用已拒绝。',
  FORBIDDEN_PARAMETER: '只允许提供项目ID，拒绝路径、网址和其他参数。',
  INVALID_INPUT: '请提供一个只含有效项目ID的JSON对象。',
  NOT_FOUND: '未找到已保存的分镜项目。',
  UNAVAILABLE: '本地项目服务暂不可用。',
  INVALID_PROJECT: '项目记录格式有误，无法核对。',
  AUDIT_UNAVAILABLE: '调用记录写入失败，结果未发布。'
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const tools = new Map([
  ['storyboard.summary', project => ({
    projectId: project.id,
    shotCount: project.shots.length,
    totalDuration: project.shots.reduce((sum, shot) => sum + shot.duration, 0)
  })],
  ['storyboard.verify', project => {
    const mismatchedNumbers = project.shots
      .filter(shot => !shot.source.trim() || !project.sourceText.includes(shot.source))
      .map(shot => shot.number);
    return {
      projectId: project.id,
      checkedCount: project.shots.length,
      matchedCount: project.shots.length - mismatchedNumbers.length,
      mismatchedNumbers
    };
  }]
]);

const failure = code => ({ ok: false, error: { code, message: messages[code] } });
const denied = new Set(['FORBIDDEN_TOOL', 'FORBIDDEN_PARAMETER', 'INVALID_INPUT']);

function validProject(project, id) {
  return project?.id === id && typeof project.sourceText === 'string' &&
    Array.isArray(project.shots) && project.shots.length >= 1 && project.shots.length <= 8 &&
    project.shots.every((shot, index) => shot?.number === index + 1 &&
      typeof shot.source === 'string' && Number.isInteger(shot.duration) && shot.duration >= 1 && shot.duration <= 60);
}

async function call(tool, args, audit) {
  const handler = tools.get(tool);
  if (!handler) return failure('FORBIDDEN_TOOL');
  audit.tool = tool;
  if (args.length !== 1) return failure('INVALID_INPUT');
  let input;
  try { input = JSON.parse(args[0]); } catch { return failure('INVALID_INPUT'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return failure('INVALID_INPUT');
  if (Object.keys(input).some(key => key !== 'projectId')) return failure('FORBIDDEN_PARAMETER');
  if (typeof input.projectId !== 'string' || !uuid.test(input.projectId)) return failure('INVALID_INPUT');
  audit.params = { projectId: input.projectId };

  const port = Number(process.env.AIGC_PORT || 8765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return failure('UNAVAILABLE');
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${port}/api/projects/${input.projectId}`, {
      redirect: 'error', signal: AbortSignal.timeout(3000)
    });
  } catch {
    return failure('UNAVAILABLE');
  }
  if (response.status === 404) return failure('NOT_FOUND');
  if (response.status !== 200) return failure('UNAVAILABLE');
  let project;
  try { project = await response.json(); } catch { return failure('INVALID_PROJECT'); }
  if (!validProject(project, input.projectId)) return failure('INVALID_PROJECT');
  return { ok: true, tool, result: handler(project) };
}

async function main() {
  const [tool, ...args] = process.argv.slice(2);
  const audit = { time: new Date().toISOString(), tool: 'unregistered', params: {} };
  let output = await call(tool, args, audit);
  const code = output.ok ? null : output.error.code;
  audit.outcome = output.ok ? 'success' : denied.has(code) ? 'denied' : 'error';
  audit.reason = code;
  try {
    const directory = path.resolve(__dirname, '..', 'logs');
    mkdirSync(directory, { recursive: true });
    appendFileSync(path.join(directory, 'tool-calls.jsonl'), JSON.stringify(audit) + '\n');
  } catch {
    output = failure('AUDIT_UNAVAILABLE');
  }
  console.log(JSON.stringify(output));
  process.exitCode = output.ok ? 0 : 1;
}

main();
