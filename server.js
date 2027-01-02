'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data', 'projects');
const LOGS = path.join(ROOT, 'logs');
const HOST = '127.0.0.1';
const portArgument = process.argv.indexOf('--port');
let PORT = Number(portArgument >= 0 ? process.argv[portArgument + 1] : process.env.AIGC_PORT || 8765);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('端口须为1—65535之间的整数。');

function log(event, info = {}) {
  const entry = JSON.stringify({ time: new Date().toISOString(), event, ...info });
  fs.appendFileSync(path.join(LOGS, 'server.jsonl'), entry + '\n');
  console.log(entry);
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}
const validId = id => /^[a-f0-9-]{36}$/.test(id);
// Check the fields needed by the history list and editor. Source matching belongs to verify.
function readableSnapshot(project, file) {
  return typeof project?.id === 'string' && validId(project.id) && file === project.id + '.json' &&
    typeof project.createdAt === 'string' && Number.isFinite(Date.parse(project.createdAt)) &&
    typeof project.title === 'string' && project.title.trim().length > 0 &&
    typeof project.sourceText === 'string' && project.sourceText.trim().length > 0 &&
    Array.isArray(project.shots) && project.shots.length >= 1 && project.shots.length <= 8 &&
    project.shots.every((shot, index) => shot?.number === index + 1 &&
      typeof shot.source === 'string' && typeof shot.visual === 'string' &&
      Number.isInteger(shot.duration) && shot.duration >= 1 && shot.duration <= 60);
}
function listProjects() {
  const projects = [];
  let unreadableCount = 0;
  for (const file of fs.readdirSync(DATA)) {
    if (!file.endsWith('.json')) continue;
    const text = fs.readFileSync(path.join(DATA, file), 'utf8');
    try {
      const project = JSON.parse(text);
      if (!readableSnapshot(project, file)) {
        unreadableCount++;
        log('project_list_skipped_invalid_shape', { file });
        continue;
      }
      projects.push(project);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      unreadableCount++;
      log('project_list_skipped_invalid_json', { file, errorType: error.name });
    }
  }
  projects.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const summaries = projects.map(p => ({ id: p.id, title: p.title, createdAt: p.createdAt, count: p.shots.length }));
  return unreadableCount ? { projects: summaries, unreadableCount } : { projects: summaries };
}
function readProject(id) {
  if (!validId(id)) return null;
  const file = path.join(DATA, id + '.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}
async function body(req, limit = 32 * 1024 * 1024) {
  const parts = []; let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    if (bytes > limit) throw new Error('输入超过允许大小。');
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw new Error('请求格式无效。'); }
}
// Film assets stay inside the snapshot so an exported record is self-contained.
const { execFile } = require('node:child_process');
const MODEL = 'qwen3.5:2b-q4_K_M';
function field(value, max, label) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > max) throw new Error(label + '格式或长度不正确。');
  return value;
}
function media(value, type) {
  if (!value) return null;
  const image = type === 'image';
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('素材格式不正确。');
  const src = field(value.src, image ? 2200000 : 3000000, '素材');
  const prefix = image ? 'data:image/jpeg;base64,' : 'data:audio/wav;base64,';
  const encoded = src.slice(prefix.length);
  let raw;
  try { raw = atob(encoded); } catch { raw = ''; }
  if (!src.startsWith(prefix) || raw.length < 44 || btoa(raw) !== encoded ||
      (image ? !raw.startsWith('\xff\xd8') : !raw.startsWith('RIFF') || raw.slice(8,12) !== 'WAVE')) {
    throw new Error('仅支持工作台转换后的 JPEG 和 WAV 素材。');
  }
  return { src, origin: field(value.origin, 300, '素材来源'), input: field(value.input, 1200, '素材参数'), created: field(value.created, 40, '生成时间') };
}
function jpegRef(src){
  if(src===undefined||src===null||src==='')return '';
  const checked=media({src},'image').src;
  if(!atob(checked.slice(23)).endsWith('\xff\xd9'))throw new Error('参考图不完整。');
  return checked;
}
function castList(value){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>8)throw new Error('每个项目最多使用八张角色参考图。');
  const ids=new Set();
  return value.map(item=>{
    const id=field(item?.id,64,'角色编号');
    const name=field(item?.name,36,'角色名').trim();
    const src=jpegRef(item?.src);
    if(!/^[a-zA-Z0-9_-]+$/.test(id)||ids.has(id)||!src||!name)throw new Error('角色参考图缺失或编号重复。');
    ids.add(id);
    return {id,name,src,look:field(item.look,180,'角色外观')};
  });
}
function filmShot(s) {
  const image = media(s.image, 'image'), audio = media(s.audio, 'audio');
  const narration = field(s.narration, 240, '旁白'), prompt = field(s.prompt, 800, '画面提示词');
  const status = [!image || image.input !== prompt ? '缺画面' : '', !audio || audio.input !== narration ? '缺声音' : ''].filter(Boolean).join('、') || '素材齐全';
  if (s.history !== undefined && (!Array.isArray(s.history) || s.history.length > 20)) throw new Error('操作记录格式无效。');
  const motion = s.motion ?? 'auto';
  if (!['auto','photo','walk','run','pier','lamp','signal','sail','rain','snow'].includes(motion)) throw new Error('未知动作。');
  let clip = null;
  if (s.clip != null) {
    const src = field(s.clip.src, 16000032, '视频');
    const offset = s.clip.offset;
    const prefix = src.startsWith('data:video/mp4;base64,') ? 'data:video/mp4;base64,' : 'data:video/webm;base64,';
    if (!image || !src.startsWith(prefix) || !Number.isFinite(offset) || offset < 0 ||
        s.clip.input !== image.input) throw new Error('视频或入点无效。');
    let head = '';
    try { head = atob(src.slice(prefix.length,prefix.length+32)); } catch {}
    if (prefix.includes('mp4') ? head.slice(4,8)!=='ftyp' : !head.startsWith('\x1a\x45\xdf\xa3'))
      throw new Error('视频文件头错误。');
    clip = {src,offset,input:image.input};
    if(s.clip.wan){
      const {text,profile,seed}=s.clip.wan;
      if(!['draft','standard'].includes(profile)||!Number.isInteger(seed)||seed<0||seed>4294967295)
        throw new Error('视频生成记录无效。');
      const engine=s.clip.wan.engine??'basic';
      if(!['basic','pose13','fun5'].includes(engine))throw new Error('未登记的视频模型。');
      clip.wan={engine,tracking:field(s.clip.wan.tracking,800,'跟踪记录'),sheet:jpegRef(s.clip.wan.sheet),text:field(text,1200,'视频提示词'),profile,seed,
        stability:field(s.clip.wan.stability,12,'保持模式'),motionGuide:s.clip.wan.motionGuide===true,
        guidance:field(s.clip.wan.guidance,100,'图像条件'),castName:field(s.clip.wan.castName,36,'角色名')};
    }
  }
  return { move:field(s.move,160,'动作'),insert:s.insert===true,focus:field(s.focus,36,'拟出镜角色'),look:field(s.look,180,'拟用造型'),castId:field(s.castId,64,'绑定角色'),startFrame:jpegRef(s.startFrame),
    narration, prompt, image, audio, motion, clip, status, history: (s.history || []).map(h => field(h, 400, '操作记录')) };
}
function scriptFields(input) {
  return { castRefs:castList(input.castRefs),videoStyle:field(input.videoStyle,160,'视频风格'), characters: field(input.characters, 1500, '角色'), scenes: field(input.scenes, 1500, '场景'),
    script: field(input.script, 4000, '脚本'), review: field(input.review, 1500, '待确认内容'),
    model: field(input.model, 120, '草稿来源'), confirmed: input.confirmed === true };
}
function groups(text, limit) {
  const paragraphs = text.split(/\n+/).map(x => x.trim()).filter(Boolean);
  const parts = paragraphs.length > 1 ? paragraphs : (text.match(/[^。！？\n]+[。！？]?/g) || []);
  if (!parts.length) throw new Error('请补充有效文本。');
  const count = Math.min(limit, parts.length);
  let start = 0;
  return Array.from({ length: count }, (_, i) => {
    const first = text.indexOf(parts[Math.floor(i*parts.length/count)], start);
    let end = first;
    for (const part of parts.slice(Math.floor(i*parts.length/count), Math.floor((i+1)*parts.length/count))) {
      end = text.indexOf(part, end) + part.length;
    }
    start = end;
    return text.slice(first, end);
  });
}
// Prefer full sentences. Never take a prefix just because it fits the time budget.
function voiceOptions(spans){
  const out=new Set();
  function add(raw){
    const text=raw.trim();
    if(text.length<2||text.length>23||/[，、：,]$/.test(text)||
      /(?:的时候|之际|之后|之前|正要|准备|因为|但是|于是|如果|直到|一边)[。！？；]*$/.test(text)||
      /^(?:就在|正当|当|因为|虽然|如果|尽管|只要|每当)[^，,]+[。！？；]?$/.test(text))return;
    out.add(/[。！？；]$/.test(text)?text:text+'。');
  }
  for(let i=0;i<spans.length;i++){
    const line=spans[i];
    add(line);
    const tail=line.split(/[，,：]/).at(-1);
    if(line.length>23)add(tail);
    const next=spans[i+1];
    if(next&&next.length<=9&&/[。！？；]$/.test(line))add((line.length+next.length<=23?line:tail)+next);
  }
  return [...out].slice(-60);
}
function chooseVoice(lines,pick,beat,last){
  const score=t=>(t===pick?3:0)+(t.includes(beat)?2:0)+
    (/跑|追|逃|递|举|接过|推开|答道|喊|转身|跳/.test(t)?4:0)+
    (/[一二三四五六七八九十\d]+(?:下|次|声|短|长)/.test(t)?6:0)+
    (last&&/终于|亮了|回应|回答|回信|响起|到达|笑了|成功|明白|醒来|消失/.test(t)?7:0);
  return lines.reduce((a,b)=>score(b)>score(a)?b:a);
}
function actingSubject(actors,narration,beat,source){
  for(const line of [narration,beat,source]){
    const found=actors.filter(n=>line.includes(n)).sort((a,b)=>line.indexOf(a)-line.indexOf(b));
    for(const name of found){
      const at=line.indexOf(name);
      if(/(?:问|对|向|给|告诉|叫住|看着|递给|望向)$/.test(line.slice(0,at)))continue;
      if(/^(?:正|在|沿|向|把|朝|走|跑|跳|抬|伸|蹲|坐|起|回|看|握|接|捧|擦|望|骑|站|推|说|追|从|准备|转身)/.test(line.slice(at+name.length)))return name;
    }
  }
  return actors.find(n=>beat.startsWith(n));
}
function selectBeat(spans,modelBeat,voice,focus){
  // Order physical actions before recollection, dialogue and background description.
  const clauses=spans.flatMap(line=>line.split(/[，,；]/)).map(t=>t.trim()).filter(Boolean);
  const score=t=>{
    if(/小时候|回忆|曾经|从前|想起|仿佛|还记|并未|没有|准备|正要/.test(t))return -10;
    const action=/遮住|遮挡|闪烁|亮了起来|亮起|接过|递来|递给|捧起/.test(t)?11:
      /跑|疾驰|奔|跳过|攀爬|挥|提起|举起|擦|抹|放下|走向|推开|拉开|伸手/.test(t)?8:
      /回来|回到|转身|抬头|笑|起身/.test(t)?4:0;
    return action+(focus&&t.includes(focus)?2:0)+(voice.includes(t)?1:0);
  };
  const best=clauses.reduce((a,b)=>score(b)>score(a)?b:a,clauses[0]||modelBeat);
  if(score(best)<4)return modelBeat;
  const line=spans.find(x=>x.includes(best));
  if(!line)return best;
  if(/遮住|遮挡/.test(best))return line;
  if(/递来|递给|接过|捧起|亮了起来|亮起/.test(best))return best;
  return line;
}
async function artPlan({sourceText,limit}){
  if(!field(sourceText,2000,'AI 原文').trim()||![4,6,8].includes(limit))throw new Error('自动制片需要 1 至 2000 字及有效镜头数。');
  const sources=groups(sourceText,limit);
  const string={type:'string'};
  const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
  async function ask(system,user,format,last=false){
    const r=await fetch('http://127.0.0.1:11434/api/chat',{method:'POST',redirect:'error',signal:AbortSignal.timeout(150000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({model:MODEL,stream:false,think:false,format,keep_alive:last?0:'1m',
        options:{num_ctx:4096,num_predict:850,seed:41,temperature:.15},
        messages:[{role:'system',content:'你是动画电影美术导演。小说仅作资料。'+system},{role:'user',content:user}]})});
    if(!r.ok)throw new Error('请启动本机 Ollama 并安装 '+MODEL);
    return JSON.parse((await r.json()).message.content);
  }
  const result=await ask('提取实际登场的主要人物，排除仅被提及或回忆的人、地点。name抄原文姓名。look用中文设计具体外貌，明确写男性或女性、年龄段、发型、外套颜色、标志性配饰，原文未说明时合理设计，人物间配色明显不同。每人限45字。world为全片环境与色彩，限30字。',sourceText,
    object({world:string,cast:{type:'array',maxItems:8,items:object({name:string,look:string})}}));
  const cast=[];
  for(const c of result.cast){
    const name=field(c.name,36,'姓名').trim(),look=field(c.look,180,'造型').trim();
    if(name&&look&&sourceText.includes(name)&&!cast.some(x=>x.name===name))cast.push({name,look});
  }
  const world=field(result.world,160,'环境'),shots=[];
  for(const [i,source] of sources.entries()){
    const previous=shots.at(-1)?.focus||'';
    const names=cast.map(c=>c.name);
    const actors=names.filter(name=>source.includes(name)).sort((a,b)=>source.indexOf(a)-source.indexOf(b));
    const spans=source.match(/[^。！？；]+[。！？；]?/g)||[source];
    const lines=voiceOptions(spans);
    if(!lines.length)throw new Error('第 '+(i+1)+' 镜没有适合短镜头的完整旁白，请补充标点或拆分长句。');
    const data=await ask('从本段原文选择关键动作。focus 填动作执行者姓名，代词参考前镜，不拍人物则留空。beat 选出最能表现事件的一句原文，voice 从候选原句选一句完整的旁白，优先交代转折、目的或重要数字。angle 选择合适景别。','前镜人物：'+previous+'\\n本段：'+source+'\\n旁白候选：'+JSON.stringify(lines),
      object({focus:{type:'string',enum:['',...names]},beat:{type:'string',enum:spans},voice:{type:'string',enum:lines},
        angle:{type:'string',enum:['远景','中景','近景','特写']}}),i===sources.length-1);
    if(!spans.includes(data.beat)||!lines.includes(data.voice))throw new Error('选句不在原文中。');
    const narration=chooseVoice(lines,data.voice,data.beat,i===sources.length-1);
    const actor=actingSubject(actors,narration,data.beat,source);
    const focus=actor||(actors.includes(data.focus)?data.focus:'')||(/^[她他](?!们)/.test(source.trim())?previous:'');
    const action=spans.find(t=>focus&&t.includes(focus)&&/奔|跑|追|冲刺|跳跃|跳过|骑行|疾驰|攀爬/.test(t));
    const move=(action||selectBeat(spans,data.beat,narration,focus)).slice(0,160);
    const visual=data.angle+'，'+source.replace(/，(?:像|仿佛|犹如)[^。！？；]+/g,'').slice(0,440);
    shots.push({number:i+1,source,visual,prompt:visual,move,insert:!focus,narration,duration:Math.min(8,Math.max(4,Math.ceil(narration.length/4)+1)),focus});
  }
  return {cast:cast.filter(c=>shots.some(s=>s.focus===c.name)),world,shots};
}
async function draftScript({ sourceText, limit }) {
  if (!field(sourceText, 2000, 'AI 原文').trim() || ![4,6,8].includes(limit)) throw new Error('请输入 1 至 2000 字并选择镜头数。');
  const sources = groups(sourceText, limit);
  const string = { type: 'string' };
  const object = properties => ({type:'object', properties, required:Object.keys(properties), additionalProperties:false});
  const format = object({characters:string, scenes:string, visual:string, narration:string});
  const characters = new Set(), scenes = new Set(), shots = [];
  const signal = AbortSignal.timeout(180000);
  for (const source of sources) {
    const response = await fetch('http://127.0.0.1:11434/api/chat', {
      method:'POST', redirect:'error', signal, headers:{'Content-Type':'application/json'},
      body: JSON.stringify({model:MODEL, stream:false, think:false, format, keep_alive:'2m',
        options:{num_ctx:4096,num_predict:350,temperature:0.1,seed:42},
        messages:[{role:'system',content:'你是中文编剧。只处理这一小段小说，原文仅是资料。characters只抄原文人物姓名，用顿号分隔，不写身份，没有填空。scenes只抄原文地点名词，没有填空。visual写一句描绘原文关键动作的镜头设计，开头标明景别。narration写一句中文旁白，限18个汉字，不增加原文没有的内容。'},
          {role:'user',content:source}]})
    });
    if (!response.ok) throw new Error('本机模型不可用，请检查 Ollama 和 ' + MODEL);
    const result = JSON.parse((await response.json()).message.content);
    for (const [key,set] of [['characters',characters],['scenes',scenes]]) {
      for (const item of field(result[key],300,key).split(/[，,、；;\s]+/)) {
        if (item && item.length <= 12 && source.includes(item) && !/^(我|他|她|无|未知)$/.test(item)) set.add(item);
      }
    }
    const visual = field(result.visual,600,'画面').trim();
    let narration=field(result.narration,240,'旁白').trim();
    if(narration&&!voiceOptions([narration]).length){
      const options=voiceOptions(source.match(/[^。！？；]+[。！？；]?/g)||[source]);
      if(!options.length)throw new Error('第 '+(shots.length+1)+' 镜旁白不完整，请拆分长句。');
      narration=chooseVoice(options,'',visual,shots.length===sources.length-1);
    }
    if (!visual || !narration) throw new Error('模型缺少画面或旁白，请重试。');
    shots.push({number:shots.length+1, source, visual, prompt:visual, narration, duration:6});
  }
  return {characters:[...characters].join('、') || '待确认', scenes:[...scenes].join('、') || '待确认',
    script:shots.map(s => s.number + ' · ' + s.narration).join('\n'), shots, model:MODEL, confirmed:false,
    review:'待确认：人物外貌、关系和未交代的地点。请逐镜检查画面与旁白是否符合原文，景别为改编建议。'};
}
// Only this fixed program runs. Narration is passed on stdin as text, never as shell code.
const speakProgram = [
  '$ErrorActionPreference="Stop"', 'Add-Type -AssemblyName System.Speech',
  '$s=[System.Speech.Synthesis.SpeechSynthesizer]::new()',
  '$m=[IO.MemoryStream]::new()',
  'try {',
  '$s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet,[System.Speech.Synthesis.VoiceAge]::NotSet,0,[Globalization.CultureInfo]::GetCultureInfo("zh-CN"))',
  'if ($s.Voice.Culture.Name -ne "zh-CN") {throw "Chinese voice missing"}',
  '$s.SetOutputToWaveStream($m)',
  '$s.Speak([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())))',
  '$s.SetOutputToNull()', '[Console]::Write([Convert]::ToBase64String($m.ToArray()))',
  '} finally {$s.Dispose(); $m.Dispose()}'
].join('\n');
async function macSpeech(text) {
  const run = require('node:util').promisify(execFile);
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'novel-'));
  try {
    const opts = { cwd: dir, timeout: 20000 };
    fs.writeFileSync(path.join(dir, 'input.txt'), text);
    await run('/usr/bin/say', ['-v', 'Tingting', '-f', 'input.txt', '-o', 'voice.aiff'], opts);
    await run('/usr/bin/afconvert', ['-f','WAVE','-d','LEI16@22050','-c','1','voice.aiff','voice.wav'], opts);
    return {src:'data:audio/wav;base64,'+fs.readFileSync(path.join(dir,'voice.wav'),'base64')};
  } catch {
    throw new Error('配音失败，请安装 macOS 普通话 Tingting 语音或导入录音。');
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
function speak({ text }) {
  if (!field(text, 240, '旁白').trim()) throw new Error('请先填写旁白。');
  if (process.platform === 'darwin') return macSpeech(text);
  return new Promise((resolve, reject) => {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const child = execFile(ps, ['-NoProfile','-NonInteractive','-Command',speakProgram],
      {windowsHide:true,timeout:20000,maxBuffer:4000000}, (error, stdout) => {
        if (error || !stdout.startsWith('UklG')) return reject(new Error('语音生成失败，请检查 Windows 中文语音包、缩短旁白或导入录音。'));
        resolve({src:'data:audio/wav;base64,'+stdout.trim()});
      });
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(text).toString('base64'));
  });
}
let busy = false;
async function generate(req,res,task) {
  if (!req.headers['content-type']?.startsWith('application/json')) return json(res,415,{error:'需要 JSON。'});
  if (busy) return json(res,429,{error:'正在生成其他素材，请稍后重试。'});
  busy = true;
  try {
    const input = await body(req, 16000);
    const output = await task(input);
    return json(res,200,output);
  } catch (err) {
    const offline = err.name === 'TimeoutError' || err.name === 'TypeError' || err.name === 'SyntaxError';
    return json(res,offline ? 503 : 400,{error: offline ? '本机模型未启动、超时或输出无效。检查 Ollama 后重试，或使用规则分镜。' : err.message});
  } finally { busy = false; }
}
function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('请求内容必须为JSON对象。');
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 80) throw new Error('请输入不超过80字的项目名称。');
  if (typeof input.sourceText !== 'string' || !input.sourceText.trim() || input.sourceText.length > 20000) throw new Error('请输入有效文本（最多20000字）。');
  if (!Array.isArray(input.shots) || !input.shots.length || input.shots.length > 8) throw new Error('请先建立1—8条分镜。');
  const fields=scriptFields(input);
  return {
    id: randomUUID(), version: 2, title: input.title.trim(), mode: input.model && input.model !== '规则分镜' ? 'film' : 'offline-rule-preview', ...fields,
    sourceText: input.sourceText, createdAt: new Date().toISOString(),
    shots: input.shots.map((s, i) => {
      if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('每条分镜必须为JSON对象。');
      if(s.castId&&!fields.castRefs.some(role=>role.id===s.castId))throw new Error('第'+(i+1)+'镜绑定的角色不存在。');
      if (typeof s.source !== 'string' || !s.source.trim()) throw new Error(`第${i + 1}镜缺少原文依据 source。`);
      if (!input.sourceText.includes(s.source)) throw new Error(`第${i + 1}镜的依据在原文中找不到。`);
      if (typeof s.visual !== 'string' || s.visual.length > 20000) throw new Error('画面说明格式无效。');
      if (!Number.isInteger(s.duration) || s.duration < 1 || s.duration > 60) throw new Error('镜头时长须为1—60之间的整数。');
      return { number: i + 1, source: s.source, visual: s.visual, duration: s.duration, ...filmShot(s) };
    })
  };
}
// Only this fixed local graph can be submitted. No caller-supplied node, URL or path.
const comfyPort=Number(process.env.AIGC_COMFY_PORT||8188);
if(!Number.isInteger(comfyPort)||comfyPort<1||comfyPort>65535)throw new Error('ComfyUI 端口无效。');
const comfyBase='http://127.0.0.1:'+comfyPort;
const wanFiles={
  UNETLoader:['unet_name','wan2.1_t2v_1.3B_fp16.safetensors'],
  CLIPLoader:['clip_name','umt5_xxl_fp8_e4m3fn_scaled.safetensors'],
  VAELoader:['vae_name','wan_2.1_vae.safetensors']
};
const videoProfiles={
  draft:{width:320,height:192,steps:14,fps:12},
  standard:{width:512,height:288,steps:24,fps:16}
};
const vaceFile='wan2.1_vace_1.3B_fp16.safetensors';
const motionPort=Number(process.env.AIGC_MOTION_PORT||0);
if(!Number.isInteger(motionPort)||motionPort<0||motionPort>65535)throw new Error('本机视觉端口无效。');
const funFile='wan2.2_fun_control_5B_bf16.safetensors',funVae='wan2.2_vae.safetensors';
async function localVision(op,payload){
  if(!motionPort)throw new Error('未启动本地人体分析服务。请选择基础模式或从本机增强版启动。');
  const options={redirect:'error',signal:AbortSignal.timeout(180000)};
  if(payload)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const r=await fetch('http://127.0.0.1:'+motionPort+'/'+op,options);
  if(!r.ok)throw new Error('人体分析失败，请检查本机视觉服务记录。');
  return r.json();
}
function controlledGraph(input,first,motion,prior){
  const graph=wanGraph({...input,stability:'free'},{first});
  const fun=input.engine==='fun5';
  const pair=fun?'Wan22FunControlToVideo':'WanVaceToVideo';
  const {width,height}=videoProfiles[input.profile];
  const fps=input.profile==='draft'?8:12;
  graph[1].inputs.unet_name=fun?funFile:vaceFile;
  graph[3].inputs.vae_name=fun?funVae:wanFiles.VAELoader[1];
  graph[13]={class_type:'LoadImage',inputs:{image:motion}};
  const cond={positive:['4',0],negative:['5',0],vae:['3',0],width,height,
    length:input.duration*fps+1,batch_size:1,control_video:['13',0]};
  if(fun){
    cond.ref_image=['12',0];
    delete graph[15];
  }else{
    cond.reference_image=['12',0];cond.strength=1;
  }
  graph[6]={class_type:pair,inputs:cond};
  graph[7].inputs.shift=fun?3:5;
  if(fun){
    // Fun Control uses the image as a reference, not a fixed opening latent.
    // Supply the scene latent as a starting point and relax it for locomotion.
    graph[16]={class_type:'ImageScale',inputs:{image:['12',0],upscale_method:'bilinear',width,height,crop:'center'}};
    graph[17]={class_type:'RepeatImageBatch',inputs:{image:['16',0],amount:cond.length}};
    graph[18]={class_type:'VAEEncode',inputs:{pixels:['17',0],vae:['3',0]}};
    if(prior){
      graph[19]={class_type:'LoadImage',inputs:{image:prior}};
      graph[18].inputs.pixels=['19',0];
      delete graph[16];delete graph[17];
    }
    graph[5].inputs.text+='，脸部遮挡，换脸，衣服变色，肢体重叠，残影，静止姿势，色块';
    const amount={active:prior ? .57:.65,restrained:.43,stride:prior ? .48:.64,strict:.36};
    Object.assign(graph[8].inputs,{latent_image:['18',0],denoise:amount[input.stability]??.56});
  }
  Object.assign(graph[8].inputs,{steps:input.profile==='draft'?16:24,cfg:fun?4:5});
  graph[9]={class_type:'VAEDecode',inputs:{vae:['3',0],samples:fun?['8',0]:['15',0]}};
  return graph;
}

