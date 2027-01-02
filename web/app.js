'use strict';
const $ = id => document.getElementById(id);
const standalone = typeof demoRecord !== 'undefined';
if (standalone) {
  $('connection').textContent = '● 单文件离线版';
  $('ai').hidden = $('dub').hidden = true;
  $('wanOffline').hidden=false;
  $('prepare').textContent = '补齐缺失画面';
  $('save').textContent = $('saveFilm').textContent = '下载项目 JSON';
  $('export').hidden = true;
  document.querySelector('.history').hidden = true;
  document.querySelector('.intro p').textContent = '可直接合成示例。自制短片请导入录音，关闭页面前下载项目 JSON。';
  document.querySelector('.sample-note').textContent = '本页无需联网。自动写稿和系统配音请用本地服务版。';
  document.querySelector('.input-panel .hint').textContent = '可按原句分组，再手动编辑脚本。';
  $('demo').hidden = !demoRecord;
  $('demo').onclick = () => {
    if (!replaceOK()) return;
    loadProject(validate({...demoRecord,confirmed:false}));
    feedback('示例已载入。核对六镜后勾选确认，再点击合成并预览。');
    document.querySelector('.studio').scrollIntoView();
  };
}
let shots = [];
let jobClock=null;
let sourceSnapshot = '';
let savedId = null;
const SAMPLE = '演示者在浏览器中打开本地工作台，确认页面标注了离线规则预览模式。\n演示者载入课程测试文本，输入框显示完整内容并更新字数。\n演示者建立规则分镜，文本按照标点顺序拆分，每个镜头保留对应依据。\n演示者逐条核对原文，修改第一条画面说明，并调整镜头时长。\n演示者保存项目，工作台将原文和分镜写入本地项目文件。\n演示者刷新页面，重新加载保存记录，检查修改后的画面说明是否仍然存在。';
function message(text, error = false) { $('message').textContent = text; $('message').classList.toggle('error', error); }
function count() { $('charCount').textContent = $('source').value.replace(/\s/g, '').length + ' 字'; }
function summary() {
  $('summary').textContent = shots.length ? `${shots.length} 个镜头 · 合计 ${shots.reduce((n, s) => n + Number(s.duration || 0), 0)} 秒 · ${model || "离线规则拆分"}` : '尚未建立分镜';
}
function dirty() { savedId = null; $('savedState').textContent = '有未保存修改'; }
function render() {
  $('shots').replaceChildren();
  shots.forEach((shot, i) => {
    const tr = document.createElement('tr');
    const n = document.createElement('td'); const badge = document.createElement('span'); badge.className = 'shot-number'; badge.textContent = String(i + 1).padStart(2, '0'); n.append(badge);
    const evidence = document.createElement('td'); evidence.className = 'source-evidence'; evidence.textContent = shot.source;
    const visual = document.createElement('td'); const edit = document.createElement('textarea'); edit.className = 'visual-edit'; edit.setAttribute('aria-label', `镜头${i + 1}画面说明`); edit.value = shot.visual; edit.maxLength = 20000;
    edit.addEventListener('input', () => { shot.visual = edit.value; changed(); }); visual.append(edit);
    const duration = document.createElement('td'); const time = document.createElement('input'); time.type = 'number'; time.className = 'duration-edit'; time.min = '1'; time.max = '60'; time.step = '1'; time.value = shot.duration; time.setAttribute('aria-label', `镜头${i + 1}时长`);
    time.addEventListener('input', () => { shot.duration = Number(time.value); summary(); changed();showShot(); }); duration.append(time);
    tr.append(n, evidence, visual, duration); $('shots').append(tr);
  });
  $('empty').hidden = shots.length > 0;
  $('save').disabled = $('export').disabled = !shots.length;
  summary();
}
function projectData() {
  if (!shots.length) throw new Error('请先建立分镜。');
  if (!$('title').value.trim()) throw new Error('请输入项目名称。');
  if ($('source').value !== sourceSnapshot) throw new Error('输入文本已修改，请重新建立分镜后保存或导出。');
  if (shots.some(s => !Number.isInteger(s.duration) || s.duration < 1 || s.duration > 60)) throw new Error('镜头时长须为1—60之间的整数。');
  if(new Blob([JSON.stringify({shots,castRefs},null,2)]).size>32800000)
    throw new Error('项目过大，请压缩导入的视频或录音。');
  return { title: $('title').value.trim(), sourceText: sourceSnapshot, mode: model && model!=='规则分镜' ? 'film' : 'offline-rule-preview', ...scriptData(), shots };
}
async function request(url, options) {
  if (standalone) {
    if (url === '/api/projects' && options?.method === 'POST') return validate(JSON.parse(options.body));
    throw new Error('此功能需要本地服务版。');
  }
  let response;
  try{response=await fetch(url,options);}
  catch{throw new Error('本机服务连接中断，请重新启动工作台，打开新页面后恢复上次自动任务。');}
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败。');
  return data;
}
async function refreshProjects() {
  if (standalone) return;
  const data = await request('/api/projects'); $('projects').replaceChildren();
  const warning = $('projectWarning');
  warning.textContent = data.unreadableCount ? `有 ${data.unreadableCount} 份项目文件格式异常，列表已跳过，已保留原文件。请查看本地服务日志。` : '';
  if (!data.projects.length) {
    $('projects').textContent = data.unreadableCount ? '暂无可加载的项目记录。' : '暂无保存记录。完成分镜后点击“保存项目”。';
    return;
  }
  data.projects.forEach(p => {
    const item = document.createElement('div'); item.className = 'project-item'; const info = document.createElement('div'); const name = document.createElement('strong'); name.textContent = p.title;
    const stamp = document.createElement('span'); stamp.textContent = `${p.count} 个镜头 · ${new Date(p.createdAt).toLocaleString('zh-CN', { hour12: false })}`; info.append(name, stamp);
    const button = document.createElement('button'); button.className = 'secondary'; button.textContent = '加载'; button.setAttribute('aria-label', '加载项目 ' + p.title);
    button.addEventListener('click', async () => {
      if (shots.length && !savedId && !window.confirm('当前分镜尚未保存。确定加载另一份记录吗？')) return;
      try { loadProject(await request('/api/projects/' + p.id)); }
      catch (error) { message(error.message, true); }
    });
    item.append(info, button); $('projects').append(item);
  });
}
$('source').addEventListener('input', () => { count(); if (shots.length) changed(); });
$('title').addEventListener('input', () => { if (shots.length) changed(false); });
$('sample').addEventListener('click', () => {
  if (shots.length && !savedId && !window.confirm('当前分镜尚未保存。确定载入测试样例吗？')) return;
  $('title').value = '首次运行演示'; $('source').value = SAMPLE; sourceSnapshot = ''; shots = []; savedId = null; resetStudio(); count(); render(); $('savedState').textContent = '尚未保存'; message('已载入课程操作测试文本。请点击“建立规则分镜”。');
});
$('generate').addEventListener('click', () => {
  const text = $('source').value;
  if (!text.trim()) return message('请输入文本后再建立分镜。', true);
  if (shots.length && !savedId && !window.confirm('重新建立分镜会替换未保存的画面说明。确定继续吗？')) return;
  const units = Array.from(text.matchAll(/[^。！？\n]+[。！？]?/g)).filter(m => m[0].trim());
  if (!units.length) return message('文本中没有可拆分的内容，请补充有效文本。', true);
  const target = Math.min(Number($('shotCount').value), units.length);
  shots = Array.from({ length: target }, (_, i) => {
    const group = units.slice(Math.floor(i * units.length / target), Math.floor((i + 1) * units.length / target));
    const last = group[group.length - 1];
    const part = text.slice(group[0].index, last.index + last[0].length).trim();
    return { number: i + 1, source: part, visual: part, duration: 6, status: '待人工确认 / 未生成素材' };
  });
  sourceSnapshot = text; resetStudio({castRefs,model:'规则分镜',characters:'待确认',scenes:'待确认',script:shots.map(s=>s.source).join('\n').slice(0,4000),review:'原句分组，需人工整理事件与旁白。'});dirty();render(); message(`已建立 ${shots.length} 条规则分镜。画面说明暂沿用对应文本，请人工编辑；尚未调用AI。`);
});
$('save').addEventListener('click', async () => {
  try {
    if (standalone) return $('export').click();
    const data = projectData(); $('save').disabled = true;
    const result = await request('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    savedId = result.id;feedback('快照已保存。'); $('savedState').textContent = '已保存到本地文件'; message('保存成功：原文、分镜与编辑内容已写入本地。'); await refreshProjects();
  } catch (error) { feedback(error.message,true); message(error.message + ' 已保留当前编辑内容。', true); }
  finally { $('save').disabled = !shots.length; }
});
$('export').addEventListener('click', () => {
  try {
    const data = { ...projectData(), exportedAt: new Date().toISOString(), id: savedId };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = data.title.replace(/[<>:"/\\|?*]/g, '_') + '-分镜.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); message('分镜JSON已导出，包含原文及镜头对应信息。');
  } catch (error) { message(error.message, true); }
});
$('refresh').addEventListener('click', () => refreshProjects().catch(error => message('读取记录失败：' + error.message, true)));
if (!standalone) request('/api/health').then(health => {
  if(health.motion){
    $('modelChoice').value='fun5';
    $('engineHint').textContent='首帧提取骨架，逐帧分割人物并跟踪服装。关节不足时使用轮廓引导。';
  }
  $('connection').textContent = '● 本地服务已连接'; }).catch(() => { $('connection').textContent = '本地服务未连接'; message('请先启动本地服务。', true); });
refreshProjects().catch(error => message('读取记录失败：' + error.message, true));
render();

// Layered paper-cut landscapes. Seeded geometry keeps the preview and saved JPEG identical.
function illustrate(canvas, prompt, number) {
  const c = canvas.getContext('2d'), W = 1280, H = 720;
  let seed = number * 997;
  for (const ch of prompt) seed = (seed * 31 + ch.codePointAt(0)) >>> 0;
  const rand = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const pick = (...items) => items[Math.floor(rand()*items.length)];
  const rect = (x,y,w,h,color) => {c.fillStyle=color;c.fillRect(x,y,w,h);};
  const poly = (a,color) => {
    c.beginPath(); c.moveTo(a[0],a[1]);
    for(let i=2;i<a.length;i+=2)c.lineTo(a[i],a[i+1]);
    c.closePath();c.fillStyle=color;c.fill();
  };
  const disc = (x,y,r,col) => {c.beginPath();c.arc(x,y,r,0,7);c.fillStyle=col;c.fill();};
  const line = (x,y,u,v,width,col) => {c.strokeStyle=col;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke();};
  const gradient = (top,bottom,...colors) => {
    const g=c.createLinearGradient(0,top,0,bottom);
    colors.forEach((s,i)=>g.addColorStop(i/(colors.length-1),s));return g;
  };
  const glow = (x,y,r) => {
    const g=c.createRadialGradient(x,y,1,x,y,r);
    g.addColorStop(0,'#fff6b9');g.addColorStop(.17,'#ffba53ac');g.addColorStop(1,'#ee7e2100');disc(x,y,r,g);
  };
  const sunset=/日落|黄昏|夕|傍晚|晚霞|天快黑|暮/.test(prompt);
  const city=/城市|高楼|街|车站|大厦|霓虹/.test(prompt);
  const cabin=/窗|手掌|火苗|室内|屋内|房间/.test(prompt);
  const ship=/渔船|远航|归船/.test(prompt);
  const pier=/码头|船头|木桩|小船/.test(prompt);
  const pine=/松树|森林|树林|山坡|石阶/.test(prompt);
  const tower=/灯塔|塔顶|白礁/.test(prompt) && !cabin && !ship;
  const ink='#081826', front='#0b2333', gold='#ffd183';
  const sx=number%2 ? 911 : 387, sy=sunset ? 377 : 170;
  rect(0,0,W,448,sunset?gradient(0,440,'#23375a','#a45b70','#ffad68','#ffe5a3'):gradient(0,450,'#061329','#103764','#3b7592','#96c6cc'));
  for(let i=0;i<310;i++)disc(rand()*W,rand()*330,rand()*1.55,'#fffeee80');
  glow(sx,sy,136);disc(sx,sy,sunset?66:37,sunset?'#fff3c0':'#f6faf1');
  for(let i=0;i<65;i++){
    const x=rand()*1350-100,y=20+rand()*360,w=40+rand()*280;
    poly([x,y,x+w*.65,y-4-rand()*11,x+w,y-6,x+w*.6,y+2],sunset?'#ffe1b334':'#d6edff1a');
  }
  for(let j=0;j<3;j++){
    const a=[-10,451];
    for(let x=-10;x<=1310;x+=9){
      const z=385+j*22+Math.sin(x/92+j)*20+Math.sin(x/39)*9-rand()*12-Math.pow(Math.abs(x-670)/690,2)*95;
      a.push(x,z);
    }
    poly([...a,1310,450],(sunset?['#a16468','#6c5265','#393854']:['#457992','#2d5778','#193e5a'])[j]);
  }
  if(city)for(let i=0;i<39;i++){
    const x=i*35,h=60+rand()*238;
    rect(x,446-h,34,h,front);
    for(let j=0;j<h-19;j+=12)for(let k=0;k<3;k++)if(rand()>.46)rect(x+6+k*9,458-h+j,4,6,pick(gold,'#6594ac'));
  }
  rect(0,444,W,276,gradient(444,730,sunset?'#b96b67':'#3c7e99','#154462','#081929'));
  for(let i=0;i<1800;i++){
    const y=445+rand()*277,x=rand()*W;
    rect(x,y,rand()*(y-390)*.25,rand()*2+.6,pick('#091c3454','#e8ffff33','#16416466'));
  }
  for(let i=0;i<160;i++){
    const y=445+rand()*225;
    rect(sx+(rand()-.53)*(y-373),y,rand()*45,1+rand()*2,sunset?'#ffcc86b0':'#d7f4fa7d');
  }
  function lighthouse(x,y,k){
    c.save();c.translate(x,y);c.scale(k,k);
    poly([-51,0,-25,-246,25,-246,51,0],sunset?'#edb892':'#b5c8ca');
    poly([1,-246,25,-246,51,0,2,0],'#35516a');
    for(const t of [-206,-110])poly([-30,t,30,t,35,t+37,-35,t+37],'#9c443d');
    for(const t of [-167,-71])rect(-15,t,10,20,front);
    rect(-54,-254,108,11,ink);rect(-34,-306,68,52,front);
    for(let i=0;i<3;i++)rect(-28+i*20,-299,16,34,sunset?'#352f46':gold);
    poly([-46,-306,0,-344,46,-306],ink);line(0,-343,0,-364,4,ink);
    for(let i=-50;i<=50;i+=10)line(i,-254,i,-275,2,ink);line(-50,-275,50,-275,2,ink);
    if(!sunset)glow(-12,-279,85);
    c.restore();
  }
  if(tower){
    poly([0,327,110,354,205,380,410,361,528,405,575,470,720,498,680,524,0,554],front);
    lighthouse(pine?521:337,pine?393:390,pine?.57:.94);
    for(let i=0;i<70;i++){const x=rand()*700,y=441+rand()*90;poly([x,y,x+32,y-13,x+90,y+9],pick(ink,'#17374a'));}
  }
  function boat(x,y,k,lit) {
    c.save();c.translate(x,y);c.scale(k,k);
    poly([-167,-58,25,-44,160,-67,103,-4,-97,-3],ink);
    line(-163,-57,25,-43,6,'#bb6046');line(25,-43,157,-66,6,'#bb6046');
    rect(-70,-104,105,56,front);rect(-80,-111,125,9,ink);
    for(let i=0;i<3;i++)rect(-59+i*30,-95,24,30,lit?gold:'#48627a');
    line(-16,-111,-16,-223,5,ink);line(-16,-210,105,-61,2,ink);line(-16,-210,-131,-58,2,ink);
    poly([-16,-217,40,-202,-16,-190],'#bd5445');
    if(lit){glow(-19,-82,108);for(let i=0;i<35;i++)rect(rand()*90-65,8+rand()*89,rand()*36,3,'#ffb3547d');}
    c.restore();
  }
  if(ship)boat(825,533,1.14,true);
  if(pier){
    boat(890,568,1.16,false);
    for(let i=0;i<11;i++){
      const y=512+i*21;
      poly([0,y,570+i*25,y,594+i*25,y+18,0,y+18],pick('#473b40','#624946','#322e39'));
    }
    for(const x of [75,510,713]){rect(x,426+x*.12,32,178,ink);rect(x,426+x*.12,32,7,'#8c6b55');}
  }
  if(pine || (!tower&&!ship&&!pier&&!city&&!cabin)){
    poly([0,475,110,439,324,551,592,592,940,457,1280,328,1280,720,0,720],front);
    for(let i=0;i<35;i++){
      const x=rand()<.5?rand()*300:1010+rand()*300,y=570+rand()*160,h=100+rand()*495;
      rect(x-3,y-h,6,h,ink);
      for(let j=1;j<=12;j++){let a=h*j/15;poly([x,y-h+a*.6-32,x-a*.25,y-h+a,x,y-h+a*.9,x+a*.25,y-h+a],ink);}
    }
    for(let j=0;j<14;j++){const y=488+j*17,x=336+j*22;rect(x,y,35+j*21,14,'#426071');rect(x,y,35+j*21,2,'#9ab1ac');}
  }
  if(cabin){
    for(const x of [0,190,1080,1220])rect(x,0,x===0?172:47,H,ink);
    rect(0,0,W,66,ink);rect(0,549,W,200,ink);rect(0,553,W,36,'#674435');
    rect(0,250,W,19,'#12263a');
    for(let i=0;i<85;i++){const x=rand()*W,y=rand()*530;line(x,y,x-4,y+rand()*65,2,'#ffffff28');}
  }
  function lantern(x,y,k){
    c.save();c.translate(x,y);c.scale(k,k);
    glow(0,-52,244);rect(-30,-99,60,91,'#f09e42');rect(-22,-93,44,79,'#ffe799');
    rect(-45,-18,90,17,ink);rect(-42,-109,84,14,ink);rect(-23,-124,46,19,ink);
    for(const a of [-33,33])rect(a,-95,7,90,ink);
    c.strokeStyle=ink;c.lineWidth=5;c.beginPath();c.arc(0,-101,43,Math.PI,Math.PI*2);c.stroke();
    poly([-13,-24,-15,-48,0,-76,13,-43,9,-24],'#fffdf2');c.restore();
  }
  if(cabin)lantern(number%2?470:809,557,1.86);
  if(pier)lantern(386,546,.73);
  if(/林禾|人影|女孩|背影|守灯人/.test(prompt) && !ship){
    const x=cabin?(number%2?945:341):pine?600:193,y=cabin?839:665,k=cabin?2.7:pine?.74:1.1;
    c.save();c.translate(x,y);c.scale(k,k);
    line(-18,-83,-29,0,18,ink);line(17,-83,33,-2,17,ink);
    poly([-29,-164,18,-168,41,-144,51,-57,-62,-55,-37,-143],'#a94736');
    poly([-29,-164,-15,-106,-19,-55,-62,-55,-37,-143],'#642f35');
    disc(0,-190,34,ink);poly([-32,-192,-47,-140,15,-156,26,-203],ink);
    poly([20,-163,45,-151,30,-144,-31,-151,-41,-164],gold);
    c.restore();
  }
  const shade=c.createRadialGradient(640,340,170,640,340,800);
  shade.addColorStop(0,'#02081800');shade.addColorStop(1,'#02081888');rect(0,0,W,H,shade);
  for(let j=0;j<16000;j++)rect(rand()*W,rand()*H,1.4,1.4,'#ffffff0e');
}


const STORY = "天快黑时，林禾回到了白礁岛。远处，海边那座废弃的灯塔只剩下一圈暗红色的铁栏杆，像一枚生锈的戒指。\n码头边，一条小船拴在木桩上。顾川蹲在船头，正把一盏旧煤油灯擦得发亮。他问林禾，还记不记得从前的暗号。\n潮水慢慢漫上石阶。林禾沿着山坡跑向灯塔，外套的下摆被风吹了起来。她数过，第七十二级台阶上长着一棵小松树。\n塔顶的玻璃窗碎了一角。林禾擦去窗上的盐霜，捧起顾川递来的煤油灯。火苗在两只手掌之间颤了一下，站稳了。\n她把灯举到窗前，用掌心遮住灯光又松开。一下，两下，第三下要长一些。小时候父亲教过她，这是回家的意思。\n海面上很久没有动静。就在林禾准备放下灯的时候，远处一艘渔船亮了起来。两短一长。她贴着玻璃，笑出了声。";
const keys = ['characters','scenes','script','review'];
let active = 0, model = '', busy = false;
const canvas = $('monitor');
const post = (route, data) => request('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
function feedback(text,error=false){
  $('progress').textContent=text;
  $('progress').classList.toggle('error',error);
}
function clearMovie(){
  for (const id of ['videoLink','recordLink']) {
    if($(id).hasAttribute('href')) URL.revokeObjectURL($(id).href);
    $(id).removeAttribute('href');$(id).hidden=true;
  }
  $('movie').pause();$('movie').removeAttribute('src');$('movie').hidden=true;canvas.hidden=false;
}
function changed(unconfirm=true){
  if(!jobClock&&unconfirm)$('report').textContent='';
  $('continuity').hidden=true;
  clearMovie();dirty();
  if(unconfirm)$('confirmed').checked=false;
  feedback('内容已更改，请检查素材与脚本后重新合成。');
}
function scriptData(){
  return {castRefs,videoStyle:$('videoStyle').value,...Object.fromEntries(keys.map(k=>[k,$(k).value])),model,confirmed:$('confirmed').checked};
}
function syncStatus(s){
  const missing = [];
  if(!s.image || s.image.input!==s.prompt)missing.push('缺画面');
  if(!s.audio || s.audio.input!==s.narration)missing.push('缺声音');
  s.status=missing.join('、') || '素材齐全';
  return !missing.length;
}
function resetStudio(data={}){
  $('report').textContent='';
  if(!jobClock){
    $('showResult').hidden=$('meter').hidden=true;
    $('stage').textContent='等待制作';
    advise('');
  }
  active=0; model=data.model || '';
  castRefs=data.castRefs||[];
  $('videoStyle').value=data.videoStyle??($('videoStyle').value||videoStyleDefault);
  for(const k of keys)$(k).value=data[k]||'';
  $('confirmed').checked=data.confirmed===true;
  for(const s of shots){
    s.prompt ??= s.visual.slice(0,800);
    s.narration ??= s.source.slice(0,240);
    s.history ??=[];s.audio ??=null;s.image ??=null;syncStatus(s);
  }
  clearMovie();showShot();
  feedback(shots.length?'请核对脚本与分镜，可先制作一镜试听。':'请先建立分镜。');
}
function state(){
  const ready=shots.filter(syncStatus).length;
  $('countReady').textContent='素材齐全 '+ready+' / '+shots.length+' 镜';
  $('assetState').textContent=shots[active]?.status || '';
  $('method').textContent=model||'手工编辑';
}
let previewEpoch=0;
function showShot(){
  previewEpoch++;
  showGuide();refreshWan();
  state();
  const s=shots[active];
  $('strip').replaceChildren();
  shots.forEach((item,i)=>{
    const b=document.createElement('button');
    b.setAttribute('aria-pressed',String(i===active));b.title=item.status;b.setAttribute('aria-label','选择第'+(i+1)+'镜');
    if(!item.image&&item.startFrame){
      const thumb=document.createElement('img');thumb.src=item.startFrame;thumb.alt='首帧';b.append(thumb);
    }else if(item.image){
      const img=document.createElement('img'),mode=motionOf(item);
      if(['photo','clip','rain','snow'].includes(mode))img.src=item.image.src;
      else{
        const frame=document.createElement('canvas');frame.width=160;frame.height=90;
        const g=frame.getContext('2d');g.scale(.125,.125);
        drawScene(g,{shot:item},.9);img.src=frame.toDataURL('image/jpeg',.87);
      }
      img.alt='';b.append(img);
    }
    b.append(String(i+1).padStart(2,'0')+' · '+item.duration+'s');
    b.onclick=()=>{active=i;$('movie').pause();$('movie').hidden=true;canvas.hidden=false;showShot();};
    $('strip').append(b);
  });
  $('current').textContent=s?'第 '+(active+1)+' 镜':'尚未建立分镜';
  $('quote').textContent=s?.source || '《两短一长》插画预览';
  $('listen').pause();$('listen').removeAttribute('src');$('listen').hidden=!s?.audio;
  if(s?.audio)$('listen').src=s.audio.src;
  for(const k of ['prompt','narration']){$(k).value=s?.[k]||'';$(k).disabled=!s;}
  for(const k of ['paint','dub','replaceAudio','replaceImg','prepare','fit','compose','saveFilm'])$(k).disabled=!s;
  for(const key of ['motion','chooseClip','previewShot'])$(key).disabled=!s;
  $('motion').disabled=!s||!!s.clip;
  $('motion').value=s?.motion||'auto';
  $('trim').hidden=!s?.clip;
  $('inPoint').value=s?.clip?.offset||0;
  const mode=s?motionOf(s):'';
  $('motionInfo').textContent=!s?'选择镜头后可预演动作，或导入 12 MB 内的短视频。':
    s.clip?'原片静音，按本镜时长截取。片段不足请提前入点或缩短本镜。重绘或换图可退出视频模式。':
    '当前 · '+$('motion').querySelector('[value="'+mode+'"]').textContent+'。动作场景会重新绘制，保留上传图片请选择原画慢推。';
  const epoch=previewEpoch;
  if(s?.startFrame&&!s.clip&&!s.image){
    const img=new Image();
    img.onload=()=>{if(epoch===previewEpoch)canvas.getContext('2d').drawImage(img,0,0,1280,720);};
    img.src=s.startFrame;
    $('motionInfo').textContent='首帧预览 · 生成视频后可在此检查实际画面。';
    return;
  }
  if(s && !['photo','rain','snow','clip'].includes(mode)){
    drawScene(canvas.getContext('2d'),{shot:s},.88);return;
  }
  if(s?.image){
    const img=new Image();img.onload=()=>{if(epoch===previewEpoch && shots[active]===s && s.image?.src===img.src)canvas.getContext('2d').drawImage(img,0,0,1280,720);};img.src=s.image.src;
  }else illustrate(canvas,s?.prompt || '黄昏 海 灯塔 林禾',active+1);
}
async function run(task){
  if(busy)return;
  busy=true;document.body.classList.add('working');document.querySelector('main').inert=true;
  try{await task();}
  catch(e){feedback(e.message,true);message(e.message,true);}
  finally{busy=false;document.querySelector('main').inert=false;document.body.classList.remove('working');}
}
function loadProject(project){
  $('title').value=project.title;$('source').value=project.sourceText;
  sourceSnapshot=project.sourceText;shots=project.shots;resetStudio(project);savedId=project.id;
  count();render();$('savedState').textContent='已加载本地记录';
  message('已从本地文件加载项目，原文与编辑结果已恢复。');
}
$('importBtn').onclick=()=>$('recordFile').click();
$('recordFile').onchange=()=>{
  const file=$('recordFile').files[0];$('recordFile').value='';
  if(!file || !replaceOK())return;
  run(async()=>{
    if(file.size>33554432)throw new Error('记录超过 32 MiB。');
    let data;
    try{data=JSON.parse(await file.text());}catch{throw new Error('记录不是有效的 JSON。');}
    const result=await post('projects',{...data,confirmed:false});
    $('fx').checked=data.video?.ambience!==false;
    loadProject(result);await refreshProjects();feedback(standalone?'记录已打开。请核对后再合成。':'已导入为新快照。请核对后再合成。');
  });
};
function replaceOK(){
  return !shots.length || !!savedId || confirm('替换未保存的分镜与素材？');
}
$('story').onclick=()=>{
  if(!replaceOK())return;
  $('title').value='两短一长';$('source').value=STORY;count();
  shots=[];sourceSnapshot='';savedId=null;resetStudio();render();
  $('savedState').textContent='尚未保存';message('已载入原创小说。可用本地模型生成草稿，或手工编写。');
};
$('ai').onclick=()=>run(async()=>{
  const text=$('source').value;
  if(!text.trim()||text.length>2000)throw new Error('AI 拆解需要 1 至 2000 字原文。');
  if(!replaceOK())return;
  message('本机 Qwen 正在逐段拆解，最长约 3 分钟…');feedback('生成角色、场景与脚本中…');
  const result=await post('script',{sourceText:text,limit:Number($('shotCount').value)});
  shots=result.shots;sourceSnapshot=text;resetStudio({...result,castRefs});render();dirty();
  reviewStory();
  message('已生成 '+shots.length+' 镜。请到剧本与素材区核对原文，改正不准确的内容。');
});
for(const k of keys)$(k).oninput=()=>changed();
$('confirmed').onchange=()=>changed(false);
for(const k of ['prompt','narration'])$(k).oninput=()=>{
  const s=shots[active];s[k]=$(k).value;changed();state();
  if(k==='prompt'&&!s.clip){
    const m=motionOf(s);
    $('motionInfo').textContent='当前 · '+$('motion').querySelector('[value="'+m+'"]').textContent+'。修改提示词后请重绘或替换素材。';
    if(!['photo','rain','snow'].includes(m))drawScene(canvas.getContext('2d'),{shot:s},.88);
    else if(!s.image)illustrate(canvas,s.prompt,active+1);
  }
};
$('saveFilm').onclick=()=>$('save').click();
function fileURL(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error('读取素材失败。'));reader.readAsDataURL(blob);
  });
}
async function imageAsset(s,file){
  if(!s.prompt.trim())throw new Error('请先填写画面提示词。');
  const frame=document.createElement('canvas');frame.width=1280;frame.height=720;
  if(file){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('请选择 JPEG、PNG 或 WebP。');
    const img=await createImageBitmap(file);
    const k=Math.max(1280/img.width,720/img.height);
    frame.getContext('2d').drawImage(img,(1280-img.width*k)/2,(720-img.height*k)/2,img.width*k,img.height*k);img.close();
  }else illustrate(frame,s.prompt,s.number);
  return frame.toDataURL('image/jpeg',.92);
}
// Normalize imported and synthesized audio to mono 16-bit PCM before saving.
async function wav(buffer){
  if(buffer.byteLength>12000000)throw new Error('声音文件超过 12 MB。');
  const offline=new OfflineAudioContext(1,1,22050);
  const audio=await offline.decodeAudioData(buffer);
  if(audio.duration>48 || audio.duration<.1)throw new Error('每镜声音长度须在 0.1 至 48 秒内。');
  const pcm=new ArrayBuffer(44+audio.length*2), view=new DataView(pcm);
  const word=(i,n)=>view.setUint16(i,n,true),dword=(i,n)=>view.setUint32(i,n,true);
  function tag(i,text){for(const ch of text)view.setUint8(i++,ch.charCodeAt(0));}
  tag(0,'RIFF');dword(4,pcm.byteLength-8);tag(8,'WAVEfmt ');dword(16,16);word(20,1);word(22,1);
  dword(24,22050);dword(28,44100);word(32,2);word(34,16);tag(36,'data');dword(40,audio.length*2);
  const channels=Array.from({length:audio.numberOfChannels},(_,j)=>audio.getChannelData(j));
  let peak=0;
  for(let i=0;i<audio.length;i++){
    let sample=0;for(const channel of channels)sample+=channel[i]/channels.length;
    peak=Math.max(peak,Math.abs(sample));view.setInt16(44+i*2,Math.round(Math.min(1,Math.max(-1,sample))*32767),true);
  }
  if(peak<.0005)throw new Error('录音无可听信号，请替换。');
  return fileURL(new Blob([pcm],{type:'audio/wav'}));
}
function bytes(src){
  return Uint8Array.from(atob(src.split(',')[1]),c=>c.charCodeAt(0)).buffer;
}
$('fit').onclick=()=>{
  const updated=[];
  for(const s of shots){
    if(!s.audio || s.audio.input!==s.narration)continue;
    const needed=Math.ceil((bytes(s.audio.src).byteLength-44)/44100+.35);
    if(needed>s.duration && needed<=60){s.duration=needed;updated.push(s.number);}
  }
  if(updated.length){changed();render();showShot();}
  feedback(updated.length?'已补足镜头 '+updated.join('、')+' 的时长，请重新确认。':'已有录音均能放入对应镜头。');
};
async function make(s,key,file){
  const img=key==='image',label='第'+s.number+'镜'+(img?'画面':'声音');
  const input=img?s.prompt:s.narration;
  function record(msg){
    s.history=[...s.history,(new Date().toISOString()+' '+label+' '+msg).slice(0,400)].slice(-20);
    syncStatus(s);changed(false);
  }
  try{
    if(!input.trim())throw new Error(img?'请填写提示词。':'请填写旁白或字幕。');
    if(file && file.size>12000000)throw new Error('请选择 12 MB 以内的素材。');
    const src=img?await imageAsset(s,file):await wav(file?await file.arrayBuffer():bytes((await post('speech',{text:input})).src));
    const origin=file?'本机导入 · '+file.name:img?'本地分层插画':(/Mac/.test(navigator.platform)?'macOS 中文语音':'Windows 中文语音');
    if(img){s.clip=null;if(file||s.image?.origin==='视频片段')s.motion=file?'photo':'auto';}
    s[key]={src,origin,input,created:new Date().toISOString()};record('成功 '+origin);
  }catch(e){
    const reason=e.name==='EncodingError'?'文件无法解码，请换用可播放的录音。':e.message;
    record('失败 '+reason);throw new Error(label+'失败。'+reason+' 已保留原素材，可单镜重试。');
  }finally{showShot();}
}
for(const [kind,button,replace,input] of [['image','paint','replaceImg','imageFile'],['audio','dub','replaceAudio','audioFile']]){
  const single=file=>run(async()=>{
    projectData();feedback('正在制作第 '+(active+1)+' 镜…');
    await make(shots[active],kind,file);feedback('第 '+(active+1)+' 镜已更新，请检查后保存。');
  });
  $(button).onclick=()=>single();
  $(replace).onclick=()=>$(input).click();
  $(input).onchange=()=>{const file=$(input).files[0];$(input).value='';if(file)single(file);};
}
$('prepare').onclick=()=>run(async()=>{
  projectData();
  for(const s of shots){
    active=s.number-1;
    for(const [key,input] of [['image',s.prompt],['audio',s.narration]]){
      if(standalone && key==='audio')continue;
      if(!s[key] || s[key].input!==input){
        feedback('正在补齐第 '+s.number+' / '+shots.length+' 镜…');
        await make(s,key);
      }
    }
  }
  if(standalone)return feedback('画面已补齐，请逐镜检查录音。');
  feedback('素材已齐全。核对脚本后可合成，录音长于镜头时会提示调整时长。');
});


function downloadLink(id,blob,name){
  $(id).href=URL.createObjectURL(blob);$(id).download=name;$(id).hidden=false;
}

function motionOf(s){
  if(s.clip)return 'clip';
  if(s.motion&&s.motion!=='auto')return s.motion;
  const p=s.prompt||'';
  if(/下雪|飘雪|大雪|雪花/.test(p))return 'snow';
  if(/风雨|雨夜|下雨|大雨|小雨|雨中/.test(p))return 'rain';
  if(s.image&&s.image.origin!=='本地分层插画')return 'photo';
  if(/渔船|帆船|航行|出海/.test(p))return 'sail';
  if(/窗前|灯光暗号|遮光/.test(p))return 'signal';
  if(/窗边|捧.*灯|火苗/.test(p))return 'lamp';
  if(/石阶|灯塔|白礁/.test(p)&&/奔|跑|登山|石阶/.test(p))return 'run';
  if(/码头|船头|木桩/.test(p))return 'pier';
  if(/回到海边|沿海|海岸.*走/.test(p))return 'walk';
  return 'photo';
}
const clamp=x=>Math.max(0,Math.min(1,x));
function smooth(x){x=clamp(x);return x*x*(3-2*x);}
function pulses(t){
  const flash=(a,b)=>smooth((t-a)*10)*smooth((b-t)*10);
  return flash(.68,1.23)+flash(1.6,2.15)+flash(2.6,4.45);
}
// Pose and camera depend on the local shot clock; previews use the same renderer.
const coats=new WeakMap();
function coatColor(role){
  if(coats.has(role))return coats.get(role);
  const ref=new Image();
  const result={ready:false};
  coats.set(role,result);
  ref.onload=()=>{
    const c=document.createElement('canvas');c.width=c.height=48;
    const g=c.getContext('2d');g.drawImage(ref,0,0,48,48);
    const a=g.getImageData(10,35,28,11).data, bins=new Map();
    for(let i=0;i<a.length;i+=4){
      const r=a[i],g=a[i+1],b=a[i+2],l=(r+2*g+b)/4;
      if(l<16||l>221||(r>b+25&&g>b+8&&r>g&&l>100))continue;
      const k=[r>>5,g>>5,b>>5].join('/');
      const v=bins.get(k)||[0,0,0,0];
      v[0]++;v[1]+=r-l;v[2]+=g-l;v[3]+=b-l;bins.set(k,v);
    }
    const best=[...bins.values()].sort((a,b)=>b[0]-a[0])[0];
    if(best&&best[0]>=24){result.rgb=best.slice(1).map(x=>x/best[0]);result.ready=true;}
  };
  ref.src=role.src;
  return result;
}
// Keep skin and highlights. Only pull the chroma of mid-body midtones
// towards the dominant coat swatch. Luminance and pose stay model-driven.
function drawConsistent(c,cut){
  const role=castFor(cut.shot),video=cut.video;
  if(cut.shot.clip.wan?.tracking||!role||cut.shot.insert||!cut.shot.clip.wan||model!==autoModel)return drawClip(video,c);
  const swatch=coatColor(role);
  if(!swatch.ready)return drawClip(video,c);
  if(!cut.grade){
    const a=document.createElement('canvas');a.width=video.videoWidth;a.height=video.videoHeight;
    cut.grade=a.getContext('2d',{willReadFrequently:true});
  }
  const g=cut.grade,w=g.canvas.width,h=g.canvas.height;
  if(cut.gradedTime!==video.currentTime){
    cut.gradedTime=video.currentTime;
    g.drawImage(video,0,0,w,h);
    const im=g.getImageData(0,0,w,h),a=im.data;
    const stride=wideAction(cut.shot),center=stride?.52:.78;
    for(let y=Math.floor(h*.26);y<h;y++)for(let x=Math.floor(w*.18);x<w*.82;x++){
      const i=4*(y*w+x),r=a[i],green=a[i+1],b=a[i+2],l=(r+green*2+b)/4;
      if(l>175||l<14||(r>green&&green>b&&r-b>17))continue;
      const dx=(x/w-.5)/(stride?.26:.32),dy=(y/h-center)/(stride?.25:.42);
      const weight=Math.min(1,Math.max(0,2*(1-dx*dx-dy*dy)))*Math.min(1,(175-l)/65);
      for(let j=0;j<3;j++)a[i+j]+=weight*.78*(l+swatch.rgb[j]-a[i+j]);
    }
    g.putImageData(im,0,0);
  }
  const k=Math.max(1280/w,720/h);
  c.drawImage(g.canvas,(1280-w*k)/2,(720-h*k)/2,w*k,h*k);
}

function drawScene(c,cut,t){
  const s=cut.shot,m=motionOf(s),u=clamp(t/s.duration),{sin,cos,PI}=Math;
  if(m==='clip'){drawConsistent(c,cut);return;}
  if(['photo','rain','snow'].includes(m)){
    const z=.087*smooth(u);c.drawImage(cut.img,-640*z,-290*z,1280*(1+z),720*(1+z));
    if(m==='photo')return;
    const rain=m==='rain';
    c.save();
    c.fillStyle=rain?'#0e284738':'#dcefff17';c.fillRect(0,0,1280,720);
    for(let i=0;i<370;i++){
      const f=.25+(i*137%271)/320;
      const y=(i*289.31+t*(rain?1240:95)*f)%824-60;
      const x=((i*198.7+14400+(rain?-t*348*f:t*31+sin(t*1.4+i)*55*f))%1440+1440)%1440-80;
      c.globalAlpha=f*.67;
      if(rain)line(x,y,x-12*f,y+43*f,1.6*f,'#c4edff');
      else oval(x,y,3*f,3*f,'#fffef4');
    }
    c.restore();return;
  }
  const walk=m==='walk',run=m==='run',pier=m==='pier',sail=m==='sail',signal=m==='signal',room=signal||m==='lamp';
  const ink='#071426',navy='#14283e',gold='#ffbc55',white='#fff8d7';
  function box(x,y,w,h,col){c.fillStyle=col;c.fillRect(x,y,w,h);}
  function oval(x,y,w,h,col,r=0){c.beginPath();c.ellipse(x,y,w,h,r,0,2*PI);c.fillStyle=col;c.fill();}
  function path(d,col){c.fillStyle=col;c.fill(new Path2D(d));}
  function stroke(d,w,col){c.lineWidth=w;c.strokeStyle=col;c.stroke(new Path2D(d));}
  function line(x,y,a,b,w,col){c.beginPath();c.moveTo(x,y);c.lineTo(a,b);c.lineWidth=w;c.strokeStyle=col;c.stroke();}
  function layer(x,y,k,r,fn){c.save();c.translate(x,y);c.rotate(r);c.scale(k,k);fn();c.restore();}
  function wash(y,b,...colors){const g=c.createLinearGradient(0,y,0,b);colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));return g;}
  function glow(x,y,r,col,a=1){
    c.save();c.globalAlpha=clamp(a);c.globalCompositeOperation='screen';
    const g=c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,col);g.addColorStop(.28,col+'80');g.addColorStop(1,col+'00');
    box(x-r,y-r,r*2,r*2,g);c.restore();
  }
  function rand(i){const z=sin(i*71.821+17.83)*43748;return z-Math.floor(z);}
  c.save();c.lineCap='round';c.lineJoin='round';
  const sx=sail?329:pier?787:920,sy=walk?309:146;
  const drift=(run?135:room?23:85)*u;
  if(!cut.sky){
    const dest=c;cut.sky=document.createElement('canvas');cut.sky.width=1440;cut.sky.height=450;
    c=cut.sky.getContext('2d');
    box(0,0,1440,450,walk?wash(0,450,'#283960','#88547b','#fc9064','#fff1ab'):wash(0,450,'#060f2c','#103663','#30698d','#8dc8ca'));
    for(let i=0;i<750;i++)oval(rand(i)*1440,rand(i+573)*350,.3+rand(i+981)*1.15,.87,'#deffff80');
    glow(sx,sy,281,walk?'#ff762e':'#54b7ee',.76);oval(sx,sy,walk?65:37,walk?65:37,white);
    for(let j=0;j<4;j++){
      c.beginPath();c.moveTo(0,458);
      for(let x=0;x<=1440;x+=4){
        const y=355+j*25-(50+32*sin(x/120+j*2)+19*cos(x/44+j*5)+8*sin(x/13)+rand(x+j)*10)*(.25+Math.abs(x-705)/660);
        c.lineTo(x,y);
      }
      c.lineTo(1440,458);c.fillStyle=(walk?['#c77774','#a65e77','#744765','#382e4d']:['#5691a5','#40738e','#2a526e','#17394e'])[j];c.fill();
    }
    for(let i=0;i<140;i++){
      const x=rand(i)*1440;if(x<540||x>1050)box(x,420+rand(i+100)*14,1+rand(i+10)*4,2,i%3?'#ffda88':'#8fdbe6');
    }
    c=dest;
  }
  c.drawImage(cut.sky,-drift,0);
  for(let i=0;i<37;i++){
    const x=(rand(i)*1930+11*t*(1+i%3))%1930-300;
    oval(x,40+rand(i+200)*268,40+rand(i+91)*231,1+rand(i+88)*8,walk?'#ffe1b728':'#abdcff14',-.035);
  }
  if(!room&&!sail)for(let i=0;i<7;i++){
    const dy=sin(t*6+i*1.7)*(9+i);
    layer(34+175*t+i*57,155-9*t+sin(i*1.7+t)*32+i*7,.5+i*.13,cos(t+i)*.12,()=>stroke('M-19 '+dy+' Q-6 -5 0 2 Q7 -5 19 '+dy,2.4,ink));
  }
  box(0,445,1280,280,walk?wash(445,720,'#cf7c6e','#663e65','#102239'):wash(445,720,'#33748f','#113d5b','#03142b'));
  for(let i=0;i<550;i++){
    const f=(i/550+.048*t)%1,x=rand(i)*1380-65+sin(i+t*1.8)*18,y=445+f*f*282;
    line(x,y,x+5+f*(27+rand(i+681)*91),y+f*4*cos(t*2+i),.7+f*2,i%3?'#061c3548':'#caf0ff47');
  }
  function reflections(x,y,w,a){
    for(let i=0;i<140;i++){
      const f=(i/140+t*.061)%1;
      c.globalAlpha=a*(1-f)*(.55+.45*sin(t*4+i*2.8));
      box(x+(rand(i)-.5)*w*(.25+f)+sin(t*2+i)*15,y+f*f*(720-y),6+rand(i+41)*(12+f*45),1+f*3,gold);
    }
    c.globalAlpha=1;
  }
  reflections(sx-drift,445,344,walk?1:.48);
  if(run||walk)layer(-u*(run?196:122),run?65*u:0,1,0,()=>{
    path('M428 496L652 418L828 357L937 320L1132 327L1520 203V528Z',navy);
    layer(1048,339,run?.79:.87,0,()=>{
      path('M-54 0L-24 -238H24L54 0Z',wash(-238,0,'#ffdeae','#bb9897'));
      path('M-31 -191H31L36 -153H-36Z M-43 -98H43L47 -59H-47Z','#ab4437');
      path('M-54 0L-24 -238H5L16 0Z','#132745c7');
      for(let i=0;i<3;i++)box(-4,-212+i*77,10,17,ink);
      box(-46,-251,92,15,ink);box(-30,-301,60,50,ink);
      for(let i=0;i<3;i++)box(-24+i*17,-293,13,33,walk?'#574257':'#98b3bc');
      path('M-44 -301L0 -334L44 -301Z',ink);line(0,-360,0,-330,3,ink);
      for(let j=-48;j<=48;j+=12)line(j,-269,j,-247,2,ink);
      box(-52,-270,104,3,ink);box(-55,-251,110,6,ink);
    });
    for(let i=0;i<112;i++)oval(610+rand(i)*905,453+rand(i+8)*57,14+rand(i+80)*61,19,ink,-rand(i)*.55);
  });
  if(sail||pier){
    const x=sail?1050-390*u:902+42*sin(t*.7),y=(sail?509+45*u:512)+9*sin(t*2.65),k=sail?.65+.44*u:1.28;
    const light=sail?pulses(t/Math.min(1,s.duration/5)):0;
    layer(x,y,k,.051*sin(t*1.9),()=>{
      path('M-222 -93Q-30 -55 203 -93L138 -12Q0 8 -161 -7Z',ink);
      stroke('M-217 -85Q-30 -46 196 -86',7,'#c35a44');
      stroke('M-204 -70Q-30 -34 184 -72',2,'#e6b777');
      for(let i=-3;i<=3;i++){oval(i*41,-41,10,11,'#224259');oval(i*41,-41,7,8,ink);}
      box(-88,-144,149,72,navy);box(-103,-151,185,12,ink);
      for(let i=0;i<4;i++)box(-77+i*34,-133,26,39,light>.2?'#ffda70':'#497081');
      line(3,-283,3,-153,6,ink);stroke('M-174 -84Q-71 -121 3 -262Q91 -132 165 -89',2.6,ink);
      for(let j=0;j<3;j++)line(98+j*25,-113,98+j*25,-79,2,ink);
      line(98,-113,148,-113,2,ink);
      path('M6 -279 Q32 '+(-266+sin(t*7)*16)+' 71 '+(-265+cos(t*8)*9)+' L6 -247Z','#cc493a');
      glow(-12,-116,222,'#ffad32',light);glow(-12,-116,74,'#ffe49b',light);
    });
    reflections(x-12*k,y+7,223,light);
    for(let i=0;i<45;i++){
      const f=(rand(i)+t*.43)%1;
      oval(x+(i%2?1:-1)*(88+f*168)*k,y+rand(i+52)*22,23*f*k,1.7,'#c7effd75');
    }
  }
  function lamp(x,y,k,light){
    layer(x,y,k,.04*sin(3*t),()=>{
      stroke('M-42 -51C-64 -180 64 -180 42 -51',6,ink);
      path('M-48 -66L-31 -91L-28 -107H28L31 -91L48 -66Z',ink);
      box(-50,-71,100,9,'#ae6c42');
      path('M-28 -62Q-52 27 -24 45L24 45Q52 27 28 -62Z',wash(-62,45,'#c4783a','#fff0a1','#d3762d'));
      box(-41,42,82,10,ink);box(-47,53,94,15,ink);
      for(const i of [-1,1])line(38*i,-64,38*i,46,8,ink);
      glow(0,-7,174,'#ff8016',.45*light);
      const v=sin(t*16)*5+sin(t*27)*3;
      path('M0 29Q-20 23 -11 -3Q-3 -17 '+v+' '+(-47+v)+' C10 -18 27 28 0 29Z',white);
      stroke('M-22 -53Q-30 -18 -26 6',3,'#fff7ddd9');glow(0,-6,85,'#ffca65',.62*light);
      if(light<.92)box(-36,-62,72,104,'rgba(27,20,19,'+(.94-light)+')');
    });
  }
  if(pier)layer(-116*u,0,1,0,()=>{
    for(let j=0;j<12;j++)box(0,477+j*25,682+j*27,23,j%2?'#4c3940':'#664842');
    for(const x of [90,580,715]){
      box(x,378+x*.09,42,300,ink);oval(x+21,378+x*.09,21,8,'#916558');
      for(let i=0;i<4;i++)box(x-3,400+x*.09+6*i,48,4,'#907055');
    }
    stroke('M110 408Q360 '+(555+sin(t)*8)+' 600 466',7,ink);
    layer(355,496,1.49,0,()=>{
      path('M-105 51L-106 -54Q-94 -121 -29 -112L6 -18Q55 -61 58 -22L26 56Z',navy);
      oval(-44,-137,28,34,'#b2765d',-.25);
      path('M-23 -142L-11 -126L-20 -125Z','#b2765d');
      stroke('M-33 -137L-25 -136',2,ink);
      stroke('M-29 -116L-23 -117',1.5,'#672b2d');
      path('M-78 -133Q-81 -187 -30 -175L-3 -144L-43 -148L-59 -114Z',ink);
      stroke('M-76 -149L-12 -155L4 -149',6,'#48728a');
      line(-51,-92,7,-45,24,'#28516b');lamp(74,-27,.67,1);
      const wipe=sin(t*5.4);
      line(7,-45,63,-22+wipe*18,17,navy);oval(65,-22+wipe*18,18,13,'#e5c5a0',wipe*.45);
    });
  });

  function figure(x,y,k,phase){
    layer(x,y,k,room?-.035*sin(t*1.7):run?.19:.045,()=>{
      const wind=sin(6*t)+.5*sin(t*11);
      function arm(sign){
        const a=sign*sin(phase)*(run?.94:.49),ex=39*sin(a),ey=-66+39*cos(a),b=a+(run?1.42:.38);
        line(0,-67,ex,ey,19,sign<0?'#642330':'#b54438');
        line(ex,ey,ex+36*sin(b),ey+36*cos(b),15,sign<0?'#702c37':'#d05640');
        oval(ex+41*sin(b),ey+41*cos(b),6.8,10,ink,-b);
      }
      if(!room)arm(-1);
      path('M-15 -81Q10 -87 18 -72L23 -40Q20 -20 33 21Q-11 31 '+(-49+wind*4)+' 16L-20 -35Z',wash(-90,20,'#ee7047','#ad3331','#5f2432'));
      path('M-15 -72Q-18 -21 -43 16L-7 22L-1 -65Z','#521e31aa');
      stroke('M14 -75L18 -25L26 17',1.3,'#ffb463');
      for(let i=0;i<3;i++)oval(13,-54+i*15,1.6,1.6,gold);
      if(!room)arm(1);
      layer(3,-84+sin(t*2)*1.3,1,room?-.08+.15*cos(t*.86):.035*cos(phase),()=>{
        box(-10,-19,17,24,'#b76d56');
        path('M-18 -37Q-12 -59 11 -50Q23 -49 20 -32L25 -24L21 -23Q21 -9 13 -10L-4 -13Z',wash(-52,-8,'#a75749','#f3aa77','#ffc189'));
        path('M-22 -27Q-27 -64 7 -58Q22 -56 24 -39Q15 -38 8 -48Q10 -34 -2 -26L-5 -14L-18 -8Z',ink);
        for(let i=0;i<5;i++){
          const dy=sin(t*5+i)*5;
          path('M-11 -51Q-30 -43 -37 '+(-25+dy)+' Q-47 '+(-12+dy)+' '+(-68+i*8)+' '+(-19+dy+i*4)+' Q-28 6 -5 -22Z',i%2?'#101a2c':ink);
        }
        stroke('M-21 -40Q-9 -68 15 -52',1.2,'#ea8858');
        stroke('M9 -36Q13 -38 18 -35',1.2,'#52282a');
        if((t+.34)%3.6>.13){oval(15.5,-31.6,1.65,2.35,ink);oval(16,-32.4,.6,.6,white);}
        stroke('M11 -32Q14 -34 18 -33',1.2,'#43212a');
        stroke('M16 -18L20 -18.5',1,'#913939');
        oval(-3,-25,3,4,'#d58a65');oval(-3,-20,1.4,1.4,gold);
      });
      for(let j=0;j<2;j++){
        c.beginPath();const length=j?85:112;
        for(let i=0;i<=length;i+=2)c.lineTo(-9-i,-80+i*.08+i*.113*sin(i*.069-7*t+j)+j*3);
        for(let i=length;i>=0;i-=2)c.lineTo(-9-i,-71+i*.07+i*.113*sin(i*.069-7*t+j)+j*3);
        c.fillStyle=j?'#e48832':'#ffc655';c.fill();
      }
      path('M-26 -86Q-9 -78 13 -91L20 -79L-8 -69Z','#ffca59');
    });
  }
  if(run||walk){
    const rate=run?3.28:1.86,step=run?77:56,rise=run?17:0;
    const distance=t*rate,base=run?567:561,k=run?1.38:1.06;
    const x=(run?334:198)+(run?350:576)*smooth(u),scroll=distance*step*k-x;
    if(run){
      const first=Math.floor(scroll/(step*k))-1;
      for(let j=first;j<first+17;j++){
        const xx=(j-.45)*step*k-scroll,yy=base+(distance-j)*rise*k;
        box(xx,yy,step*k+1,750,ink);box(xx,yy,step*k+1,11,'#49667a');
        box(xx,yy,step*k,3,'#afd1c9');
        for(let i=0;i<6;i++)box(xx+rand(i+j*7)*70,yy+13+rand(j+i)*36,29,3,'#112839');
      }
    }else{
      box(0,base,1280,195,ink);
      for(let i=0;i<55;i++)oval(((i*87-scroll*.79+50000)%1500)-100,base+8,65,9+rand(i)*9,ink);
    }
    // Foot plants in world space. Solve each knee from hip and ankle separation.
    const hip=base+(-99-(run?10:4)*sin(distance*PI)**2)*k;
    for(let side=0;side<2;side++){
      const n=Math.floor((distance-side+.36)/2)*2+side;
      const f=clamp((distance-n-.36)/1.28),advance=n+2*smooth(f);
      const fx=x+(advance-distance)*step*k,fy=base+((distance-advance)*rise-(run?39:16)*sin(f*PI)-8)*k;
      const dx=fx-x,dy=fy-hip,len=Math.max(1,Math.hypot(dx,dy));
      const bend=Math.sqrt(Math.max(0,(54*k)**2-len*len*.25));
      const kx=x+dx*.5+dy*bend/len,ky=hip+dy*.5-dx*bend/len;
      const cloth=side?'#263957':'#10192b';
      line(x,hip,kx,ky,21*k,cloth);line(kx,ky,fx,fy,16*k,cloth);
      line(fx-4*k,fy,fx+14*k,fy+2*k,12*k,'#341f28');
      line(fx-7*k,fy+6*k,fx+18*k,fy+7*k,3*k,'#a97050');
    }
    figure(x,hip,k,distance*PI+.55);
    for(let j=0;j<24;j++){
      const xx=(j*137-scroll*1.75+80000)%1530-130;
      for(let n=0;n<5;n++)stroke('M'+xx+' 733q'+(n*4-17)+' -42 '+(sin(t*3+j)*17+n*10-28)+' '+(-35-rand(j)*57-n*7),3,'#071421');
    }
  }
  if(room){
    const p=signal?pulses(t/Math.min(1,s.duration/5)):1;
    for(const x of [0,206,1022,1216])box(x,0,x===0?151:40,720,ink);
    box(0,0,1280,45,ink);box(0,533,1280,190,ink);box(0,532,1280,12,'#885548');
    for(let i=0;i<96;i++){
      const x=rand(i)*1230,y=(rand(i+1)*620+t*(20+rand(i)*85))%600-60;
      line(x,y,x-1,y+rand(i+2)*23,1.3,'#b7eff958');
    }
    const lift=signal?1:smooth(t/2.35);
    const x=692+sin(t*1.7)*9+(signal?29:0),y=395-74*lift+sin(t*2.9)*4;
    const hx=signal?338:292+u*36;
    figure(hx,783,4.22,0);
    line(hx+28,487,hx+171,548,77,'#822c31');
    line(hx+171,548,x-82,y+137,65,'#ba4131');
    oval(x-35,y+137,83,25,'#eb9969',-.08);
    const burn=Math.max(p,smooth((t-4.5)/1.2)*.36);
    lamp(x,y,1.97,burn);glow(x,y,330,'#ff942f',.17+.35*burn);
    if(signal){
      const release=smooth((t-4.48)/1.08),reach=p+release;
      const handX=x-19-reach*164,handY=y+53+reach*157+release*72;
      line(hx+28,517,handX-103,handY+99,74,'#862d2c');
      line(handX-103,handY+99,handX,handY,39,'#743728');
      layer(handX,handY,1,-.14-p*.46,()=>{
        oval(0,-29,52,78,'#502a2a');
        for(let j=0;j<4;j++){
          const xx=j*23-34;
          line(xx,-53,xx+12,-140-18*sin(j*.95),21,'#502a2a');
          line(xx+21,-132,xx+21,-139-18*sin(j*.95),2,'#f8aa62');
        }
        line(24,-15,85,-85,24,'#502a2a');
      });
    }
  }
  for(let i=0;i<60;i++){
    const x=(rand(i)*1450+t*(22+rand(i)*48))%1450-65;
    const y=(rand(i+193)*770+22*sin(i+t*1.4)+t*11)%770;
    oval(x,y,.9+rand(i)*2.3,1.1,room?'#ffcd7655':'#dbf5ff65',sin(t+i));
  }
  const shade=c.createRadialGradient(640,330,235,640,330,776);
  shade.addColorStop(0,'#03071900');shade.addColorStop(1,'#02071791');box(0,0,1280,720,shade);
  c.restore();
}


