'use strict';
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const SOURCE_ROOT = path.resolve(__dirname, '..');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-api-check-'));
fs.mkdirSync(path.join(ROOT, 'web'));
for (const file of ['server.js', 'web/index.html', 'web/style.css', 'web/app.js']) fs.copyFileSync(path.join(SOURCE_ROOT, file), path.join(ROOT, file));
const PORT = Number(process.env.AIGC_TEST_PORT || 8878);
const BASE = `http://127.0.0.1:${PORT}`;
const checks = [];
const pass = name => { checks.push(name); console.log('PASS ' + name); };
let child;
(async () => {
  try {
    // Use the executable running this test, never a developer-specific Node.js path.
    child = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', String(PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = ''; child.stderr.on('data', b => { stderr += b; });
    let health;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (child.exitCode !== null) throw new Error('启动失败：' + stderr);
      try { const response = await fetch(BASE + '/api/health'); const current = await response.json(); if (current.pid === child.pid) { health = current; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(health, '服务未就绪'); pass('独立启动');
    assert.equal((await fetch(BASE)).status, 200); pass('网页入口');
    const sourceText = '验证输入。验证原文依据。';
    const draft = { title: '便携包接口验收', sourceText, shots: [{ source: '验证输入。', visual: '人工编辑验收', duration: 8 }, { source: '验证原文依据。', visual: '待人工确认', duration: 6 }] };
    let response = await fetch(BASE + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) });
    assert.equal(response.status, 201); const saved = await response.json(); pass('保存项目');
    assert(fs.existsSync(path.join(ROOT, 'data', 'projects', saved.id + '.json'))); pass('文件落盘');
    const loaded = await (await fetch(BASE + '/api/projects/' + saved.id)).json(); assert.equal(loaded.shots[0].visual, draft.shots[0].visual); pass('加载恢复');
    const list = await (await fetch(BASE + '/api/projects')).json(); assert(list.projects.some(p => p.id === saved.id)); pass('列出保存记录');
    for (const [name, data] of [['空输入', { ...draft, sourceText: ' ' }], ['无效时长', { ...draft, shots: [{ ...draft.shots[0], duration: 0 }] }], ['不存在的依据', { ...draft, shots: [{ ...draft.shots[0], source: '原文没有的内容' }] }]]) {
      response = await fetch(BASE + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); assert.equal(response.status, 400); pass(name + '拒绝保存');
    }
    for (const [name, data, message] of [
      ['空请求对象', null, '请求内容必须为JSON对象。'],
      ['空分镜对象', { ...draft, shots: [null] }, '每条分镜必须为JSON对象。']
    ]) {
      response = await fetch(BASE + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: message });
      pass(name + '返回明确提示');
    }
    for (const [name, shots, message] of [
      ['缺少依据', [{ visual: '岸边', duration: 6 }], '第1镜缺少原文依据 source。'],
      ['空白依据', [{ ...draft.shots[0], source: '  ' }], '第1镜缺少原文依据 source。'],
      ['依据不匹配', [draft.shots[0], { ...draft.shots[1], source: '凭空多了一艘船。' }], '第2镜的依据在原文中找不到。']
    ]) {
      response = await fetch(BASE + '/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, shots })
      });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: message });
      pass(name + '定位到具体镜头');
    }
    assert.deepEqual(fs.readdirSync(path.join(ROOT, 'data', 'projects')), [saved.id + '.json'], '失败请求不得落盘');
    assert.equal((await fetch(BASE + '/api/projects/not-an-id')).status, 404); pass('未找到记录反馈');
    const brokenName = '40400000-0000-4000-8000-000000000000.json';
    const brokenPath = path.join(ROOT, 'data', 'projects', brokenName);
    fs.writeFileSync(brokenPath, '{"title":', { flag: 'wx' });
    const partialResponse = await fetch(BASE + '/api/projects');
    assert.equal(partialResponse.status, 200);
    assert.deepEqual(await partialResponse.json(), { ...list, unreadableCount: 1 });
    assert.equal(fs.readFileSync(brokenPath, 'utf8'), '{"title":');
    const logEntries = fs.readFileSync(path.join(ROOT, 'logs', 'server.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert(logEntries.some(entry => entry.event === 'project_list_skipped_invalid_json' && entry.file === brokenName && entry.errorType === 'SyntaxError'));
    pass('损坏JSON不阻断正常记录，保留源文件并记录错误');
    const invalidSnapshots = [
      { ...saved, shots: null },
      { ...saved, createdAt: 42 },
      { ...saved, shots: [null] },
      null
    ].map((snapshot, i) => {
      const id = '40400000-0000-4000-8000-00000000000' + (i + 1);
      const file = id + '.json';
      const text = JSON.stringify(snapshot && { ...snapshot, id });
      fs.writeFileSync(path.join(ROOT, 'data', 'projects', file), text, { flag: 'wx' });
      return { file, text };
    });
    const mixed = await fetch(BASE + '/api/projects');
    assert.equal(mixed.status, 200, '字段损坏的快照不应阻断历史列表');
    assert.deepEqual(await mixed.json(), { ...list, unreadableCount: 5 });
    pass('一份截断、四份结构异常，列表只返回正常项目并计数');
    const events = fs.readFileSync(path.join(ROOT, 'logs', 'server.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    for (const { file, text } of invalidSnapshots) {
      assert.equal(fs.readFileSync(path.join(ROOT, 'data', 'projects', file), 'utf8'), text);
      assert(events.some(e => e.event === 'project_list_skipped_invalid_shape' && e.file === file));
    }
    assert.deepEqual(await (await fetch(BASE + '/api/projects/' + saved.id)).json(), saved);
    pass('结构异常原件保留并记日志，正常项目仍可完整加载');
    const submit = (route, payload) => fetch(BASE + '/api/' + route, {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)
    });
    for (const [route, payload, note] of [
      ['video/check',{engine:'external'},'未知引擎不得触发模型请求'],
      ['video/start',{text:'转身',duration:2,profile:'draft',seed:2,engine:'fun5'},'5B 姿态控制缺失首帧不得降级'],
      ['video/start',{text:'走动',duration:2,profile:'draft',seed:2,engine:'pose13'},'1.3B 姿态控制缺失首帧拒绝'],
      ['video/start',{text:'转身',duration:2,profile:'draft',seed:2,engine:'remote'},'模型名不接受任意服务'],
      ['art-plan',{sourceText:' ',limit:6},'空小说不调用美术规划'],
      ['art-plan',{sourceText:'文'.repeat(2001),limit:6},'自动制片原文超长拦截'],
      ['video/still',{kind:'portrait',action:true,text:'女孩',seed:2},'角色肖像不得使用全身动作开关'],
      ['video/still',{kind:'workflow',text:'窗外',seed:2},'禁止自定义绘图流程'],
      ['video/still',{kind:'portrait',text:' ',seed:2},'空绘图描述被拒绝'],
      ['video/still',{kind:'frame',text:'窗外',seed:2,reference:'bad'},'错误角色图不提交首帧渲染'],
      ['video/start',{text:'动作',duration:1,profile:'draft',seed:1,stability:'flow'},'连续动作不能缺失首帧'],
      ['video/start',{text:'动作',duration:1,profile:'draft',seed:1,stability:'stride'},'强动作不能缺失首帧'],
      ['video/start',{text:'动作',duration:1,profile:'draft',seed:1,stability:'fake'},'限制采样模式'],
      ['projects',{...draft,shots:[{...draft.shots[0],move:'动'.repeat(161)}]},'拒收过长动作说明'],
      ['video/start',{text:'动作',duration:1,profile:'draft',seed:1,guided:true},'缺图时禁止静默改用文生视频'],
      ['video/start',{text:'动作',duration:1,profile:'draft',seed:1,reference:'bad'},'错误参考图不提交'],
      ['projects',{...draft,shots:[{...draft.shots[0],castId:'ghost'}]},'拒绝不存在的角色绑定'],
      ['projects',{...draft,castRefs:Array(9).fill({})},'限制角色图数量'],
      ['projects',{...draft,shots:[{...draft.shots[0],startFrame:'bad'}]},'首帧只接收内嵌图片'],
      ['video/start',{text:' ',duration:3,profile:'draft',seed:0},'空视频提示词不提交'],
      ['video/start',{text:'镜头',duration:9,profile:'draft',seed:0},'视频时长超界不提交'],
      ['video/start',{text:'镜头',duration:3,profile:'custom',seed:0},'不允许外部工作流'],
      ['video/start',{text:'镜头',duration:3,profile:'draft',seed:-1},'错误种子不提交'],
      ['speech',{text:'   '},'空旁白不启动合成'],
      ['script',{sourceText:'文'.repeat(2001),limit:6},'AI 长输入在调用前拒绝'],
      ['projects',{...draft, shots:[{...draft.shots[0],image:{src:'not-a-jpeg'}}]},'拒收无效画面'],
      ['projects',{...draft,shots:[{...draft.shots[0],motion:'bad'}]},'拒收未登记的动作'],
      ['projects',{...draft,shots:[{...draft.shots[0],clip:{src:'bad',offset:-1}}]},'拒收无效视频或入点'],
      ['projects',{...draft, shots:[{...draft.shots[0],audio:{src:'bad'}}]},'拒收无效录音'],
      ['projects',{...draft, shots:[{...draft.shots[0],narration:'句'.repeat(241)}]},'拒收超长旁白']
    ]) {
      const resp=await submit(route,payload);
      assert.equal(resp.status,400);assert((await resp.json()).error);pass(note);
    }
    const otherOrigin=await fetch(BASE+'/api/projects',{headers:{Origin:'http://127.0.0.1:54321'}});
    assert.equal(otherOrigin.status,403);pass('异源访问拒绝');
    const folder=path.join(ROOT,'data','projects');
    assert.equal(fs.readdirSync(folder).length,6);
    fs.renameSync(path.join(folder,saved.id+'.json'),path.join(ROOT,'held-valid.json'));
    const invalidOnly=await fetch(BASE+'/api/projects');
    assert.equal(invalidOnly.status,200);assert.deepEqual(await invalidOnly.json(),{projects:[],unreadableCount:5});
    assert.equal(fs.readdirSync(folder).length,5);pass('全部损坏时返回空列表和准确计数，保留文件');
    const film=await submit('projects',{...draft,characters:'林禾',scenes:'码头',script:'回家',review:'待确认',confirmed:true,
      model:'本地草稿',shots:[{...draft.shots[0],prompt:'海面',narration:'旁白',motion:'sail',status:'素材齐全',history:['第1镜声音失败']}]});
    assert.equal(film.status,201);
    const record=await film.json();
    assert.equal(record.shots[0].motion,'sail');
    assert.equal(record.version,2);assert.equal(record.confirmed,true);
    assert.equal(record.shots[0].status,'缺画面、缺声音');
    assert.equal(record.shots[0].narration,'旁白');assert.equal(record.shots[0].history.length,1);
    assert.deepEqual(await (await fetch(BASE+'/api/projects/'+record.id)).json(),record);
    pass('脚本、旁白和失败记录可读回，状态按素材重算');
    const src='data:image/jpeg;base64,'+Buffer.concat([Buffer.from([255,216]),Buffer.alloc(48),Buffer.from([255,217])]).toString('base64');
    const ref={id:'role1',name:'林禾',look:'短发',src};
    const bound={...draft,castRefs:[ref],shots:draft.shots.map(s=>({...s,startFrame:src,castId:ref.id}))};
    assert.equal((await submit('projects',{...bound,castRefs:[ref,ref]})).status,400);
    const castResp=await submit('projects',bound);
    assert.equal(castResp.status,201);
    const stored=await castResp.json();
    assert.deepEqual(stored.castRefs,[ref]);assert(stored.shots.every(q=>q.castId===ref.id&&q.startFrame===src));
    assert.deepEqual(await (await fetch(BASE+'/api/projects/'+stored.id)).json(),stored);
    pass('同一角色图跨镜引用、首帧重载及重复编号拦截');
    const recovery=payload=>fetch(BASE+'/api/recovery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const state={stage:'首帧 1 / 2',engine:'fun5',project:{...stored,confirmed:true}};
    assert.equal((await recovery(state)).status,200);
    const brief=await (await fetch(BASE+'/api/recovery')).json();
    assert.equal(brief.stage,state.stage);assert(!('project' in brief));
    assert.equal((await recovery({...state,engine:'unknown'})).status,400);
    assert.equal((await recovery({...state,project:{...stored,sourceText:'原文已经改变'}})).status,400);
    const restored=await (await fetch(BASE+'/api/recovery?full=1')).json();
    assert.equal(restored.engine,'fun5');assert.equal(restored.project.confirmed,false);
    assert.deepEqual(restored.project.shots,stored.shots);
    pass('恢复记录校验后写入，拒绝坏引擎和错误依据，保留上次有效素材并取消确认');
    const gpu=await (await fetch(BASE+'/api/gpu')).json();
    assert(gpu.total===null?gpu.used===null:gpu.used>=0&&gpu.used<=gpu.total);
    pass('显存读数有效或明确不可用');
    // Exercise pure selectors without loading any weights or calling Ollama.
    const helpers=fs.readFileSync(path.join(ROOT,'server.js'),'utf8');
    const {voiceOptions,chooseVoice,actingSubject,selectBeat}=require('node:vm').runInNewContext(
      helpers.slice(helpers.indexOf('function voiceOptions'),helpers.indexOf('async function artPlan'))+
        '\n({voiceOptions,chooseVoice,actingSubject,selectBeat})');
    const fragments=voiceOptions(['就在她准备回家的时候，','因为','风停了。']);
    assert.deepEqual([...fragments],['风停了。']);
    const lines=voiceOptions(['雨下了很久。','就在她准备收起那面已经被淋湿的旗子的时候，远方响起了钟声。','一短两长。']);
    assert.equal(chooseVoice(lines,lines[0],lines[0],true),'远方响起了钟声。一短两长。');
    assert.equal(actingSubject(['小雨','安然'],'安然蹲在河边。','他问小雨。','安然蹲在河边。他问小雨。'),'安然');
    pass('自动旁白排除悬空从句，保留回信节奏，主语优先于被问者');
    const beats=['她擦去窗上的雨水，接过同伴递来的火把。','火光照亮了房间。'];
    assert.equal(selectBeat(beats,beats[1],beats[1],'安然'),'接过同伴递来的火把。');
    const code=['她举起手电，遮住光源又松开。','她想起了旧日的故事。'];
    assert.equal(selectBeat(code,code[1],code[1],'小雨'),code[0]);
    assert.equal(selectBeat(['他准备放下灯，远处灯塔亮了起来。'],'他准备放下灯','远处灯塔亮了起来。',''),'远处灯塔亮了起来。');
    pass('递接优先于背景动作，区分信号、回忆与实际回应');
    const output = path.join(ROOT, 'offline.html');
    const build = (...args) => require('node:child_process').spawnSync(process.execPath,
      [path.join(ROOT,'server.js'),'--standalone',output,...args], {encoding:'utf8'});
    const example = path.join(ROOT,'example.json');
    fs.writeFileSync(example, JSON.stringify({...record,title:'</script><script>bad()</script>'}));
    assert.equal(build(example).status,0);
    const html = fs.readFileSync(output,'utf8');
    assert.equal((html.match(/<script>/g)||[]).length,1);
    assert(!html.includes('src="/app.js"') && !html.includes('href="/style.css"'));
    assert(html.includes('const demoRecord = {'));
    assert.notEqual(build().status,0);
    assert.equal(fs.readFileSync(output,'utf8'), html);
    pass('单文件内嵌资源、转义示例标签并拒绝覆盖');
    const evidence = { time: new Date().toISOString(), node: process.version, version: health.version, checks, passed: checks.length, failed: 0 };
    fs.mkdirSync(path.join(SOURCE_ROOT, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(SOURCE_ROOT, 'logs', '便携包-接口验收.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence, null, 2));
  } finally {
    if (child && child.exitCode === null) { const stopped = once(child, 'exit'); child.kill(); await stopped; }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