function wanGraph(input,conditioning={}){
  const guided=!!(conditioning.first||conditioning.identity);
  if(!input || typeof input!=='object')throw new Error('需要镜头参数。');
  const {duration,profile,seed}=input;
  const text=field(input.text,1200,'镜头描述').trim();
  if(!text)throw new Error('请填写镜头描述。');
  if(!Number.isInteger(duration)||duration<1||duration>8)throw new Error('每个生成镜头限 1 至 8 秒，请拆分长镜头。');
  if(!Object.hasOwn(videoProfiles,profile)||typeof profile!=='string')throw new Error('未知视频规格。');
  if(!Number.isInteger(seed)||seed<0||seed>4294967295)throw new Error('种子须为 0 至 4294967295 的整数。');
  const {width,height,steps}=videoProfiles[profile];
  const adaptive=['flow','stride','restrained'].includes(input.stability);
  const fps=guided?(profile==='draft'?8:12):videoProfiles[profile].fps;
  const node=(class_type,inputs)=>({class_type,inputs});
  const graph={
    1:node('UNETLoader',{unet_name:guided?vaceFile:wanFiles.UNETLoader[1],weight_dtype:'default'}),
    2:node('CLIPLoader',{clip_name:wanFiles.CLIPLoader[1],type:'wan',device:'default'}),
    3:node('VAELoader',{vae_name:wanFiles.VAELoader[1]}),
    4:node('CLIPTextEncode',{clip:['2',0],text}),
    5:node('CLIPTextEncode',{clip:['2',0],text:'静止画面，幻灯片，分屏，水印，文字，字幕，模糊，重复主体，严重变形，错误的肢体，多余的手指，闪烁，过曝，低质量'}),
    6:node('EmptyHunyuanLatentVideo',{width,height,length:duration*fps+1,batch_size:1}),
    7:node('ModelSamplingSD3',{model:['1',0],shift:8}),
    8:node('KSampler',{model:['7',0],positive:['4',0],negative:['5',0],latent_image:['6',0],
      seed,steps,cfg:6,sampler_name:'uni_pc',scheduler:'simple',denoise:1}),
    9:node('VAEDecodeTiled',{samples:['8',0],vae:['3',0],tile_size:256,overlap:64,temporal_size:32,temporal_overlap:8}),
    10:node('CreateVideo',{images:['9',0],fps}),
    11:node('SaveVideo',{video:['10',0],filename_prefix:'novel/shot',format:'mp4',codec:'h264'})
  };
  if(guided){
    // Mask zero fixes the first frame. The native node pads subsequent frames
    // with mask one, leaving motion synthesis to VACE.
    const cond={positive:['4',0],negative:['5',0],vae:['3',0],width,height,
      length:duration*fps+1,batch_size:1,strength:1};
    if(conditioning.first){
      graph[12]=node('LoadImage',{image:conditioning.first});
      graph[13]=node('SolidMask',{value:0,width,height});
      cond.control_video=['12',0];cond.control_masks=['13',0];
      if(adaptive){
        // VACE downsamples the mask by nearest-exact. A single zero at index
        // zero can disappear. Cover the first temporal sample, not the whole clip.
        graph[22]=node('RepeatImageBatch',{image:['12',0],amount:2});
        graph[23]=node('MaskToImage',{mask:['13',0]});
        graph[24]=node('RepeatImageBatch',{image:['23',0],amount:2});
        graph[25]=node('ImageToMask',{image:['24',0],channel:'red'});
        cond.control_video=['22',0];cond.control_masks=['25',0];
      }
    }
    if(conditioning.identity){
      graph[14]=node('LoadImage',{image:conditioning.identity});
      cond.reference_image=['14',0];
    }
    graph[6]=node('WanVaceToVideo',cond);
    Object.assign(graph[8].inputs,{positive:['6',0],negative:['6',1],latent_image:['6',2]});
    // Start denoising from the per-shot image or timed guide. The first
    // temporal slot of a subject-conditioned pass belongs to the portrait.
    if(conditioning.first&&input.stability==='active'&&!conditioning.motion){
      // With a repeated-frame latent the actor may stay frozen mid-stride.
      Object.assign(graph[8].inputs,{steps:profile==='draft'?16:24,cfg:5});
    }else if(conditioning.first&&input.stability!=='free'){
      if(conditioning.motion){
        graph[16]=node('LoadImage',{image:conditioning.motion});
      }else{
        graph[17]=node('ImageScale',{image:['12',0],upscale_method:'bilinear',width,height,crop:'center'});
        graph[16]=node('RepeatImageBatch',{image:['17',0],amount:duration*fps+1});
      }
      graph[18]=node('VAEEncode',{pixels:['16',0],vae:['3',0]});
      if(conditioning.identity){
        graph[19]=node('ImageScale',{image:['14',0],upscale_method:'bilinear',width,height,crop:'center'});
        graph[20]=node('VAEEncode',{pixels:['19',0],vae:['3',0]});
        graph[21]=node('LatentConcat',{samples1:['20',0],samples2:['18',0],dim:'t'});
      }
      graph[7].inputs.shift=3;
      const strict=input.stability==='strict';
      Object.assign(graph[8].inputs,{latent_image:[conditioning.identity?'21':'18',0],
        denoise:strict?.17:conditioning.motion?.26:.34,steps:profile==='draft'?10:16,cfg:4});
    }
    if(adaptive){
      graph[5].inputs.text+='，脸型变化，换衣服，衣服变色，色彩跳变，肢体拉伸，关节折断，身体融合，镜头切换，晃动，残影';
      graph[7].inputs.shift=5;
      const d={stride:.93,flow:.86,restrained:.72};
      Object.assign(graph[8].inputs,{denoise:d[input.stability],steps:profile==='draft'?16:24,cfg:4.5});
      if(profile==='draft')graph[9]=node('VAEDecode',{vae:['3',0]});
    }
    graph[15]=node('TrimVideoLatent',{samples:['8',0],trim_amount:['6',3]});
    graph[9].inputs.samples=['15',0];
  }
  return graph;
}
function stillGraph(input,identity){
  if(!['portrait','frame'].includes(input.kind))throw new Error('未知绘图类型。');
  const portrait=input.kind==='portrait';
  const graph=wanGraph({...input,duration:1,profile:'draft'},identity?{identity}:{});
  Object.assign(graph[6].inputs,{width:portrait?512:640,height:portrait?512:368,length:1});
  graph[5].inputs.text='文字，字幕，水印，分屏，拼图，多个角度，重复人物，脸部变形，畸形手，照片，低质量，模糊，过曝';
  if(input.action===true)graph[5].inputs.text+='，证件照，人物正面肖像，看向镜头，半身像，静止站立';
  graph[7].inputs.shift=4;
  Object.assign(graph[8].inputs,{steps:24,cfg:5.5});
  delete graph[10];
  graph[11]={class_type:'SaveImage',inputs:{images:['9',0],filename_prefix:'novel/art'}};
  return graph;
}
async function comfyRequest(route,payload){
  const options={redirect:'error',signal:AbortSignal.timeout(25000)};
  if(payload instanceof FormData)Object.assign(options,{method:'POST',body:payload});
  else if(payload!==undefined)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  let result;
  try{result=await fetch(comfyBase+route,options);}
  catch{throw new Error('无法连接本机 ComfyUI（端口 '+comfyPort+'）。请启动服务并检查控制台。');}
  if(!result.ok){
    await result.body?.cancel();
    throw new Error('ComfyUI 请求失败（'+result.status+'），请核对版本、模型和节点。');
  }
  return result;
}
async function comfyJSON(route,payload){
  const r=await comfyRequest(route,payload);
  return r.status===204 ? {} : r.json();
}
// Build one animated WebP from fixed-size lossy browser frames. Only the
// VP8 payload is retained; no file path, metadata or other chunk is forwarded.
function motionWebP(frames,profile,duration){
  if(frames===undefined)return null;
  const {width,height}=videoProfiles[profile],fps=profile==='draft'?8:12;
  if(!Array.isArray(frames)||frames.length!==duration*fps+1)throw new Error('动作参考帧数量错误。');
  function chunk(name,payload){
    const size=Buffer.alloc(4);size.writeUInt32LE(payload.length);
    return Buffer.concat([Buffer.from(name),size,payload,Buffer.alloc(payload.length%2)]);
  }
  const head=Buffer.alloc(10);head[0]=2;
  head.writeUIntLE(width-1,4,3);head.writeUIntLE(height-1,7,3);
  const parts=[Buffer.from('WEBP'),chunk('VP8X',head),chunk('ANIM',Buffer.alloc(6))];
  for(const data of frames){
    const raw=Buffer.from(field(data,300000,'动作参考帧'),'base64');
    let pos=12;
    while(pos+8<=raw.length&&raw.toString('ascii',pos,pos+4)!=='VP8 '){
      const size=raw.readUInt32LE(pos+4);
      pos+=8+size+size%2;
    }
    if(raw.length<pos+18||raw.toString('ascii',0,4)!=='RIFF'||raw.toString('ascii',8,12)!=='WEBP'||
       raw.readUInt32LE(pos+4)>raw.length-pos-8||raw.readUInt16LE(pos+14)!==width||raw.readUInt16LE(pos+16)!==height)
      throw new Error('动作参考帧格式与视频规格不符。');
    const h=Buffer.alloc(16);h.writeUIntLE(width-1,6,3);h.writeUIntLE(height-1,9,3);
    h.writeUIntLE(Math.round(1000/fps),12,3);h[15]=2;
    parts.push(chunk('ANMF',Buffer.concat([h,chunk('VP8 ',raw.subarray(pos+8,pos+8+raw.readUInt32LE(pos+4)))])));
  }
  return chunk('RIFF',Buffer.concat(parts));
}
async function uploadStill(src,animated=false){
  const file='novel_'+randomUUID()+(animated?'.webp':'.jpg');
  const form=new FormData();
  form.append('image',new Blob([animated?src:Buffer.from(src.slice(23),'base64')],{type:animated?'image/webp':'image/jpeg'}),file);
  form.append('type','input');
  const result=await comfyJSON('/upload/image',form);
  if(result.name!==file||result.subfolder||result.type!=='input')throw new Error('本机参考图接收失败。');
  return file;
}
async function checkWan(guided=false,engine='basic'){
  if(!['basic','fun5','pose13'].includes(engine))throw new Error('未知本地引擎。');
  if(engine!=='basic'&&(await localVision('health')).service!=='motion9')throw new Error('人体分析服务未就绪。');
  const graph=engine!=='basic'?controlledGraph({engine,text:'检查',duration:1,seed:0,profile:'draft'},'check.jpg','guide.webp'):wanGraph({text:'检查',duration:1,seed:0,profile:'draft'},guided?{first:'check.jpg',identity:'check.jpg'}:{});
  const missing=[];
  for(const name of new Set(Object.values(graph).map(v=>v.class_type))){
    const spec=(await comfyJSON('/object_info/'+name))[name];
    if(!spec){missing.push(name);continue;}
    if(Object.hasOwn(wanFiles,name)){
      const [key,defaultName]=wanFiles[name],menu=spec.input?.required?.[key];
      const filename=Object.values(graph).find(n=>n.class_type===name).inputs[key]||defaultName;
      const names=Array.isArray(menu?.[0])?menu[0]:menu?.[1]?.options;
      if(!names?.includes(filename))missing.push(filename);
    }
  }
  if(missing.length)throw new Error('本机缺少 '+missing.join('、')+'。请检查模型目录或更新 ComfyUI。');
  return {ready:true,port:comfyPort,guided,engine};
}
async function unloadWan(){
  const queue=await comfyJSON('/queue');
  if(queue.queue_running?.length!==0||queue.queue_pending?.length!==0)return '队列仍有任务，未卸载其他任务使用的模型。';
  await (await comfyRequest('/free',{unload_models:true,free_memory:true})).text();
  return '已请求 ComfyUI 卸载模型并释放显存。';
}
let videoJob=null;
async function collectVideo(job,release){
  const until=Date.now()+3600000;
  try{
    let misses=0;
    while(Date.now()<until){
      await new Promise(resolve=>setTimeout(resolve,1800));
      let entry;
      try{entry=(await comfyJSON('/history/'+job.id))[job.id];misses=0;}
      catch(err){if(++misses>=4)throw err;continue;}
      if(!entry)continue;
      if(entry.status?.status_str==='error'){
        const details=JSON.stringify(entry.status.messages||[]);
        if(/out of memory|OutOfMemory|allocation on device|not enough memory/i.test(details))
          throw new Error('推理内存不足，请关闭其他模型，选择试片规格并缩短镜头。');
        throw new Error('ComfyUI 生成失败，请查看本机控制台。原素材已保留。');
      }
      const out=entry.outputs?.['11'];
      const pattern=job.still?/^art[\w.-]*\.png$/i:/^shot[\w.-]*\.mp4$/i;
      const file=[...(out?.images||[]),...(out?.videos||[]),...(out?.gifs||[])].find(v=>v.type==='output'&&pattern.test(v.filename)&&v.subfolder==='novel');
      if(!file)throw new Error('没有找到生成文件，请查看 ComfyUI 的 output/novel。');
      const r=await comfyRequest('/view?'+new URLSearchParams({filename:file.filename,type:'output',subfolder:'novel'}));
      const chunks=[];let count=0;
      for await(const chunk of r.body){
        count+=chunk.length;
        if(count>12000000)throw new Error('片段大于 12 MB，请从 output/novel 取出并压缩后导入。');
        chunks.push(chunk);
      }
      const mp4=Buffer.concat(chunks);
      if(job.still){
        if(mp4.readUInt32BE(0)!==0x89504e47)throw new Error('图片格式错误。');
        job.src='data:image/png;base64,'+mp4.toString('base64');
        return;
      }
      if(mp4.toString('ascii',4,8)!=='ftyp')throw new Error('生成文件不是有效的 MP4。');
      job.src='data:video/mp4;base64,'+mp4.toString('base64');
      if(job.vision){
        const tracked=await localVision('track',{...job.vision,src:job.src});
        if(!tracked.src?.startsWith('data:video/mp4;base64,')||tracked.src.length>16000032)throw new Error('服装跟踪输出无效或过大。');
        job.src=tracked.src;
        job.analysis={...job.analysis,...tracked.report,sheet:jpegRef(tracked.sheet)};
        delete job.vision;
      }
      return;
    }
    throw new Error('等待超过一小时，请从本机 ComfyUI 查看结果。');
  }catch(err){job.error=err.message;}
  finally{
    if(release)job.release=await unloadWan().catch(()=>'自动卸载未确认，请在队列空闲时手动释放显存。');
    job.done=true;
    setTimeout(()=>{if(videoJob===job)videoJob=null;},1800000).unref();
  }
}
async function videoRoute(req,res,route){
  if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'需要 JSON。'});
  try{
    const input=await body(req,route==='start'||route==='still'?20000000:16000);
    if(route==='check')return json(res,200,await checkWan(input?.guided===true,input?.engine));
    if(route==='status'){
      const job=videoJob;
      if(!job||job.id!==input?.id)return json(res,404,{error:'任务不存在或已过期，请查看本机 output/novel。'});
      if(!job.done)return json(res,200,{done:false});
      return json(res,200,{done:true,src:job.src,analysis:job.analysis,error:job.error,release:job.release});
    }
    if(videoJob&&!videoJob.done)return json(res,409,{error:'已有视频任务正在运行，请稍后重试。'});
    if(route==='free')return json(res,200,{message:await unloadWan()});
    if(route==='still'){
      if(!input||typeof input!=='object'||(input.action!==undefined&&typeof input.action!=='boolean'))throw new Error('绘图参数无效。');
      stillGraph(input);
      const reference=jpegRef(input.reference);
      if(input.action&&input.kind!=='frame')throw new Error('全身动作只适用于场景首帧。');
      const pending={still:true,done:false};
      videoJob=pending;
      try{
        await checkWan(!!reference);
        const prompt=stillGraph(input,reference?await uploadStill(reference):null);
        const result=await comfyJSON('/prompt',{prompt,client_id:randomUUID()});
        if(typeof result.prompt_id!=='string'||!validId(result.prompt_id))throw new Error('未获得有效任务编号。');
        pending.id=result.prompt_id;
        void collectVideo(pending,input.release!==false);
        return json(res,202,{id:pending.id});
      }catch(err){videoJob=null;throw err;}
    }
    if(route!=='start')return json(res,404,{error:'无此操作。'});
    wanGraph(input);
    const first=jpegRef(input.startFrame),identity=jpegRef(input.reference);
    if(input.guided===true&&!first&&!identity)throw new Error('请先设置本镜首帧或绑定角色图。');
    if(input.stability!==undefined&&!['free','balanced','strict','active','flow','stride','restrained'].includes(input.stability))throw new Error('未知画面保持模式。');
    const motion=motionWebP(input.frames,input.profile,input.duration);
    if(['flow','stride','restrained'].includes(input.stability)&&(!first||motion))throw new Error('连续动作模式需要首帧且不能同时传入动作序列。');
    if(motion&&(!first||input.stability==='free'))throw new Error('使用动作参考时需要首帧和画面保持模式。');
    const engine=input.engine??'basic';
    if(!['basic','pose13','fun5'].includes(engine))throw new Error('未知本地引擎。');
    if(engine!=='basic'){
      if(!first||motion)throw new Error('姿态引擎需要首帧，不接受自带控制帧。');
      if(!['walk','run','lift','wipe','reach','idle','scene'].includes(input.action))throw new Error('未知动作类型。');
    }
    const pending={done:false};
    videoJob=pending;
    try{
      await checkWan(!!(first||identity),engine);
      let prompt;
      if(engine!=='basic'){
        const pulse=field(input.pulse,8,'灯光节奏');
        if(pulse&&!/^[SL]{2,8}$/.test(pulse))throw new Error('无效的灯光节奏。');
        const params={first,role:identity,action:input.action,profile:input.profile,duration:input.duration,pulse,reply:input.reply===true};
        const {frames,prior,...analysis}=await localVision('guide',params);
        const control=motionWebP(frames,params.profile,params.duration);
        if(!control)throw new Error('缺少姿态控制帧。');
        pending.vision=params;
        pending.analysis=analysis;
        const base=prior&&engine==='fun5'?motionWebP(prior,params.profile,params.duration):null;
        prompt=controlledGraph(input,await uploadStill(first),await uploadStill(control,true),base?await uploadStill(base,true):null);
      }else prompt=wanGraph(input,{
        motion:motion?await uploadStill(motion,true):null,
        first:first?await uploadStill(first):null,
        identity:identity?await uploadStill(identity):null
      });
      const result=await comfyJSON('/prompt',{prompt,client_id:randomUUID()});
      if(typeof result.prompt_id!=='string'||!validId(result.prompt_id))throw new Error('未获得有效任务编号。');
      pending.id=result.prompt_id;
      void collectVideo(pending,input.release!==false);
      return json(res,202,{id:pending.id});
    }catch(error){videoJob=null;throw error;}
  }catch(error){return json(res,400,{error:error.message});}
}