// Non-musical surf, room wind and contact sounds mixed under the voice.
function ambience(ctx,output,cuts,zero,total){
  const sr=ctx.sampleRate;
  const noise=ctx.createBuffer(1,sr*3,sr),samples=noise.getChannelData(0);
  let seed=1;
  for(let i=0;i<samples.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;samples[i]=seed/2147483648-1;}
  function sound(a,b,freq,peak,attack,wave=false){
    const src=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();
    src.buffer=noise;src.loop=true;filter.type='lowpass';filter.frequency.value=freq;filter.Q.value=.4;
    src.connect(filter).connect(gain).connect(output);
    gain.gain.setValueAtTime(0,zero+a);
    gain.gain.linearRampToValueAtTime(peak,zero+a+attack);
    if(wave)gain.gain.linearRampToValueAtTime(peak*.6,zero+(a+b)*.5);
    gain.gain.linearRampToValueAtTime(0,zero+b);
    src.start(zero+a,a%2.99);src.stop(zero+b);
  }
  for(const cut of cuts){
    let m=motionOf(cut.shot);
    const end=cut.start+cut.shot.duration;
    if(m==='clip'&&cut.shot.clip.wan){
      const text=cut.shot.prompt;
      if(/奔跑|跑上|冲向/.test(text))m='run';
      else if(/行走|漫步/.test(text))m='walk';
      else if(/窗边|窗前|室内/.test(text))m='lamp';
      else if(/渔船|海岸|码头|海面/.test(text))m='sail';
    }
    if(m==='photo'||m==='clip'||m==='snow')continue;
    if(m==='rain'){sound(cut.start,end,3500,.04,.22,true);continue;}
    const indoor=m==='lamp'||m==='signal';
    for(let t=cut.start;t<end-.5;t+=2.66){
      const b=Math.min(total,end+.35,t+3.8);
      sound(t,b,indoor?410:1240,indoor?.032:.056,Math.min(1.2,(b-t)*.35),true);
    }
    if(m==='walk'||m==='run'){
      const speed=m==='walk'?1.86:3.28;
      for(let a=cut.start+.05;a<end-.16;a+=1/speed){
        sound(a,a+.14,250,.21,.009);sound(a,a+.066,2300,.05,.004);
      }
    }
  }
}
async function openClip(clip){
  const v=document.createElement('video');v.preload='auto';v.muted=true;v.playsInline=true;
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>fail(),12000);
    function fail(){clearTimeout(timer);reject(new Error('视频无法读取，请换用 H.264 MP4 或 WebM。'));}
    v.onerror=fail;
    v.onloadedmetadata=()=>{
      if(!v.videoWidth||!Number.isFinite(v.duration)||clip.offset>=v.duration-.05)return fail();
      if(clip.offset>0)v.currentTime=clip.offset;
    };
    v.oncanplay=()=>{if(v.seeking)return;clearTimeout(timer);resolve();};
    v.src=clip.src;
  });
  return v;
}
// Only the local service can reach the local video model. A shot never falls back silently.
let castRefs=[];
const castFor=s=>castRefs.find(role=>role.id===s?.castId);
function guideMode(s){
  return s?.startFrame?(castFor(s)?'首帧＋角色图':'首帧'):castFor(s)?'角色图':'';
}
function invalidateGuide(s){
  if(s?.clip?.wan)s.clip.wan.guidance='已修改';
}
function showGuide(){
  $('castReview').hidden=!castRefs.length;
  $('continuity').hidden=true;
  const s=shots[active],role=castFor(s);
  const select=$('castChoice');
  select.replaceChildren(new Option('不绑定角色',''));
  for(const r of castRefs)select.add(new Option(r.name,r.id));
  select.value=s?.castId||'';
  for(const id of ['castChoice','newCast','firstPick','firstCapture'])$(id).disabled=!s;
  $('firstClear').disabled=!s?.startFrame;
  $('drawFrame').disabled=!s;
  $('drawRole').disabled=!role;
  $('roleInfo').hidden=!role;
  $('firstThumb').hidden=!s?.startFrame;
  if(s?.startFrame)$('firstThumb').src=s.startFrame;
  else $('firstThumb').removeAttribute('src');
  $('firstPick').textContent=s?.startFrame?'更换首帧':'导入首帧';
  $('castThumb').hidden=!role;
  if(role){
    $('castThumb').src=role.src;
    $('castLook').value=role.look;
    $('castName').value=role.name;
    const boxes=shots.map((q,i)=>{
      const label=document.createElement('label'),box=document.createElement('input');
      box.type='checkbox';box.checked=q.castId===role.id;box.disabled=q===s;
      label.title=castFor(q)?.name||'未绑定';
      box.onchange=()=>{
        if(box.checked&&q.castId&&!confirm('将第 '+q.number+' 镜的角色替换为 '+role.name+'？')){
          box.checked=false;return;
        }
        q.castId=box.checked?role.id:'';invalidateGuide(q);changed();showGuide();
      };
      label.append(box,document.createTextNode(String(i+1).padStart(2,'0')));
      return label;
    });
    $('castShots').replaceChildren(...boxes);
  }else $('castThumb').removeAttribute('src');
  const mode=guideMode(s);
  $('stability').disabled=!s?.startFrame;
  $('useMotion').checked=false;
  updateMotionToggle();
  $('guideMode').textContent=mode?'图生视频 · '+mode:'文生视频';
  $('wanOne').textContent=mode?'按图生成本镜':'生成本镜';
}
function updateMotionToggle(){
  const s=shots[active];
  $('useMotion').disabled=!s?.startFrame||!s?.clip||$('stability').value==='free';
  if($('useMotion').disabled)$('useMotion').checked=false;
  $('guideHint').textContent=s?.startFrame?'可先导入一段动作视频，再勾选引导。生成成功后会替换本镜视频，请先备份。':'设置首帧后可调节保持程度。';
}
$('stability').onchange=updateMotionToggle;
async function readStill(file,portrait){
  if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12000000)
    throw new Error('请使用不超过 12 MB 的 JPEG、PNG 或 WebP。');
  const img=await createImageBitmap(file);
  try{
    const frame=document.createElement('canvas');frame.width=960;frame.height=540;
    const ctx=frame.getContext('2d');
    ctx.fillStyle='#c6c9cd';ctx.fillRect(0,0,960,540);
    const k=(portrait?Math.min:Math.max)(960/img.width,540/img.height);
    ctx.drawImage(img,(960-img.width*k)/2,(540-img.height*k)/2,img.width*k,img.height*k);
    return frame.toDataURL('image/jpeg',.92);
  }finally{img.close();}
}
function updateGuide(s){
  invalidateGuide(s);changed();showGuide();refreshWan();
  feedback('参考条件已更新。已有视频仍保留，重新生成后生效。');
}
$('castChoice').onchange=()=>{
  const s=shots[active];s.castId=$('castChoice').value;updateGuide(s);
};
$('newCast').onclick=()=>$('castFile').click();
$('castFile').onchange=()=>{
  const file=$('castFile').files[0];$('castFile').value='';
  if(!file)return;
  run(async()=>{
    if(castRefs.length>=8)throw new Error('角色库已满，请先移除不用的角色。');
    const src=await readStill(file,true);
    const role={src,id:crypto.randomUUID(),name:file.name.replace(/\.[^.]+$/,'').trim().slice(0,36)||'角色'+(castRefs.length+1),look:''};
    castRefs.push(role);
    const s=shots[active];s.castId=role.id;updateGuide(s);
  });
};
$('castMatch').onclick=()=>{
  const role=castFor(shots[active]);
  const found=shots.filter(q=>!q.castId&&[q.prompt,q.visual,q.source].some(t=>t?.includes(role.name)));
  if(!found.length)return feedback('没有找到包含该名字且未绑定的镜头。代词或背影请手动勾选。');
  if(!confirm('为第 '+found.map(q=>q.number).join('、')+' 镜绑定 '+role.name+'？仅在对白中提名的镜头可稍后取消。'))return;
  for(const q of found){q.castId=role.id;invalidateGuide(q);}
  changed();showGuide();refreshWan();feedback('已关联 '+found.length+' 镜，请核对角色是否实际出场。');
};
$('castRemove').onclick=()=>{
  const role=castFor(shots[active]);
  if(!role||!confirm('从本项目移除 '+role.name+' 并解除所有关联？已有成片保留。'))return;
  for(const s of shots)if(s.castId===role.id){s.castId='';invalidateGuide(s);}
  castRefs=castRefs.filter(r=>r!==role);updateGuide(shots[active]);
};
for(const [id,key] of [['castName','name'],['castLook','look']]){
  $(id).oninput=()=>{
    const r=castFor(shots[active]);if(!r)return;
    r[key]=$(id).value.trim()||(key==='name'?'未命名角色':'');
    for(const s of shots)if(s.castId===r.id)invalidateGuide(s);
    $('castChoice').selectedOptions[0].textContent=r.name;
    changed();refreshWan();
  };
}
$('firstPick').onclick=()=>$('firstFile').click();
$('firstFile').onchange=()=>{
  const file=$('firstFile').files[0];$('firstFile').value='';
  if(file)run(async()=>{
    const s=shots[active];s.startFrame=await readStill(file,false);updateGuide(s);
  });
};
$('firstCapture').onclick=()=>run(async()=>{
  const s=shots[active],movie=$('movie');
  if(!movie.hidden&&movie.readyState>=2){
    const frame=document.createElement('canvas');frame.width=1280;frame.height=720;
    drawClip(movie,frame.getContext('2d'));s.startFrame=frame.toDataURL('image/jpeg',.92);
  }else{
    if(!s.image&&['photo','rain','snow'].includes(motionOf(s)))throw new Error('请先绘制或导入画面，再设为首帧。');
    s.startFrame=canvas.toDataURL('image/jpeg',.92);
  }
  updateGuide(s);
});
$('firstClear').onclick=()=>{const s=shots[active];s.startFrame='';updateGuide(s);};


const videoStyleDefault='精致二维赛璐璐动画，干净线条，平涂固有色，电影构图，柔和自然光，单个连续镜头，无字幕、无文字。';
let stopBatch=false;
function videoText(s){
  const descriptor=s.prompt.trim();
  const original=s.source.trim();
  const cast=$('characters').value.trim();
  const style=$('videoStyle').value.trim();
  const parts=[style,descriptor.slice(0,620)];
  const role=castFor(s);
  if(role)parts.push('保持参考图人物 '+role.name+' 的五官、发型和服饰。'+role.look);
  else if(!s.startFrame&&cast&&cast!=='待确认')parts.push('人物设定：'+cast.slice(0,180));
  if(!descriptor.includes(original))parts.push('原文情境：'+original.slice(0,220));
  return parts.filter(Boolean).join('\n').slice(0,1200);
}
function refreshWan(){
  if(standalone)return;
  const s=shots[active];
  $('wanOne').disabled=!s;
  $('wanBatch').disabled=!shots.length;
  $('wanPrompt').textContent=s?videoText(s):'先载入小说并建立分镜，也可直接从左侧原文开始。';
  $('wanDownload').hidden=!s?.clip;
  $('wanDownload').removeAttribute('href');
  if(s?.clip){
    $('wanDownload').href=s.clip.src;
    $('wanDownload').download='镜头'+s.number+(s.clip.src.startsWith('data:video/mp4')?'.mp4':'.webm');
  }
  const old=s?.clip?.wan;
  $('motionProof').hidden=!old?.sheet;
  if(old?.sheet){
    $('motionSheet').src=old.sheet;
    $('motionReport').textContent=old.tracking;
  }
  $('wanStatus').textContent=old?(old.engine==='fun5'?'Wan 2.2 Fun Control 5B':old.guidance?'Wan VACE':'Wan 2.1')+' · '+(old.profile==='draft'?'试片':'精细')+
    (old.castName?' · '+old.castName:'')+(old.motionGuide?' · 已用动作参考':'')+' · 种子 '+old.seed+
    (s.clip.input!==s.prompt||old.guidance==='已修改'?' · 本镜描述已变化，请按需重新生成。':''):'仅连接本机 ComfyUI。';
}
function wanMessage(value,error=false){
  if(jobClock&&!error&&!stopBatch)advise(value);
  $('wanStatus').textContent=value;
  feedback(value,error);
}
async function checkComfy(){
  const engine=$('modelChoice').value;
  const info=await post('video/check',{guided:!!guideMode(shots[active]),engine});
  if(engine!=='basic')return wanMessage($('modelChoice').selectedOptions[0].text+' · 人物分析与模型文件已就绪。');
  wanMessage('本机 ComfyUI 已连接 · '+info.port+(info.guided?' · Wan VACE 图生视频已就绪。':' · Wan 文生视频已就绪。'));
}
async function sampleGuide(s,profile){
  const video=await openClip(s.clip),frames=[],draft=profile==='draft',fps=draft?8:12;
  try{
    if(video.duration-s.clip.offset+.04<s.duration)throw new Error('动作参考视频不够长，请提前入点或缩短镜头。');
    const c=document.createElement('canvas'),ctx=c.getContext('2d',{alpha:false});
    c.width=draft?320:512;c.height=draft?192:288;
    const k=Math.max(c.width/video.videoWidth,c.height/video.videoHeight);
    const w=video.videoWidth*k,h=video.videoHeight*k;
    for(let i=0;i<=fps*s.duration;i++){
      await seekShot(video,Math.min(video.duration-.04,s.clip.offset+i/fps));
      ctx.drawImage(video,(c.width-w)/2,(c.height-h)/2,w,h);
      const data=c.toDataURL('image/webp',.91);
      if(!data.startsWith('data:image/webp;'))throw new Error('浏览器不支持 WebP 编码，请用 Chrome 或 Edge。');
      frames.push(data.split(',')[1]);
    }
    return frames;
  }finally{video.pause();video.removeAttribute('src');video.load();}
}
function flowPrompt(s){
  const role=castFor(s);
  return [s.move||s.prompt,s.prompt,role?role.look+'，同一个人，五官、发型、服装颜色始终不变':'',
    wideAction(s)?'侧面跟拍，身体重心起伏，双腿交替发力，手臂前后摆动，衣摆有惯性':
    s.insert?'保持物体轮廓，动作从缓慢开始，光影自然变化':'人物自然呼吸眨眼，动作有起伏和停顿，视线跟随动作，头发轻轻飘动',
    $('videoStyle').value].filter(Boolean).join('。').slice(0,1200);
}
// Temporal differences detect frozen or unstable takes. They are not an
// anatomical or identity classifier. Compare coarsely to tolerate fine texture.
async function measureMotion(src,duration){
  const v=await openClip({src,offset:0});
  const c=document.createElement('canvas');c.width=48;c.height=28;
  const g=c.getContext('2d',{willReadFrequently:true});
  const changes=[],colors=[],shifts=[];
  let prev,first;
  try{
    for(let i=0;i<=12;i++){
      await seekShot(v,Math.min(duration-.1,v.duration-.08,.06+i*(duration-.16)/12));
      g.drawImage(v,0,0,48,28);
      const a=g.getImageData(0,0,48,28).data;
      first??=a;
      let change=0,chroma=0,shift=0,n=0;
      for(let y=3;y<26;y++)for(let x=7;x<41;x++){
        const k=4*(48*y+x);
        for(let j=0;j<3;j++){
          if(prev)change+=Math.abs(a[k+j]-prev[k+j]);
          shift+=Math.abs(a[k+j]-first[k+j]);
        }
        chroma+=Math.abs((a[k]-a[k+2])-(first[k]-first[k+2]));
        n++;
      }
      if(prev){changes.push(change/(3*n));colors.push(chroma/n);shifts.push(shift/(3*n));}
      prev=a;
    }
  }finally{v.pause();v.removeAttribute('src');v.load();}
  const avg=a=>Math.round(a.reduce((p,q)=>p+q,0)/a.length*10)/10;
  return {change:avg(changes),peak:Math.round(Math.max(...changes)),color:avg(colors),shift:avg(shifts)};
}
function posePenalty(analysis){
  if(!analysis||analysis.condition!=='pose')return 0;
  const missing=1-analysis.pose/Math.max(analysis.samples,1);
  return Math.max(0,missing-.25)*15+Math.max(0,(analysis.peakStep||0)-.30)*30;
}
function motionCost(m,fast){
  return Math.max(0,(fast?10:5)-m.change)*2+Math.max(0,m.peak-41)+Math.max(0,m.color-23)+Math.max(0,m.shift-42);
}
async function inferTake(request,label){
  const start=Date.now();
  const {id}=await post('video/start',request);
  for(;;){
    wanMessage(label+' · Wan 正在排队或生成，已等待 '+Math.round((Date.now()-start)/1000)+' 秒。');
    await new Promise(resolve=>setTimeout(resolve,2000));
    const result=await post('video/status',{id});
    if(!result.done)continue;
    if(result.error)throw new Error(label+' · '+result.error+' '+(result.release||''));
    return result;
  }
}