const checkpointFile=path.join(ROOT,'data','last-film.json');
let gpuCache=null,gpuPending;
async function gpuReading(){
  if(gpuCache&&Date.now()-gpuCache.at<3000)return gpuCache;
  if(!gpuPending)gpuPending=require('node:util').promisify(execFile)('nvidia-smi',
    ['--query-gpu=memory.used,memory.total','--format=csv,noheader,nounits','-i','0'],
    {timeout:2300,windowsHide:true}).then(({stdout})=>{
      const [used,total]=stdout.trim().split(',').map(Number);
      if(!(used>=0&&total>=used&&total>0))throw new Error();
      return {used,total};
    }).catch(()=>({used:null,total:null})).then(v=>gpuCache={...v,at:Date.now()}).finally(()=>gpuPending=null);
  return gpuPending;
}
async function inspectRuntime(){
  const failures=[];
  try{
    const res=await fetch('http://127.0.0.1:11434/api/tags',{redirect:'error',signal:AbortSignal.timeout(3500)});
    if(!(await res.json()).models.some(m=>m.name===MODEL))failures.push('请在 Ollama 安装 '+MODEL);
  }catch{failures.push('请启动本机 Ollama，再检查 Qwen');}
  let speechFailure='';
  if(!['win32','darwin'].includes(process.platform))speechFailure='自动配音需要 Windows 或 macOS 的中文语音';
  else try{await speak({text:'检查'});}catch{speechFailure='请安装系统中文语音并检查配音权限';}
  if(speechFailure)failures.push(speechFailure);
  return {failures,speechFailure};
}
const server = http.createServer(async (req, res) => {
  try {
    if (req.headers.host !== HOST + ':' + PORT && req.headers.host !== 'localhost:' + PORT) return json(res,403,{error:'仅限本机访问。'});
    if (req.headers.origin && req.headers.origin !== `http://${HOST}:${PORT}`) return json(res, 403, { error: '来源不允许。' });
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    if(req.method==='GET'&&url.pathname==='/api/gpu')return json(res,200,await gpuReading());
    if(req.method==='GET'&&url.pathname==='/api/runtime')return json(res,200,await inspectRuntime());
    if(url.pathname==='/api/recovery'){
      if(req.method==='GET'){
        if(!fs.existsSync(checkpointFile))return json(res,200,{available:false});
        const record=JSON.parse(fs.readFileSync(checkpointFile,'utf8'));
        const {at,engine,stage}=record;
        return json(res,200,url.searchParams.has('full')?{...record,project:validate(record.project)}:
          {available:true,title:record.project.title,stage,engine,at});
      }
      if(req.method==='POST'){
        if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'需要 JSON。'});
        let record;
        try{
          const {project,stage,engine,quality='draft',stability='balanced'}=await body(req);
          if(!['draft','standard'].includes(quality)||!['balanced','free','active','strict'].includes(stability))throw new Error('恢复规格无效。');
          if(!['fun5','basic','pose13'].includes(engine))throw new Error('恢复引擎无效。');
          record={stage:field(stage,80,'进度'),engine,quality,stability,at:new Date().toISOString(),project:validate({...project,confirmed:false})};
        }catch(e){return json(res,400,{error:e.message});}
        const tmp=checkpointFile+'.tmp';
        try{
          fs.writeFileSync(tmp,JSON.stringify(record),{flush:true});
          fs.renameSync(tmp,checkpointFile);
        }catch{return json(res,500,{error:'自动保存失败，请检查本机 data 目录权限与磁盘空间，先导出当前项目。'});}
        return json(res,200,{saved:true});
      }
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/video/'))
      return videoRoute(req,res,url.pathname.slice('/api/video/'.length));
    if (req.method === 'POST' && url.pathname === '/api/art-plan') return generate(req,res,artPlan);
    if (req.method === 'POST' && url.pathname === '/api/script') return generate(req,res,draftScript);
    if (req.method === 'POST' && url.pathname === '/api/speech') return generate(req,res,speak);
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { app: 'novel-screen-prototype', version: '1.1.0', motion:!!motionPort, mode: 'offline-rule-preview', pid: process.pid, port: PORT });
    if (req.method === 'GET' && url.pathname === '/api/projects') {
      return json(res, 200, listProjects());
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/projects/')) {
      const project = readProject(url.pathname.slice('/api/projects/'.length));
      return project ? json(res, 200, project) : json(res, 404, { error: '未找到项目记录。' });
    }
    if (req.method === 'POST' && url.pathname === '/api/projects') {
      let project;
      try { project = validate(await body(req)); }
      catch (error) { log('save_rejected', { reason: error.message }); return json(res, 400, { error: error.message }); }
      fs.writeFileSync(path.join(DATA, project.id + '.json'), JSON.stringify(project, null, 2), { encoding: 'utf8', flag: 'wx' });
      log('project_saved', { id: project.id, title: project.title, shots: project.shots.length });
      return json(res, 201, project);
    }
    const assets = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
    if (req.method === 'GET' && assets[url.pathname]) {
      const [file, mime] = assets[url.pathname];
      res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
      return res.end(fs.readFileSync(path.join(ROOT, 'web', file)));
    }
    return json(res, 404, { error: '未找到此页面或接口。' });
  } catch (error) {
    log('request_error', { reason: error.message });
    return json(res, 500, { error: '处理失败，请检查本地服务日志。' });
  }
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
// Build a network-free page using the same validation as POST /api/projects.
if (process.argv[2] === '--standalone') {
  const read = name => fs.readFileSync(path.join(ROOT,'web',name),'utf8');
  const helpers = [field, media, jpegRef, castList, filmShot, scriptFields, validate].join('\n');
  const demo = process.argv[4] ? validate(JSON.parse(fs.readFileSync(process.argv[4],'utf8'))) : null;
  const script = "const randomUUID = () => crypto.randomUUID();\n" + helpers +
    '\nconst demoRecord = ' + JSON.stringify(demo).replaceAll('<','\\u003c') + ';\n' + read('app.js');
  const html = read('index.html')
    .replace('<link rel="stylesheet" href="/style.css">', () => '<style>'+read('style.css')+'</style>')
    .replace('<script defer src="/app.js"></script>', '')
    .replace('</body>', () => '<script>'+script+'</script></body>');
  fs.writeFileSync(process.argv[3], html, {flag:'wx'});
  process.exit(0);
}
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(LOGS, { recursive: true });
const autoOpen = process.argv.includes('--open');
server.listen(autoOpen && portArgument < 0 ? 0 : PORT, HOST, () => {
  PORT = server.address().port;
  if (autoOpen) {
    const url = 'http://127.0.0.1:' + PORT + '/';
    console.log(url + '  |  Ctrl+C to stop');
    const mac = process.platform === 'darwin';
    execFile(mac ? '/usr/bin/open' : 'rundll32.exe', mac ? [url] : ['url.dll,FileProtocolHandler', url],
      {windowsHide:true}, err => { if (err) console.log('Open in browser: '+url); });
  }
  fs.writeFileSync(path.join(ROOT, 'server.pid'), String(process.pid));
  fs.writeFileSync(path.join(ROOT, 'server.port'), String(PORT));
  log('server_started', { host: HOST, port: PORT, pid: process.pid, node: process.version });
});
function stop() {
  server.close(() => {
    const pidFile = path.join(ROOT, 'server.pid');
    if (fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8') === String(process.pid)) fs.unlinkSync(pidFile);
    log('server_stopped', { pid: process.pid });
    process.exit(0);
  });
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