function lightCue(s){
  const text=s.source||s.prompt||'';
  if(!/灯|光|亮|闪/.test(text))return '';
  const codes={一:1,两:2,二:2,三:3,四:4,五:5};
  let pulse='';
  for(const [,n,k] of text.matchAll(/([一两二三四五1-5])([短长])/g))pulse+=(k==='短'?'S':'L').repeat(codes[n]||Number(n));
  if(!pulse&&/一下[，、,]\s*(?:两|二)下[，、,]\s*第三下.{0,5}长/.test(text))pulse='SSL';
  return pulse.length>=2&&pulse.length<=8?pulse:'';
}
function actionFor(s){
  if(s.insert)return 'scene';
  for(const t of [s.move,s.prompt].filter(Boolean)){
    if(/遮住|遮挡|递|接过|接住|伸出手|伸手|抓|拿起/.test(t))return 'reach';
    if(/奔跑|跑向|疾跑|快跑|冲刺|追赶|飞奔|奔向/.test(t))return 'run';
    if(/擦|抹|挥动|挥手/.test(t))return 'wipe';
    if(/举|抬起|捧|提起/.test(t))return 'lift';
    if(/走|步行|漫步|踱步/.test(t))return 'walk';
  }
  return 'idle';
}
function staging(s){
  if(lightCue(s))return /遮|松开/.test(s.move||s.source)?
    '侧面中景，人物在左侧，点亮的灯位于右侧窗台，手掌在胸前靠近灯罩，遮住光源再松开，脸清楚可见':
    '远景，夜色中发出信号的光源清晰可见，人物在画面边缘侧身望向光源，视线跟随光点';
  return ({run:'侧面全身跟拍，双脚交替蹬地腾空落地，双臂反向摆动，头发和衣摆随惯性摆动',
    walk:'全身跟拍，左右脚轮流承重，双臂自然摆动',wipe:'一手固定物品，另一手反复擦拭物体表面，视线跟随手的移动',
    reach:'中景，双手伸向身前物件，接稳后屈肘收回胸前，手在下巴以下',
    lift:'中景，手从腰侧平稳抬起物体，停在胸前，脸部可见',
    idle:'自然呼吸，眼睛眨动，轻微转头，视线跟随主体'})[actionFor(s)]||'环境镜头，画面自然流动';
}
function takePenalty(a,fast){
  if(!a)return 0;
  return posePenalty(a)+Math.max(0,(a.lookDrift||0)-12)*.65+
    (a.travel==null?(fast?9:0):Math.max(0,(fast ? .13:.035)-a.travel)*90)+
    (fast&&a.alternations!=null?Math.max(0,2-a.alternations)*4:0)+
    (fast?Math.max(0,.90-a.cloth/Math.max(1,a.frames))*32:0);
}
function trackingText(a){
  const guide=a.condition==='pose'?'骨架引导（'+a.joints+' 个关节）':'轮廓引导（无可靠骨架）';
  return [guide,a.travel==null?'关节位移不可测':'关节行程 '+Math.round(100*a.travel)+'% 画高',
    a.alternations==null?'':'换步 '+a.alternations+' 次',a.lookDrift==null?'':'发色与服饰偏差 '+a.lookDrift,
    a.pulse?'自动灯光 '+a.pulse:'','人物 '+a.subject+'/'+a.frames+' 帧','服装 '+a.cloth+'/'+a.frames+' 帧',
    '姿态检出 '+a.pose+'/'+a.samples+' 次',a.before==null?'没有足够的服装像素':'衣物色度差 '+a.before+' → '+a.after].filter(Boolean).join(' · ');
}
async function renderWan(s,index,count,useMotion=false,batchRelease=$('wanRelease').checked){
  if(!s.prompt.trim())throw new Error('第 '+s.number+' 镜缺少画面提示词。');
  if(s.duration>8)throw new Error('第 '+s.number+' 镜超过 8 秒，请拆分或缩短。');
  const seed=crypto.getRandomValues(new Uint32Array(1))[0];
  const wan={profile:$('wanQuality').value,seed,text:videoText(s)};
  const role=castFor(s);
  wan.guidance=guideMode(s);wan.castName=role?.name||'';
  wan.stability=s.startFrame?$('stability').value:'free';
  const auto=model===autoModel&&wan.stability==='balanced'&&!useMotion;
  if(auto){
    wan.stability=wideAction(s)?'stride':'flow';
    wan.text=flowPrompt(s);
  }
  wan.motionGuide=useMotion;
  wan.engine=!useMotion&&s.startFrame?$('modelChoice').value:'basic';
  if(wan.engine!=='basic'){
    wan.action=actionFor(s);
    if(auto){wan.pulse=lightCue(s);wan.reply=!!wan.pulse&&!/遮|松开/.test(s.move||s.source);}
    wan.text=[s.move||s.prompt,role?.look,role?'同一人，服装、发型固定，肢体自然流畅':'',
      staging(s),
      $('videoStyle').value].filter(Boolean).join('。').slice(0,1200);
  }
  const request={...wan,duration:s.duration,release:batchRelease,
    guided:!!wan.guidance,startFrame:s.startFrame||'',reference:role?.src||''};
  const label='第 '+s.number+' 镜（'+(index+1)+'/'+count+'）';
  if(useMotion){
    wanMessage(label+' · 正在提取动作参考…');
    request.frames=await sampleGuide(s,wan.profile);
  }
  wanMessage(label+' · 正在提交本机生成任务…');
  let result=await inferTake(request,label);
  if(auto){
    const fast=wideAction(s);
    const m=await measureMotion(result.src,s.duration);
    const log=[{seed,mode:wan.stability,...m,posePenalty:takePenalty(result.analysis,fast)}];
    const unstable=posePenalty(result.analysis)>6||(result.analysis?.lookDrift||0)>30||m.color>29||m.peak>49||m.shift>47;
    if(!stopBatch&&(unstable||takePenalty(result.analysis,fast)>6||m.change<(fast?6:2.6))){
      const retry={...request,seed:(seed+7919)>>>0,stability:unstable?'restrained':'active'};
      try{
        const second=await inferTake(retry,label+' · 自动复试');
        const b=await measureMotion(second.src,s.duration);
        log.push({seed:retry.seed,mode:retry.stability,...b,posePenalty:takePenalty(second.analysis,fast)});
        if(motionCost(b,fast)+takePenalty(second.analysis,fast)<motionCost(m,fast)+takePenalty(result.analysis,fast)){
          result=second;wan.seed=retry.seed;wan.stability=retry.stability;
        }
      }catch{log.push({error:'复试失败，保留首条'});}
    }
    s.history=[...s.history,'自动抽帧 '+JSON.stringify(log)].slice(-20);
  }
  if(result.analysis){
    const {sheet,...metrics}=result.analysis;
    wan.sheet=sheet;wan.tracking=trackingText(metrics);
    s.history=[...s.history,'人体分析 '+JSON.stringify(metrics)].slice(-20);
  }
  const clip={src:result.src,offset:0,input:s.prompt,wan};
  const image=await clipPoster(clip);
  image.origin=wan.engine==='fun5'?'ComfyUI · Wan 2.2 Fun Control 5B':wan.guidance?'ComfyUI · Wan VACE · '+wan.guidance:'ComfyUI · Wan 2.1';
  const candidate={...s,image,clip,motion:'auto'};
  const data={...projectData(),shots:shots.map(q=>q===s?candidate:q)};
  if(new Blob([JSON.stringify(data,null,2)]).size>32000000)
    throw new Error('记录容量不足，原文件在 ComfyUI 的 output/novel 中。请拆分项目后再导入。');
  s.history=[...s.history,new Date().toISOString()+' '+wan.engine+' · '+wan.profile+' · 种子 '+wan.seed].slice(-20);
  Object.assign(s,{image,clip,motion:'auto'});
  changed();showShot();
  return result.release||'';
}
function makeVideos(batch,fromText=false){
  run(async()=>{
    let completed=0;
    stopBatch=false;
    try{
      if(fromText){
        if(!$('source').value.trim())throw new Error('请先输入小说原文。');
        if(!shots.length){
          if(!$('title').value.trim())$('title').value='我的短片';
          $('generate').click();
        }
      }
      projectData();
      const targets=batch?shots.filter(s=>!s.clip||s.clip.input!==s.prompt||s.clip.wan?.guidance==='已修改'):[shots[active]];
      if(!targets.length)return wanMessage('所有镜头都已有对应视频，可选择单镜重新生成。');
      if(targets.some(s=>s.duration>8))throw new Error('请先将待生成镜头设为 1 至 8 秒，长段落可拆分。');
      if(batch&&$('useMotion').checked)throw new Error('动作参考只用于单镜生成，请点击“按图生成本镜”。');
      if(targets.some(s=>s.image)&&!confirm('将替换所选镜头原有的画面。新视频生成成功后才会替换，继续吗？'))return;
      if(targets.length>1)$('stopBatch').hidden=false;
      const useMotion=!batch&&$('useMotion').checked;
      let release='';
      beginMeter(targets.reduce((sum,s)=>sum+15+s.duration*($('wanQuality').value==='standard'?30:10),0));
      for(const [n,s] of targets.entries()){
        step('视频 '+(n+1)+' / '+targets.length,100*n/targets.length);
        active=shots.indexOf(s);showShot();
        release=await renderWan(s,n,targets.length,useMotion);
        completed++;
        if(stopBatch)break;
      }
      $('movie').src=shots[active].clip.src;$('movie').hidden=false;canvas.hidden=true;
      wanMessage('已生成 '+completed+' 镜。可播放或下载本镜，保存项目后再配音合成。'+release);
    }catch(err){
      wanMessage((completed?'已保留 '+completed+' 个成功镜头。':'')+err.message,true);
      message(err.message,true);
    }finally{
      if(jobClock){
        const done=!stopBatch&&!$('progress').classList.contains('error');
        closeMeter((done?'制作结束':'制作中断')+' · 已生成 '+completed+' 镜',done);
        advise($('wanStatus').textContent,!done);
      }
      $('stopBatch').hidden=true;
    }
  });
}
const autoModel='本地自动制片 · Qwen + Wan';
async function drawArt(kind,text,reference,label,action=false){
  const seed=crypto.getRandomValues(new Uint32Array(1))[0];
  const {id}=await post('video/still',{kind,seed,text,reference,action,release:false});
  const start=Date.now();
  for(;;){
    wanMessage(label+' · '+Math.round((Date.now()-start)/1000)+' 秒');
    await new Promise(resolve=>setTimeout(resolve,2000));
    const result=await post('video/status',{id});
    if(!result.done)continue;
    if(result.error)throw new Error(label+' · '+result.error);
    const file=new Blob([bytes(result.src)],{type:'image/png'});
    if(kind==='frame')return readStill(file,false);
    const img=await createImageBitmap(file);
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
    c.getContext('2d').drawImage(img,0,0);img.close();
    return c.toDataURL('image/jpeg',.94);
  }
}
function portraitText(look){
  return ($('videoStyle').value||videoStyleDefault)+' 单人半身肖像，正面，干净的纯色背景，精致五官，清晰轮廓。'+look;
}
function wideAction(s){
  return !s.insert&&/奔跑|跑向|疾跑|快跑|冲刺|追赶|骑行|跳跃|飞奔|疾驰|奔向|爬坡|攀爬/.test(s.prompt+' '+(s.move||''));
}
function frameText(s){
  const role=castFor(s);
  if(s.insert)return [s.prompt,'镜头聚焦物件细节，突出主体与环境，不出现正面人像。',$('videoStyle').value].join('。');
  if(wideAction(s))return [staging(s),'侧面远景，灵活自然的跑步姿势，一个人，鞋底和头顶都在画面内，人物占画面高度的三分之二。',s.move||s.prompt.slice(0,650),role?.look,$('videoStyle').value].join('。');
  const indoors=/室内|屋内|房间里|房间内|窗前|窗边|窗上|室中/.test(s.prompt+s.source);
  const setting=indoors?'室内镜头，室内背景，清晰表现主体动作。':'背景以本镜环境为准。';
  const subject=s.move||s.prompt;
  return [subject.slice(0,250),staging(s),s.prompt.slice(0,360),setting,role?'画中人物为参考图中的同一人，'+role.look:'',$('videoStyle').value||videoStyleDefault].join('。').slice(0,1200);
}
async function redrawArt(portrait){
  projectData();
  const s=shots[active],role=castFor(s);
  if(portrait&&!role?.look.trim())throw new Error('请先填写角色的固定外观。');
  if(!portrait&&!s.prompt.trim())throw new Error('请先填写本镜画面提示词。');
  if(portrait&&!confirm('将重画 '+role.name+' 的共享角色图。已有首帧和视频会保留，确认后可逐镜重画。继续吗？'))return;
  try{
    if(portrait){
      coats.delete(role);role.src=await drawArt('portrait',portraitText(role.look),'','重画角色 · '+role.name);
      for(const q of shots)if(q.castId===role.id)invalidateGuide(q);
    }else{
      s.startFrame=await drawArt('frame',frameText(s),role?.src||'','重画首帧 · '+s.number,wideAction(s));
      invalidateGuide(s);
    }
    changed();showShot();
    wanMessage(portrait?'角色图已更新。已有首帧不会更改，请按需重画。':'首帧已更新。按图生成后才会替换原视频。');
  }finally{
    if($('wanRelease').checked)await post('video/free',{}).catch(()=>wanMessage('请在本机队列空闲后释放显存。'));
  }
}
// Textual evidence only. A matching line does not certify the rendered action.
function reviewStory(){
  const notes=[];
  const clean=t=>String(t||'').replace(/[\s，。！？；、,.!?“”‘’：]/g,'');
  const raw=clean($('source').value);
  let cursor=0;
  for(const [i,s] of shots.entries()){
    const issue=t=>notes.push('第 '+(i+1)+' 镜 · '+t);
    const text=clean(s.source),line=clean(s.narration);
    const pos=raw.indexOf(text,cursor);
    if(pos<0)issue('依据缺失或顺序变化');
    else{if(pos>cursor)issue('前方有未覆盖的原文');cursor=pos+text.length;}
    if(!line||/(?:的时候|之际|正要|准备|因为|但是|于是|如果|直到|一边)$/.test(line)||/[，、：,]$/.test(s.narration))issue('旁白可能没有说完');
    else if(!text.includes(line))issue('旁白有改写，请核对事实');
    const key=s.source.match(/[一二三四五六七八九十\d]+(?:下|次|声|短|长)/g)||[];
    if(key.length&&!key.every(x=>line.includes(x)))issue('核对次数与节奏 '+key.join('、'));
    if(lightCue(s))issue('回放核对灯光节奏 '+lightCue(s).replaceAll('S','短').replaceAll('L','长'));
    if(s.move&&clean(s.move).length>=4&&!line.includes(clean(s.move)))issue('对照画面核实动作 '+s.move.slice(0,32));
    if(i===shots.length-1&&!line.includes(text.slice(-5)))issue('核对结局 '+s.source.slice(-24));
  }
  if(shots.length&&cursor<raw.length)notes.push('原文末尾未覆盖');
  $('report').classList.toggle('warn',!!notes.length);
  $('report').textContent=shots.length?['已查 '+shots.length+' 镜，'+notes.length+' 项待核实。仅检查文本，请回放确认动作。',...notes].join('\n'):'请先建立分镜。';
  return notes;
}
$('audit').onclick=reviewStory;

function updateClock(){
  if(!jobClock)return;
  const {start,label,pct,base}=jobClock;
  const elapsed=Math.floor((Date.now()-start)/1000);
  const seconds=Math.max(0,Math.round((100-pct)*base/100-(Date.now()-jobClock.stageStart)/1000));
  const fmt=n=>Math.floor(n/60)+' 分 '+n%60+' 秒';
  $('meter').value=pct;
  $('stage').textContent=label+' · '+Math.floor(pct)+'%';
  $('eta').textContent='已用 '+fmt(elapsed)+'　'+(seconds>0?'预计剩余约 '+fmt(seconds):'正在重新估时');
}
function beginMeter(seconds){
  jobClock={start:Date.now(),pct:0,base:seconds};
  $('showResult').hidden=true;
  $('meter').hidden=false;$('desk').classList.add('running');
}
function closeMeter(text,done){
  jobClock=null;$('desk').classList.remove('running');
  $('showResult').hidden=!done;
  if(done)$('meter').value=100;
  $('stage').textContent=text;$('eta').textContent='';
}
function step(label,pct){
  if(!jobClock)return;
  const now=Date.now();
  const delta=pct-jobClock.pct,ms=now-jobClock.stageStart;
  // Cached items advance progress but contribute no inference timing samples.
  if(delta>0&&ms>=10000){
    const observed=ms/10/delta;
    const bounded=Math.min(jobClock.base*2,Math.max(jobClock.base/2,observed));
    jobClock.base=.8*jobClock.base+.2*bounded;
  }
  Object.assign(jobClock,{pct,label,stageStart:now});
  updateClock();
}
async function refreshGpu(){
  try{
    const {used,total}=await request('/api/gpu');
    $('gpu').textContent=total?'整卡显存 '+used+' / '+total+' MiB':'显存读数不可用';
  }catch{$('gpu').textContent='本机服务未连接';}
}
function advise(t,error=false){
  $('advice').textContent=t;$('advice').classList.toggle('error',error);
}
async function inspectLocal(){
  const runtime=await request('/api/runtime');
  const issues=[...runtime.failures];
  try{
    await post('video/check',{guided:false});
    await post('video/check',{guided:true});
    const engine=$('modelChoice').value;
    if(engine!=='basic')await post('video/check',{guided:true,engine});
  }catch(e){issues.push(e.message+' 请检查本机 ComfyUI、模型目录和姿态服务。');}
  if(issues.length)throw new Error(issues.join('　'));
  advise('已找到 Qwen 权重，中文配音测试通过，绘图和视频节点可用。当前 '+$('modelChoice').selectedOptions[0].text);
}
async function refreshRecovery(){
  const r=await request('/api/recovery');
  $('recovery').hidden=!r.available;
  if(r.available)$('snapshot').textContent=r.title+' · '+r.stage+' · '+new Date(r.at).toLocaleString();
}
async function checkpoint(stage){
  await post('recovery',{engine:$('modelChoice').value,quality:$('wanQuality').value,stability:$('stability').value,stage,project:projectData()});
  jobClock.saved=stage;
}
if(!standalone){
  $('desk').hidden=false;
  refreshGpu();
  setInterval(()=>{if(!document.hidden||jobClock)refreshGpu();},5000);
  setInterval(updateClock,1000);
  refreshRecovery().catch(()=>advise('恢复记录读取失败，请检查数据目录或导入已保存的工程。',true));
  $('diagnose').onclick=()=>run(async()=>{
    advise('正在检查 Qwen、中文配音、绘图和视频模型…');
    try{await inspectLocal();}catch(e){advise(e.message,true);}
  });
  $('recover').onclick=()=>run(async()=>{
    if(!replaceOK())return;
    const r=await request('/api/recovery?full=1');
    if(!r.project)throw new Error('没有可恢复的记录。');
    loadProject(r.project);dirty();
    $('modelChoice').value=r.engine;
    $('wanQuality').value=r.quality||'draft';
    $('stability').value=r.stability||'balanced';
    $('shotCount').value=shots.length>6?'8':shots.length>4?'6':'4';
    $('modelChoice').dispatchEvent(new Event('change'));
    reviewStory();advise('已恢复到「'+r.stage+'」。点“从原文全自动生成试片”继续，已有素材会复用。');
  });
}
async function autoFilm(framesOnly,finish=false){
  const sourceText=$('source').value;
  if(!sourceText.trim()||sourceText.length>2000)throw new Error('自动制片需要 1 至 2000 字原文。');
  const resume=model===autoModel&&sourceSnapshot===sourceText&&shots.length;
  if(!resume&&shots.length&&!confirm('从原文重新设计角色和分镜会替换当前项目，请先保存。继续吗？'))return;
  let used=false,failed=false;
  beginMeter((framesOnly?65:$('wanQuality').value==='standard'?260:175)*Number($('shotCount').value));
  step('检查环境',0);
  stopBatch=false;
  $('stopBatch').hidden=false;
  try{
    wanMessage('正在检查本机绘图和视频模型…');
    await post('video/check',{guided:false});await post('video/check',{guided:true});
    if(!framesOnly&&$('modelChoice').value!=='basic')await post('video/check',{engine:$('modelChoice').value,guided:true});
    if(!framesOnly&&(!resume||shots.some(s=>s.audio?.input!==s.narration))){
      const {failures,speechFailure}=await request('/api/runtime');
      if(resume&&speechFailure)throw new Error(speechFailure);
      if(!resume&&failures.length)throw new Error(failures.join('　'));
    }
    if(!resume){
      step('编写分镜',1);
      wanMessage('Qwen 正在提取出场人物、设计造型和分镜…');
      const {cast,world,shots:plan}=await post('art-plan',{sourceText,limit:Number($('shotCount').value)});
      if(stopBatch)return;
      if(!$('title').value.trim())$('title').value='我的短片';
      shots=plan.map(s=>({...s,look:cast.find(r=>r.name===s.focus)?.look||''}));
      sourceSnapshot=sourceText;
      resetStudio({model:autoModel,characters:cast.map(r=>r.name+' · '+r.look).join('\n').slice(0,1500)||'未识别到具名主角',
        scenes:world.trim()||'待确认',script:shots.map(s=>s.narration).join('\n'),review:'外观为 AI 设计，请核对人物、动作、场景及旁白。'});
      render();dirty();
    }
    projectData();reviewStory();
    if(!resume)await checkpoint('分镜已就绪');
    const roles=new Set(shots.map(s=>s.focus||castFor(s)?.name).filter(Boolean)).size;
    const scale=framesOnly?100/30:1;
    step('角色定妆',5*scale);
    for(const s of shots){
      if(stopBatch)return;
      if(!s.focus||!s.look||s.castId||s.startFrame)continue;
      let role=castRefs.find(r=>r.name===s.focus);
      if(!role){
        if(castRefs.length>=8)throw new Error('角色库已满。');
        used=true;
        const src=await drawArt('portrait',portraitText(s.look),'','绘制角色 · '+s.focus);
        role={name:s.focus,look:s.look,id:crypto.randomUUID(),src};castRefs.push(role);
      }
      const targetName=s.focus;
      for(const q of shots)if(q.focus===targetName&&!q.castId&&!q.startFrame){
        q.castId=role.id;q.focus='';q.look='';
      }
      active=shots.indexOf(s);changed();showShot();
      await checkpoint('角色图 '+castRefs.length);
      step('角色定妆',(5+7*castRefs.length/Math.max(roles,castRefs.length))*scale);
    }
    for(const [i,s] of shots.entries()){
      if(stopBatch)return;
      step('首帧 '+(i+1)+' / '+shots.length,(12+18*i/shots.length)*scale);
      if(s.startFrame)continue;
      active=i;showShot();used=true;
      const role=castFor(s);
      const text=frameText(s);
      s.startFrame=await drawArt('frame',text,role?.src||'','绘制首帧 · '+(i+1)+' / '+shots.length,wideAction(s));
      changed();showShot();
      await checkpoint('首帧 '+(i+1)+' / '+shots.length);
    }
    if(stopBatch)return;
    if(framesOnly)return wanMessage('角色和首帧已就绪。逐镜检查后，点击自动生成按钮继续。');
    for(const s of shots){
      if(stopBatch)return;
      step('旁白 '+s.number+' / '+shots.length,30+2*(s.number-1)/shots.length);
      const needsAudio=s.audio?.input!==s.narration;
      if(needsAudio)await make(s,'audio');
      const needed=Math.ceil((bytes(s.audio.src).byteLength-44)/44100+.4);
      if(!s.clip&&needed>s.duration)s.duration=Math.min(8,needed);
      if(needsAudio)await checkpoint('配音 '+s.number+' / '+shots.length);
    }
    render();
    if(!shots.some(s=>s.clip))await checkpoint('配音已就绪');
    for(const [i,s] of shots.entries()){
      if(stopBatch)return;
      active=i;showShot();
      step('视频 '+(i+1)+' / '+shots.length,32+64*i/shots.length);
      if(!s.clip||s.clip.input!==s.prompt||s.clip.wan?.guidance==='已修改'){
        used=true;
        await renderWan(s,i,shots.length,false,false);
        await checkpoint('视频 '+(i+1)+' / '+shots.length);
      }
    }
    if(stopBatch)return;
    showShot();
    if(finish){
      advise('正在合成试片，请保持页面在前台。');
      $('stopBatch').hidden=true;
      step('合成试片',96);
      await compose(true);
      return;
    }
    wanMessage('视频与配音已生成。请核对各镜并确认脚本，再合成导出。');
  }catch(e){failed=true;advise(e.message+" 请检查环境或恢复上次进度。",true);wanMessage(e.message+' 已保留已生成的素材。',true);throw e;}
  finally{
    const saved=jobClock.saved;
    if(!failed&&!stopBatch){
      closeMeter(finish?'试片已生成 · 100%':framesOnly?'首帧已就绪 · 100%':'素材已就绪 · 100%',true);
      advise('已自动保存进度。请查看剧情检查结果，回放核对关键动作。');
    }else{
      closeMeter((failed?'生成中断':'已停止')+(saved?' · 已保存至'+saved:''),false);
      if(stopBatch)advise('可点击自动生成继续。');
    }
    refreshRecovery().catch(()=>{});
    $('stopBatch').hidden=true;
    if(stopBatch)wanMessage('已停止。保存项目后可续做。');
    if(used&&$('wanRelease').checked){
      const note=await post('video/free',{}).then(r=>r.message).catch(()=>'请检查本机队列，空闲后释放显存。');
      $('wanStatus').textContent+=' '+note;
    }
  }
}
if(!standalone){
  for(const id of ['autoMovie','autoFilm','autoFrames','artHint'])$(id).hidden=false;
  $('autoMovie').onclick=()=>run(()=>autoFilm(false,true));
  $('autoFilm').onclick=()=>run(()=>autoFilm(false));
  $('autoFrames').onclick=()=>run(()=>autoFilm(true));
  $('drawFrame').onclick=()=>run(()=>redrawArt(false));
  $('drawRole').onclick=()=>run(()=>redrawArt(true));
  $('wanPanel').hidden=$('wanDirect').hidden=false;
  $('modelChoice').onchange=()=>{
    $('engineHint').textContent=$('modelChoice').value==='basic'?'使用原本地生成流程。':'需要本机人体分析服务与首帧。手工动作参考仍走基础模式。';
    refreshWan();
  };
  $('wanCheck').onclick=()=>run(()=>checkComfy().catch(e=>wanMessage(e.message,true)));
  $('wanFree').onclick=()=>run(async()=>{
    try{wanMessage((await post('video/free',{})).message);}catch(e){wanMessage(e.message,true);}
  });
  $('wanOne').onclick=()=>makeVideos(false);
  $('wanBatch').onclick=()=>makeVideos(true);
  $('wanDirect').onclick=()=>makeVideos(true,true);
  $('stopBatch').onclick=()=>{stopBatch=true;$('stopBatch').hidden=true;advise('完成当前任务后停止。');};
  for(const k of ['videoStyle','characters','prompt'])$(k).addEventListener('input',refreshWan);
  $('videoStyle').oninput=()=>{if(shots.length)changed();};
  $('videoStyle').value=videoStyleDefault;
}


// Decode real video frames, rather than comparing repeated first-frame thumbnails.
function seekShot(video,time){
  return new Promise((resolve,reject)=>{
    if(Math.abs(video.currentTime-time)<.001&&video.readyState>=2)return resolve();
    const timeout=setTimeout(()=>reject(new Error('抽帧超时，请重新加载视频后再试。')),10000);
    video.onseeked=()=>{clearTimeout(timeout);resolve();};
    video.currentTime=time;
  });
}
$('compareCast').onclick=()=>run(async()=>{
  const selected=castFor(shots[active]);
  const refs=selected?[selected]:castRefs;
  const rows=shots.filter(s=>s.clip&&refs.some(r=>r.id===s.castId));
  if(!rows.length)throw new Error('请先为已绑定角色的镜头生成或导入视频。');
  const sheet=$('continuitySheet'),g=sheet.getContext('2d');
  const w=320,h=180,margin=18,step=332;
  sheet.width=4*step+24;sheet.height=64+rows.length*228;
  g.fillStyle='#102333';g.fillRect(0,0,sheet.width,sheet.height);
  g.fillStyle='#e0ece8';g.font='bold 20px "Microsoft YaHei",sans-serif';
  ['角色参考图','镜头前段 · 15%','中段 · 50%','后段 · 85%'].forEach((label,i)=>g.fillText(label,margin+i*step,38));
  for(const [j,s] of rows.entries()){
    const r=castFor(s),y=62+j*228;
    const img=new Image();img.src=r.src;await img.decode();
    const scale=Math.min(w/img.width,h/img.height);
    g.drawImage(img,margin+(w-img.width*scale)/2,y+(h-img.height*scale)/2,img.width*scale,img.height*scale);
    const v=await openClip(s.clip);
    try{
      for(const [i,fraction] of [.15,.5,.85].entries()){
        const time=s.clip.offset+Math.min(s.duration,v.duration-s.clip.offset)*fraction;
        await seekShot(v,time);
        g.drawImage(v,margin+(i+1)*step,y,w,h);
      }
    }finally{v.pause();v.removeAttribute('src');v.load();}
    g.fillStyle='#fff';g.font='18px "Microsoft YaHei",sans-serif';
    g.fillText('镜 '+String(s.number).padStart(2,'0')+'   ·   '+r.name,margin,y+206,w);
    g.fillStyle='#b9d2d7';
    g.fillText(s.clip.wan?.guidance==='已修改'?'参考已更改，仍为原视频':s.prompt,margin+step,y+206,step*3-12);
  }
  $('continuityDownload').href=sheet.toDataURL('image/jpeg',.94);
  $('continuity').hidden=false;$('continuity').scrollIntoView({block:'nearest'});
  feedback('已抽取 '+rows.length+' 镜，请对照脸型、发色、服饰和动作。');
});
$('hideSheet').onclick=()=>{$('continuity').hidden=true;};


function drawClip(video,target){
  const w=video.videoWidth,h=video.videoHeight,k=Math.max(1280/w,720/h);
  target.drawImage(video,(1280-w*k)/2,(720-h*k)/2,w*k,h*k);
}
async function clipPoster(clip){
  const v=await openClip(clip);
  const frame=document.createElement('canvas');frame.width=1280;frame.height=720;
  drawClip(v,frame.getContext('2d'));
  const src=frame.toDataURL('image/jpeg',.9);
  return {src,origin:'视频片段',input:clip.input,created:new Date().toISOString()};
}
$('chooseClip').onclick=()=>$('clipFile').click();
$('clipFile').onchange=()=>{
  const file=$('clipFile').files[0];$('clipFile').value='';
  if(!file)return;
  run(async()=>{
    const s=shots[active];
    if(!s.prompt.trim())throw new Error('先填写画面提示词。');
    if(!['video/mp4','video/webm'].includes(file.type)||file.size>12000000)throw new Error('请选择 12 MB 以内的 MP4 或 WebM。');
    const clip={src:await fileURL(file),input:s.prompt,offset:0};
    const image=await clipPoster(clip);
    if(new Blob([JSON.stringify({...projectData(),shots:shots.map(q=>q===s?{...q,image,clip}:q)},null,2)]).size>32000000)
      throw new Error('项目超过容量，请先压缩或裁短视频。');
    Object.assign(s,{image,clip,motion:'auto'});changed();showShot();feedback('视频已载入。设置入点和镜头秒数，再预演。原片静音，保留本镜旁白。');
  });
};
$('inPoint').onchange=()=>run(async()=>{
  const s=shots[active],clip={...s.clip,offset:$('inPoint').valueAsNumber};
  $('inPoint').value=s.clip.offset;
  if(!Number.isFinite(clip.offset)||clip.offset<0)throw new Error('入点应为非负秒数。');
  const image=await clipPoster(clip);
  Object.assign(s,{clip,image});changed();showShot();
});
$('motion').onchange=()=>{
  const s=shots[active];s.motion=$('motion').value;changed();showShot();
};
$('endPreview').onclick=()=>{$('endPreview').hidden=true;};
document.addEventListener('keydown',event=>{if(event.key==='Escape')$('endPreview').hidden=true;});
$('previewShot').onclick=()=>run(async()=>{
  const shot=shots[active],cut={shot,start:0};
  clearMovie();
  if(shot.clip)cut.video=await openClip(shot.clip);
  else if(['photo','rain','snow'].includes(motionOf(shot))){
    if(!shot.image)throw new Error('请先绘制或导入画面。');
    cut.img=new Image();cut.img.src=shot.image.src;await cut.img.decode();
  }
  const duration=Number(shot.duration);
  if(!(duration>=1&&duration<=60))throw new Error('镜头时长须为 1 至 60 秒。');
  if(cut.video){
    if(cut.video.duration-shot.clip.offset+.04<duration)throw new Error('视频剩余长度不足，请提前入点或缩短镜头。');
    await cut.video.play();
  }
  $('endPreview').hidden=false;
  previewEpoch++;
  const start=performance.now(),g=canvas.getContext('2d');
  try{
    while(true){
      const t=Math.min(duration,(performance.now()-start)/1000);
      drawScene(g,cut,t);feedback('动作预演 · '+t.toFixed(1)+' / '+duration+' 秒');
      if(t>=duration||document.hidden||$('endPreview').hidden)break;
      await new Promise(r=>setTimeout(r,32));
    }
  }finally{cut.video?.pause();$('endPreview').hidden=true;}
  feedback('预演结束。导出前请核对画面、字幕和旁白。');
});


$('fx').onchange=clearMovie;
function paintFrame(ctx,cut,t,total,title){
  const {shot,start}=cut, local=Math.max(0,t-start);
  drawScene(ctx,cut,local);
  const lower=ctx.createLinearGradient(0,500,0,720);
  lower.addColorStop(0,'#02091900');lower.addColorStop(1,'#020919ce');
  ctx.fillStyle=lower;ctx.fillRect(0,500,1280,220);
  ctx.textAlign='center';ctx.lineJoin='round';
  function words(text,y,size){
    ctx.font='600 '+size+'px "Microsoft YaHei",sans-serif';
    ctx.lineWidth=5;ctx.strokeStyle='#041324aa';ctx.fillStyle='#fffef2';
    ctx.strokeText(text,640,y,1150);ctx.fillText(text,640,y,1150);
  }
  if(t<3.6){ctx.globalAlpha=Math.min(1,t*2,(3.6-t)*2);words(title,157,58);ctx.globalAlpha=1;}
  ctx.globalAlpha=smooth((local-.08)*6)*smooth((cut.voice.duration+.62-local)*4);
  const lines=Array.from(shot.narration.replace(/\s+/g,' '));
  const pages=Math.ceil(lines.length/44),index=Math.min(pages-1,Math.floor(Math.max(0,local-.2)/cut.voice.duration*pages))*44;
  const page=lines.slice(index,index+44),mid=page.length>22?Math.ceil(page.length/2):page.length;
  words(page.slice(0,mid).join(''),page.length>22?608:650,35);
  if(page.length>22)words(page.slice(mid).join(''),650,35);
  ctx.fillStyle='#030d1b';ctx.globalAlpha=1-smooth(Math.min(t,total-t)/.54);
  ctx.fillRect(0,0,1280,720);ctx.globalAlpha=1;
}
async function compose(trial=false){
  const data=projectData();
  const reviewNotes=reviewStory();
  if(shots.some(s=>s.clip?.wan?.guidance==='已修改')&&!confirm('有镜头更改了角色图或首帧但尚未重新生成，仍使用原视频合成吗？'))return;
  if((!data.confirmed&&!trial) || !['characters','scenes','script'].every(k=>data[k].trim()))throw new Error('请补全人物、场景和脚本，核对后勾选确认。未知信息可写“待确认”。');
  const incomplete=shots.find(s=>!syncStatus(s));
  if(incomplete)throw new Error('第'+incomplete.number+'镜'+incomplete.status+'，请补齐素材。');
  const total=shots.reduce((a,s)=>a+s.duration,0);
  if(total>120)throw new Error('本地合成最多 120 秒，请缩短镜头。');
  if(!window.MediaRecorder || !canvas.captureStream || !window.AudioContext)throw new Error('此浏览器不支持录制，请用新版 Chrome 或 Edge。');
  const mimeType=['video/mp4;codecs=avc1.42001f,mp4a.40.2','video/webm;codecs=vp8,opus','video/mp4','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));
  if(!mimeType)throw new Error('当前浏览器无法录制，请用新版 Chrome 或 Edge。');
  clearMovie();$('listen').pause();
  const ctx=new AudioContext({sampleRate:48000});
  let stream,rec,currentVideo;
  previewEpoch++;
  try{
    await ctx.resume();
    const output=ctx.createMediaStreamDestination();
    const cuts=[];let offset=0;
    for(const shot of shots){
      if(castFor(shot))coatColor(castFor(shot));
      const img=new Image();img.src=shot.image.src;
      let voice;
      try{await img.decode();voice=await ctx.decodeAudioData(bytes(shot.audio.src));}
      catch{throw new Error('第'+shot.number+'镜素材无法解码，请重新生成或替换。');}
      if(voice.duration+.35>shot.duration)throw new Error('第'+shot.number+'镜声音过长，请把时长调至至少 '+Math.ceil(voice.duration+.35)+' 秒或缩短配音。');
      const video=shot.clip?await openClip(shot.clip):null;
      if(video && video.duration-shot.clip.offset+.04<shot.duration)
        throw new Error('第'+shot.number+'镜视频剩余长度不足，请提前入点或缩短镜头。');
      cuts.push({shot,img,voice,video,start:offset});offset+=shot.duration;
    }
    const g=canvas.getContext('2d');
    paintFrame(g,cuts[0],0,total,data.title);
    stream=canvas.captureStream(30);
    stream.addTrack(output.stream.getAudioTracks()[0]);
    rec=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:6000000,audioBitsPerSecond:128000});
    const chunks=[];rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    let failed=false;
    const finished=new Promise(resolve=>{rec.onstop=resolve;rec.onerror=()=>{failed=true;resolve();};});
    rec.start();
    const zero=ctx.currentTime+.12;
    if($('fx').checked)ambience(ctx,output,cuts,zero,total);
    for(const cut of cuts){
      const player=ctx.createBufferSource();player.buffer=cut.voice;player.connect(output);
      player.start(zero+cut.start+.2);
    }
    await new Promise((resolve,reject)=>{
      const timer=setInterval(()=>{
        if(failed || document.hidden){clearInterval(timer);reject(new Error('录制中断，请保持工作台在前台并重试。'));return;}
        const t=Math.max(0,ctx.currentTime-zero);
        if(t>=total){clearInterval(timer);resolve();return;}
        const cut=cuts.findLast(item=>item.start<=t);
        try{
          if(currentVideo!==cut.video){
            currentVideo?.pause();currentVideo=cut.video;
            if(currentVideo)currentVideo.play().catch(()=>{failed=true;});
          }
          if(currentVideo && t-cut.start>.5 && Math.abs(currentVideo.currentTime-cut.shot.clip.offset-(t-cut.start))>.4)
            throw new Error('第'+cut.shot.number+'镜视频播放跟不上，请压缩素材或关闭其他程序后重试。');
          if(currentVideo?.error)throw new Error('视频解码中断。');
          paintFrame(g,cut,t,total,data.title);
        }catch(error){clearInterval(timer);reject(error);return;}
        feedback('正在合成第 '+cut.shot.number+' 镜 · '+Math.floor(t)+' / '+total+' 秒，请保持页面在前台。');
      },32);
    });
    rec.stop();await finished;
    if(failed || !chunks.length)throw new Error('浏览器编码失败，请重试。');
    const ext=mimeType.includes('mp4')?'mp4':'webm';
    const blob=new Blob(chunks,{type:'video/'+ext}),name=data.title.replace(/[<>:"/\\|?*]/g,'_');
    const filename=name+(trial?'-自动试片':'')+'.'+ext;
    downloadLink('videoLink',blob,filename);
    const record={...data,id:savedId,exportedAt:new Date().toISOString(),video:{trial,reviewNotes,filename,mimeType,width:1280,height:720,totalSeconds:total,bytes:blob.size,
      ambience:$('fx').checked,timeline:cuts.map(c=>({number:c.shot.number,motion:motionOf(c.shot),start:c.start,end:c.start+c.shot.duration,voiceSeconds:c.voice.duration,subtitle:c.shot.narration}))}};
    downloadLink('recordLink',new Blob([JSON.stringify(record,null,2)],{type:'application/json'}),name+'-成片记录.json');
    $('movie').src=$('videoLink').href;$('movie').hidden=false;canvas.hidden=true;
    feedback('已合成 '+total+' 秒 · 1280 × 720。请预览并分别下载视频和含素材的成片记录。');
  }finally{
    currentVideo?.pause();
    if(rec?.state==='recording')rec.stop();
    if(stream)for(const track of stream.getTracks())track.stop();
    await ctx.close();
  }
}
$('compose').onclick=()=>run(compose);
illustrate($('cover'),'黄昏 灯塔 林禾',1);
resetStudio();
