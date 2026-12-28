const main = document.querySelector('#main');
const navigation = document.querySelector('#navigation');
const toast = document.querySelector('#toast');
const sampleId = 'sample-potato-shrimp';
const paths = {
  table: '<path d="M2 17h20M4 17a8 8 0 0 1 16 0M12 9V6m-2 0h4M5 20h14"/>',
  book: '<path d="M4 19V5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1 0-4h13M8 7h7m-7 4h7"/>',
  inbox: '<path d="M4 4h16l2 10v6H2v-6L4 4Zm-2 10h6l2 3h4l2-3h6"/>',
  pot: '<path d="M4 12h16v3a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6v-3ZM2 12h20M8 8c-2-2 2-3 0-5m4 5c-2-2 2-3 0-5m4 5c-2-2 2-3 0-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M8 5v14l11-7L8 5Z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  edit: '<path d="m5 16-1 4 4-1 11-11-3-3L5 16Zm9-9 3 3"/>',
  link: '<path d="M13 5h6v6m0-6-8 8m5 0v6H5V8h6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4 12 5 5L20 6"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const stamp = seconds => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
const timeLabel = seconds => seconds < 60 ? `${seconds} 秒` :
  `${Math.floor(seconds / 60)} 分钟${seconds % 60 ? ` ${seconds % 60} 秒` : ''}`;
const sourceLink = (url, label = '查看抖音原片') => /^https?:\/\//i.test(url || '')
  ? `<a class="button subtle" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('link')}${label}</a>` : '';

const libraryUrl = document.querySelector('meta[name="recipe-library"]')?.content || '/api/library';
const cloudUrl = document.querySelector('meta[name="recipe-cloud"]')?.content;
const accountStorageKey = 'zaotai-login-session';
let cloudAccount = '';
let cloudJobId = '';
let cloudTimer;
try {
  sessionStorage.removeItem('zaotai-cloud-token');
  cloudJobId = localStorage.getItem('zaotai-cloud-job') || '';
} catch {}
try { cloudAccount = localStorage.getItem(accountStorageKey) || ''; } catch {}
if (!cloudAccount) {
  try { cloudAccount = sessionStorage.getItem(accountStorageKey) || ''; } catch {}
}
const statuses = {
  queued: ['已收藏', 'wait'], processing: ['正在整理', 'wait'],
  'needs-video': ['整理未完成', 'attention'], review: ['等待重新整理', 'wait'], saved: ['已存菜谱', '']
};
let library = { recipes: [], inbox: [] };
let toastTimeout;
let routeSequence = 0;
let refreshing = false;
let refreshSequence = 0;
let lastAppliedRefresh = 0;
const timers = new Map();
try {
  for (const [key, deadline] of JSON.parse(localStorage.getItem('zaotai-timers') || '[]')) timers.set(key, deadline);
} catch {}

function notify(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { toast.hidden = true; }, 3600);
}

async function api(path, options = {}) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || '操作失败，请重试。'), { status: response.status });
  return data;
}

const json = (method, body) => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});
const getRoute = () => location.hash.slice(1).split('/');
const findRecipe = id => library.recipes.find(recipe => recipe.id === id);
const findItem = id => library.inbox.find(item => item.id === id);
const navigate = hash => {
  if (location.hash === hash) render();
  else location.hash = hash;
};

function nav(active) {
  const guest=active==='order';
  document.body.classList.toggle('guest',guest);
  const canHost=cloudUrl || !library.readOnly;
  const entries=[['recipes','book','菜谱'],['cook','pot','跟做']];
  if(canHost) entries.push(['table','table','饭桌']);
  if(cloudUrl) entries.push(['add','plus','添加菜谱']);
  else if(!library.readOnly) entries.push(['inbox','inbox','收件箱']);
  navigation.innerHTML=guest?'':entries.map(([key,mark,label])=>`<a href="#${key}" class="nav-link"${active===key?' aria-current="page"':''}>${icon(mark)}${label}</a>`).join('');
  document.querySelector('.header-action').innerHTML=guest?'<span class="badge">宾客点菜</span>':
    canHost&&active!=='table'?`<a href="#table" class="button primary">${icon('table')} 邀请点菜</a>`:'';
  const brand=document.querySelector('.brand');
  if(guest) {brand.removeAttribute('href');brand.removeAttribute('aria-label');}
  else {brand.href='#recipes';brand.setAttribute('aria-label','灶台菜谱首页');}
}

function cloudForm() {
  main.innerHTML = `<header class="page-header"><h1>添加菜谱</h1><p>粘贴抖音链接，或从相册选择视频。</p></header>
    <p id="cloud-auth-status" role="status"></p>
    <form id="cloud-login" class="box fields" hidden>
      <h2>灶台登录</h2>
      <label class="field">灶台口令<input name="passphrase" type="password" autocomplete="current-password" maxlength="128" required></label>
      <button type="submit" class="button primary">登录</button>
    </form>
    <div id="cloud-account" class="form-actions" hidden>
      <span>已登录灶台</span>
      <button id="cloud-logout" type="button" class="button subtle">退出登录</button>
    </div>
    <button id="cloud-auth-retry" type="button" class="button subtle" hidden>重试登录验证</button>
    <form id="cloud-form" class="box fields" hidden>
      <label class="field">抖音分享链接<textarea name="share" maxlength="12000" placeholder="在抖音点分享，再复制链接"></textarea></label>
      <label class="field">视频文件<input name="video" type="file" accept="video/*"></label>
      <button type="submit" class="button primary">提交并整理</button>
      <p id="cloud-status" role="status" aria-live="polite"></p>
      <a id="cloud-result" class="button subtle" hidden>打开新菜谱</a>
    </form>`;
  void refreshCloudAccess();
}

function setCloudAccount(account) {
  if (cloudAccount === account) return;
  cloudAccount = account;
  clearTimeout(cloudTimer);
}

function clearCloudAccount() {
  try {
    if (localStorage.getItem(accountStorageKey) === cloudAccount) localStorage.removeItem(accountStorageKey);
  } catch {}
  try { sessionStorage.removeItem(accountStorageKey); } catch {}
  setCloudAccount('');
}

async function cloudSignIn(form, data) {
  const accountBeforeLogin = cloudAccount;
  const status = main.querySelector('#cloud-auth-status');
  status.textContent = '正在登录…';
  try {
    const { session } = await api(new URL('/v1/login', cloudUrl),
      json('POST', { passphrase: data.get('passphrase') }));
    if (typeof session !== 'string' || !session) throw new Error('登录服务响应异常，请稍后重试。');
    if (cloudAccount !== accountBeforeLogin || !form.isConnected) return;
    try { localStorage.setItem(accountStorageKey, session); } catch {
      try { sessionStorage.setItem(accountStorageKey, session); } catch {}
    }
    setCloudAccount(session);
    form.reset();
    if(getRoute()[0]==='table') return render();
    showCloudAccess('', true);
    if (cloudJobId) void pollCloud();
  } catch (error) { status.textContent = error.message; }
}

function showCloudAccess(message = '', signedIn = false, canRetry = false) {
  main.querySelector('#cloud-auth-status').textContent = message;
  main.querySelector('#cloud-login').hidden = Boolean(cloudAccount);
  main.querySelector('#cloud-account').hidden = !signedIn;
  main.querySelector('#cloud-form').hidden = !signedIn;
  main.querySelector('#cloud-auth-retry').hidden = !canRetry;
}

async function refreshCloudAccess() {
  const form = main.querySelector('#cloud-form');
  if (!form) return;
  const account = cloudAccount;
  if (!account) {
    showCloudAccess();
    return;
  }
  showCloudAccess('正在验证登录…');
  try {
    await cloudApi('/v1/session');
    if (!form.isConnected || account !== cloudAccount) return;
    showCloudAccess('', true);
    if (cloudJobId) void pollCloud();
  } catch (error) {
    if (form.isConnected && account === cloudAccount) showCloudAccess(error.message, false, true);
  }
}

async function cloudApi(path, options = {}) {
  const account = cloudAccount;
  if (!account) throw new Error('请先登录灶台。');
  try {
    const data = await api(new URL(path, cloudUrl), { ...options,
      headers: { ...options.headers, Authorization: 'Bearer ' + account } });
    if (account !== cloudAccount) throw new Error('登录状态已变化。');
    return data;
  } catch (error) {
    if (error.status === 401 && account === cloudAccount) {
      clearCloudAccount();
      const form = main.querySelector('#cloud-form');
      if (form) {
        main.querySelector('#cloud-result').hidden = true;
        main.querySelector('#cloud-status').textContent = '';
        showCloudAccess('灶台登录已过期，请重新登录。');
      }
    }
    throw error;
  }
}

async function submitCloud(formData) {
  const video = formData.get('video');
  const share = formData.get('share').trim();
  if (video.size > 100 * 1024 * 1024) throw new Error('请选择 100 MB 以内的视频。');
  if (!video.size && !share) throw new Error('请填写链接或选择视频。');
  const account = cloudAccount;
  const output = main.querySelector('#cloud-status');
  output.textContent = video.size ? '正在准备上传…' : '正在提交链接…';
  const job = await cloudApi('/v1/jobs', json('POST', { share, size: video.size }));
  if (job.upload) {
    output.textContent = '正在上传视频，请保持页面打开。';
    const upload = new FormData();
    for (const [key, value] of Object.entries(job.upload.fields)) upload.append(key, value);
    upload.append('file', video);
    const reply = await fetch(job.upload.url, { method: 'POST', body: upload });
    if (!reply.ok) throw new Error('视频上传失败，请重试。');
  }
  if (account !== cloudAccount) throw new Error('登录状态已变化，请重新提交。');
  await cloudApi(`/v1/jobs/${job.id}/submit`, { method: 'POST' });
  cloudJobId = job.id;
  try {
    localStorage.setItem('zaotai-cloud-job', cloudJobId);
  } catch {}
  if (output.isConnected) {
    output.textContent = '已提交，可以关闭页面。';
    void pollCloud();
  }
}

async function pollCloud() {
  clearTimeout(cloudTimer);
  const output = main.querySelector('#cloud-status');
  const id = cloudJobId;
  if (!output || !id) return;
  try {
    const job = await cloudApi(`/v1/jobs/${id}`);
    if (id !== cloudJobId || !output.isConnected) return;
    if (job.status === 'failed') { output.textContent = job.message; return; }
    if (job.status === 'published') {
      await refresh();
      if (id !== cloudJobId || !output.isConnected) return;
      if (findRecipe(job.id)) {
        output.textContent = `已发布《${job.title}》`;
        const result = main.querySelector('#cloud-result');
        result.href = `#recipe/${job.id}`;
        result.hidden = false;
        return;
      }
      output.textContent = '整理完成，正在更新菜谱网站。';
    } else if (job.status === 'publishing') {
      output.textContent = job.message || '菜谱已保存，正在等待网页发布。';
    } else {
      output.textContent = job.status === 'processing' ? '正在整理视频，可以关闭页面。' : '已排队，可以关闭页面。';
    }
  } catch (error) {
    if (output.isConnected) output.textContent = error.message;
    return;
  }
  cloudTimer = setTimeout(pollCloud, 10000);
}

const filters = { recipes: {type:'全部',query:''}, cook: {type:'全部',query:''} };
const groups = [
  ['主食',/拌面|汤面|炒面|意面|饭|饺|馄饨|包子|馒头|饼|粥|米粉|米线|面条|面食|拉面|披萨|面包/],
  ['汤羹',/汤$|羹$|煲$|浓汤|炖盅/],
  ['鱼虾',/鱼|虾|蟹|贝|蛤|蚝肉|海鲜|鱿|花甲|三文|龙利|海蜇|带子/],
  ['肉禽',/猪|肉|牛(?!奶|油果)|羊|鸡(?!蛋|精|粉)|鸭(?!蛋)|鹅|鸽|排骨|肋排|里脊|肥肠|腊肠|蹄|五花|凤爪|火腿|培根/],
  ['蛋豆',/蛋|豆腐|腐竹|豆皮|豆干|香干|千张/],
  ['蔬菜',/菜|瓜|茄|菇|笋|萝卜|土豆|藕|青椒|时蔬|木耳|芹|菌|山药|西蓝花|西兰花|西红柿|豆角|豇豆|茭白|莲白|蔬/]
];
function category(recipe) {
  for (const name of [recipe.title,...recipe.ingredients.slice(0,3).map(i=>i.name)]) {
    const match=groups.find(([,pattern])=>pattern.test(name.replace(/鱼香|蚝油|鱼露|鸡汁|牛油|猪油|鸡汤粉/g,'')));
    if (match) return match[0];
  }
  return '其他';
}
function coverArt(recipe, index=0, full=false) {
  const original=recipe.coverUrl;
  const src=(!full&&recipe.thumbUrl)||original;
  const fallback=src!==original?` data-original="${esc(original)}"`:'';
  const preview=/^data:image\/(?:webp|jpeg);base64,[\w+/=]+$/.test(recipe.preview||'')
    ? `<svg class="tiny-cover" aria-hidden="true" viewBox="0 0 48 40" preserveAspectRatio="xMidYMid slice"><image width="48" height="40" href="${recipe.preview}"/></svg>`
    : icon('pot');
  const priority=index<4?'loading="eager" fetchpriority="high"':'loading="lazy" fetchpriority="low"';
  return `<span class="dish-art">${preview}${src?`<img ${priority}${fallback} src="${esc(src)}" alt="" decoding="async">`:''}</span>`;
}
main.addEventListener('error',event=>{
  const image=event.target;
  if (!image.matches('.dish-art img')) return;
  if (image.dataset.original) {
    const original=image.dataset.original;
    delete image.dataset.original;
    image.src=original;
  } else image.hidden=true;
},true);
function byline(recipe) {
  const name=recipe.author?.trim() || '';
  return `<span class="byline${name&&!name.startsWith('@')?' signed':''}" title="${esc(name)}">${esc(name || '未署名')}</span>`;
}
function card(recipe, destination='recipe', index=0) {
  return `<a class="dish" href="#${destination}/${esc(recipe.id)}">${coverArt(recipe,index)}
    <strong>${esc(recipe.title)}</strong><span class="dish-info">${byline(recipe)}<span class="step-count">${recipe.steps.length} 步${destination==='cook'?icon('play'):''}</span></span></a>`;
}
function filterUI() {
  return `<label class="search">${icon('search')}<input id="search" type="search" aria-label="搜索菜名、食材或作者" placeholder="搜菜名、食材、作者"></label>`;
}
function resultsUI() {
  return `<div class="categories" role="group" aria-label="按菜品分类筛选"></div><div class="dishes" id="recipe-list"></div>`;
}
let displayList;
function bindList(source, draw, state={query:'',type:'全部'}, empty='还没有菜谱。') {
  const input=main.querySelector('#search'), bar=main.querySelector('.categories'), list=main.querySelector('#recipe-list');
  input.value=state.query;
  displayList=()=>{
    if(!list.isConnected) return;
    const rows=source();
    const kinds=new Set(rows.map(category));
    if(!kinds.has(state.type)) state.type='全部';
    const types=['全部',...['肉禽','鱼虾','蛋豆','蔬菜','主食','汤羹','其他'].filter(t=>kinds.has(t))];
    const query=state.query.trim().toLocaleLowerCase().replace(/^[@＠]/,'');
    const hits=rows.filter(r=>(state.type==='全部'||category(r)===state.type) &&
      [r.title,r.author || '',...r.ingredients.map(i=>i.name)].some(s=>s.toLocaleLowerCase().includes(query)));
    const buttons=types.map(t=>`<button type="button" data-cat="${t}" aria-pressed="${state.type===t}">${t}</button>`).join('');
    if(bar.innerHTML!==buttons){
      const active=bar.contains(document.activeElement);
      bar.innerHTML=buttons;
      if(active) bar.querySelector('[aria-pressed=true]').focus({preventScroll:true});
    }
    const count=main.querySelector('#recipe-count');
    if(count) count.textContent=`${hits.length} 道`;
    const html=hits.length?hits.map((r,index)=>draw(r,index)).join(''):`<div class="empty">${rows.length?'没找到匹配的菜。<br><button type="button" class="button subtle" data-clear>清除筛选</button>':empty}</div>`;
    if(list.innerHTML!==html) {
      const focused=list.contains(document.activeElement)?document.activeElement.getAttribute('href'):null;
      list.innerHTML=html;
      if(focused) Array.from(list.querySelectorAll('a')).find(a=>a.getAttribute('href')===focused)?.focus({preventScroll:true});
    }
  };
  input.oninput=()=>{state.query=input.value;displayList();};
  bar.onclick=e=>{if(e.target.dataset.cat){state.type=e.target.dataset.cat;displayList();}};
  list.onclick=e=>{if(e.target.closest('[data-clear]')){state.type='全部';input.value=state.query='';input.focus();displayList();}};
  displayList();
}
function refreshRecipeList(){displayList?.();}
function recipes(mode='recipes') {
  const cooking=mode==='cook';
  main.innerHTML=`<section aria-labelledby="recipes-title">
    <header class="catalog-head"><div><h1 id="recipes-title">${cooking?'下厨跟做':'今天吃什么？'}</h1><span id="recipe-count" role="status"></span></div>${filterUI()}</header>
    ${resultsUI()}
    ${library.readOnly || cooking?'':`<div class="form-actions"><a href="#edit/new" class="button link">${icon('plus')} 手动写菜谱</a></div>`}
  </section>`;
  bindList(()=>library.recipes,(r,index)=>card(r,cooking?'cook':'recipe',index),filters[mode],library.readOnly?'还没有可看的菜谱。':'还没有菜谱，先添加一道拿手菜吧。');
}

function inboxItems() {
  const list = main.querySelector('#inbox-list');
  if (!list) return;
  list.innerHTML = library.inbox.length ? library.inbox.map(item => {
    const [label, color] = statuses[item.status];
    const actions = [];
    if (item.status === 'needs-video') {
      actions.push(`<label class="button subtle file-label">${icon('plus')} 补传视频<input type="file" data-upload="${esc(item.id)}" accept="video/mp4,video/quicktime,.mp4,.mov" class="visually-hidden"></label>`);
      actions.push(`<button class="button subtle" type="button" data-retry="${esc(item.id)}">重试</button>`);
      actions.push(`<a href="#edit/inbox/${esc(item.id)}" class="button link">手动整理</a>`);
    }
    if (item.status === 'saved') actions.push(`<a href="#recipe/${esc(item.recipeId)}" class="button primary">看菜谱 ${icon('next')}</a>`);
    return `<article class="box inbox-item"><header><h3>${esc(item.title)}</h3><span class="badge ${color}">${label}</span></header>
      <p>${item.author ? `${esc(item.author)} · ` : ''}${new Date(item.createdAt).toLocaleDateString('zh-CN')}</p>
      ${item.message ? `<p>${esc(item.message)}</p>` : ''}
      <footer>${actions.join('')}${sourceLink(item.sourceUrl, '原视频')}</footer></article>`;
  }).join('') : '<div class="empty">这里还没有收藏。粘贴一条抖音分享文案试试。</div>';
}

function inbox() {
  main.innerHTML = `<header class="page-header"><div><div class="kicker">抖音收藏</div><h1>收件箱</h1><p>粘贴链接就能收藏，整理完成后会自动加入我的菜谱。</p></div></header>
    <form id="share-form" class="box inbox-form">
      <label class="field">抖音分享文案<textarea name="share" required maxlength="12000" placeholder="粘贴从抖音复制的整段文案，或一条视频链接。"></textarea></label>
      <div class="form-actions"><button class="button primary" type="submit">${icon('plus')} 收藏并自动整理</button></div>
    </form>
    <div class="inbox-grid" id="inbox-list" aria-label="收藏列表"></div>`;
  inboxItems();
}

// Checklist lives only in this tab. It never changes the recipe or the shared menu.
function wirePrep(recipe) {
  const list=main.querySelector('.prep-list');
  if (!list) return;
  const key='zaotai-prep:'+recipe.id;
  const boxes=Array.from(list.querySelectorAll('input'));
  const names=recipe.ingredients.map(i=>i.name);
  const status=main.querySelector('#prep-progress');
  const reset=main.querySelector('[data-reset-prep]');
  let undo;
  try {
    const saved=JSON.parse(sessionStorage.getItem(key));
    if(saved && JSON.stringify(saved.names)===JSON.stringify(names)) {
      boxes.forEach((box,i)=>{box.checked=saved.done[i]===true;});
    }
  } catch {}
  function update() {
    const done=boxes.map(box=>box.checked);
    const count=done.filter(Boolean).length;
    status.textContent=count===names.length?'已备齐':`已备 ${count} / ${names.length}`;
    reset.hidden=!count&&!undo;
    reset.textContent=undo?'撤销重置':'重置';
    try {
      if(count) sessionStorage.setItem(key,JSON.stringify({names,done}));
      else sessionStorage.removeItem(key);
    } catch {}
  }
  list.onchange=()=>{undo=null;update();};
  reset.onclick=()=>{
    if(undo) {
      boxes.forEach((b,i)=>{b.checked=undo[i];});
      undo=null;
    } else {
      undo=boxes.map(b=>b.checked);
      boxes.forEach(b=>{b.checked=false;});
    }
    update();
  };
  update();
}

function detail(recipe) {
  const id=esc(recipe.id);
  const count=recipe.steps.length;
  main.innerHTML=`<article class="detail">
    <div class="detail-tools">
      <a href="#recipes" class="back">${icon('back')} 返回菜谱</a>
      ${library.readOnly?'':`<a href="#edit/recipe/${id}" class="button link">${icon('edit')} 编辑</a>`}
      ${sourceLink(recipe.sourceUrl,'看原片')}
    </div>
    <div class="recipe-layout">
      <div class="recipe-side">
        <header class="recipe-intro">
          ${recipe.coverUrl?coverArt(recipe,0,true):''}
          <div><h1>${esc(recipe.title)}</h1>${byline(recipe)}
            <a href="#cook/${id}" class="button primary start-cook">${icon('play')} 开始跟做</a>
          </div>
        </header>
        <section class="prep" aria-labelledby="prep-title">
          <div class="detail-head"><h2 id="prep-title">食材清单</h2>
            <span id="prep-progress" role="status"></span><button type="button" class="button link" data-reset-prep hidden>重置</button>
          </div>
          ${recipe.ingredients.length ? `<ul class="prep-list">${recipe.ingredients.map(item=>
            `<li><label><input type="checkbox" autocomplete="off"><span class="ingredient-name">${esc(item.name)}</span></label></li>`).join('')}</ul>`
            :'<p class="form-note">这道菜还没有食材清单。</p>'}
        </section>
      </div>
      <section class="method" aria-labelledby="steps-title">
        <div class="detail-head"><h2 id="steps-title">做法</h2><span>共 ${count} 步</span></div>
        <ol class="detail-steps">${recipe.steps.map((step,index)=>`
          <li><a href="#cook/${id}/${index}">
            <span class="step-number">${index+1}</span><span><span class="visually-hidden">从这步跟做：</span><span class="instruction">${esc(step.text)}</span>
              ${step.seconds?`<span class="step-timer">${icon('clock')} ${timeLabel(step.seconds)}</span>`:''}</span>
            ${icon('next')}
          </a></li>`).join('')}</ol>
      </section>
    </div>
  </article>`;
  wirePrep(recipe);
}

// Keep fields from old imports on save, even after removing an earlier row.
const editSources = new WeakMap();
function ingredientRow(item = {}, index = -1) {
  return `<div class="entry" data-kind="ingredient" data-original="${index}">
    <input data-field="name" aria-label="食材名" placeholder="食材名" maxlength="100" value="${esc(item.name)}">
    <button type="button" data-remove class="button subtle" aria-label="移除此食材">${icon('close')}</button></div>`;
}
function stepRow(item = {}) {
  return `<div class="entry steps" data-kind="step">
    <textarea data-field="text" aria-label="步骤说明" placeholder="写下做法、火候或熟度" maxlength="2000">${esc(item.text)}</textarea>
    <span class="step-fields"><input data-field="seconds" type="number" min="1" max="86400" inputmode="numeric" aria-label="计时秒数" placeholder="秒数" value="${esc(item.seconds)}">
    ${item.timestamp != null ? `<small>原片 ${stamp(item.timestamp)}</small>` : ''}
    <input data-field="timestamp" type="hidden" value="${esc(item.timestamp)}"></span>
    <button type="button" data-remove class="button subtle" aria-label="移除此步骤">${icon('close')}</button></div>`;
}
function edit(mode, id) {
  const item = mode === 'inbox' ? findItem(id) : null;
  const recipe = mode === 'recipe' ? findRecipe(id) : null;
  if ((mode === 'recipe' && !recipe) || (mode === 'inbox' && !item)) return missing();
  const value = recipe || item?.draft || { title: item?.title === '抖音视频' ? '' : item?.title };
  const back = recipe ? `#recipe/${id}` : item ? '#inbox' : '#recipes';
  main.innerHTML = `<article class="edit"><a class="back" href="${esc(back)}">${icon('back')} 返回</a>
    <header class="page-header"><div><div class="kicker">我的厨房</div><h1>${recipe ? '编辑菜谱' : item ? '手动补充菜谱' : '写菜谱'}</h1></div>${sourceLink(item?.sourceUrl || recipe?.sourceUrl)}</header>
    <form id="recipe-form" data-mode="${esc(mode)}" data-id="${esc(id)}">
      <section class="box fields">
        <label class="field">菜名<input name="title" required maxlength="100" value="${esc(value.title)}"></label>
      </section>
      <section class="box"><h2>食材</h2><div id="edit-ingredients" class="entries">${(value.ingredients?.length ? value.ingredients : [{}]).map(ingredientRow).join('')}</div>
        <div class="form-actions"><button type="button" class="button subtle" data-add="ingredient">${icon('plus')} 加食材</button></div></section>
      <section class="box"><h2>步骤</h2><div id="edit-steps" class="entries">${(value.steps?.length ? value.steps : [{}]).map(stepRow).join('')}</div>
        <p class="form-note">有明确时长的步骤可填写秒数，跟做时可以一键计时。</p>
        <div class="form-actions"><button type="button" class="button subtle" data-add="step">${icon('plus')} 加步骤</button></div></section>
      <button class="button primary" type="submit">${icon('check')} 存入我的菜谱</button>
    </form></article>`;
  editSources.set(main.querySelector('#recipe-form'),value);
}

function updateTimer() {
  const timer = main.querySelector('[data-timer]');
  if (!timer) return;
  const deadline = timers.get(timer.dataset.timer);
  const remaining = deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : Number(timer.dataset.seconds);
  timer.querySelector('strong').textContent = deadline && !remaining ? '时间到' : stamp(remaining);
  timer.querySelector('[data-start]').textContent = deadline && remaining ? '重新计时' : '开始计时';
  timer.querySelector('[data-reset]').hidden = !deadline;
}

function cook(id, stepIndex) {
  if (!id) return recipes('cook');
  const recipe = findRecipe(id);
  if (!recipe) return missing();
  const count = recipe.steps.length;
  const index = Math.min(count - 1, Math.max(0, Number.parseInt(stepIndex, 10) || 0));
  const step = recipe.steps[index];
  main.innerHTML = `<article class="cook"><a href="#recipe/${esc(id)}" class="back">${icon('back')} 看食材和全部步骤</a>
    <header class="page-header"><div><div class="kicker">下厨跟做</div><h1>${esc(recipe.title)}</h1></div>
    <span class="badge">${index + 1} / ${count}</span></header>
    <progress class="cook-progress" value="${index + 1}" max="${count}" aria-label="做菜进度"></progress>
    <section class="box"><h2>步骤 ${index + 1}</h2><p>${esc(step.text)}</p>
    ${step.timestamp != null ? `<small>原片约 ${stamp(step.timestamp)}</small>` : ''}
    ${step.seconds ? `<div class="timer" data-timer="${esc(id)}/${index}" data-seconds="${esc(step.seconds)}">
      ${icon('clock')}<strong>${stamp(step.seconds)}</strong><button type="button" class="button primary" data-start>开始计时</button>
      <button type="button" class="button subtle" data-reset hidden>重置</button></div>` : ''}</section>
    <div class="cook-controls">${index ? `<a class="button subtle" href="#cook/${esc(id)}/${index - 1}">${icon('back')} 上一步</a>` :
      '<button class="button subtle" disabled>上一步</button>'}
    ${index < count - 1 ? `<a class="button primary" href="#cook/${esc(id)}/${index + 1}">下一步 ${icon('next')}</a>` :
      `<a class="button primary" href="#recipe/${esc(id)}">${icon('check')} 完成跟做</a>`}</div></article>`;
  updateTimer();
}

function missing() {
  main.innerHTML = '<div class="empty">找不到这道菜或收藏。<br><a href="#recipes" class="button subtle">返回我的菜谱</a></div>';
}

// The share link identifies a table, never the host session or a diner's ballot.
let tableTimer;
const TABLE_ID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const localGuests=new Map();
function dinerId(id) {
  const key='zaotai-diner-'+id;
  try {
    const stored=localStorage.getItem(key);
    if (TABLE_ID.test(stored)) return stored;
  } catch {}
  if (!localGuests.has(id)) {
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    const value=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/,'$1-$2-$3-$4-$5');
    localGuests.set(id,value);
    try {localStorage.setItem(key,value);} catch {notify('浏览器不允许存储，刷新后无法修改本次点菜。');}
  }
  return localGuests.get(id);
}
async function menuCall(path,body={},host=false) {
  const url='/v1/tables'+path;
  const options={...json('POST',body),signal:AbortSignal.timeout(12000),cache:'no-store'};
  try {
    return await (host && cloudUrl ? cloudApi(url,options) : api(new URL(url,cloudUrl||location.origin),options));
  } catch(error) {
    if(error.status===404) throw new Error('点菜服务尚未开启，请联系主厨。');
    if(!error.status) throw new Error('暂时连接不上饭桌，请检查网络后重试。');
    throw error;
  }
}
const timeOf=ms=>new Date(ms).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
function tableFailure(error,guest) {
  clearTimeout(tableTimer);
  if(!guest && cloudUrl && error.status===401) return tableLogin();
  main.innerHTML=`<div class="empty" role="alert">${esc(error.message)}<br>${error.status===410?
    (guest?'': '<a href="#table/new" class="button primary">重新开桌</a>'):
    '<button class="button subtle" id="retry-table">重试</button>'}</div>`;
  main.querySelector('#retry-table')?.addEventListener('click',render);
}
function tableLogin() {
  main.innerHTML=`<header class="page-header"><div><h1>邀请朋友点菜</h1><p>登录后，挑几道拿手菜发给朋友。朋友打开链接就能点，不需要口令。</p></div></header>
    <form id="cloud-login" class="box fields"><label class="field">灶台口令<input name="passphrase" type="password" autocomplete="current-password" maxlength="128" required></label>
    <p id="cloud-auth-status" role="status"></p><button type="submit" class="button primary">登录并进入饭桌</button></form>`;
}
async function openTable(guest,id) {
  const seq=routeSequence;
  if (!guest && cloudUrl && !cloudAccount) return tableLogin();
  main.innerHTML='<p role="status" class="loading">正在打开饭桌…</p>';
  try {
    if(!guest && !id) {
      const latest=await menuCall('/current',{},true);
      if(seq!==routeSequence) return;
      if(!latest.id) return picker();
      id=latest.id;
    }
    if(!guest && id==='new') return picker();
    if(!TABLE_ID.test(id)) throw Object.assign(new Error('菜单链接不完整，请重新打开分享链接。'),{status:410});
    const who=guest?{guest:dinerId(id)}:{};
    const snapshot=await menuCall('/'+id,who,!guest);
    if(seq!==routeSequence) return;
    if(snapshot.ids.some(dish=>!findRecipe(dish))) {
      main.innerHTML='<div class="empty">菜谱还没同步完整。<br><button class="button primary" id="sync-again">重新加载</button></div>';
      main.querySelector('#sync-again').onclick=()=>location.reload();return;
    }
    liveTable(snapshot,guest,who,seq);
  } catch(error) { if(seq===routeSequence) tableFailure(error,guest); }
}
function picker(snapshot=null) {
  const guest=Boolean(snapshot);
  const ids=new Set(snapshot?.mine||[]);
  const rows=guest?snapshot.ids.map(findRecipe):library.recipes;
  const label=guest?'想吃哪几道？':'挑几道拿手菜';
  main.innerHTML=`<header class="catalog-head"><div><h1>${label}</h1><span id="recipe-count" role="status"></span></div>${filterUI()}</header>
    <p class="table-note">${guest?`每道菜每人点一次，可在本机改选。${timeOf(snapshot.expires)} 截止。`:'选中后生成菜单，拿到链接的人都能点菜。24 小时后失效。'}</p>
    ${guest?'<p class="sync" id="sync" role="status"></p>':''}${resultsUI()}
    <div class="order-bar"><div><button type="button" id="review-picks" aria-pressed="false"><strong id="selection"></strong> <span id="review-label"></span><small id="selection-info"></small></button><button class="button primary" id="confirm-picks"></button></div></div>
    `;
  const action=main.querySelector('#confirm-picks');
  const info=main.querySelector('#selection-info');
  const review=main.querySelector('#review-picks');
  const filters={query:'',type:'全部'};
  let previous=null;
  review.onclick=()=>{
    const search=main.querySelector('#search');
    if(previous) {Object.assign(filters,previous);previous=null;}
    else {previous={...filters};filters.type='全部';filters.query='';}
    search.value=filters.query;
    search.closest('.search').hidden=Boolean(previous);
    main.querySelector('.categories').hidden=Boolean(previous);
    main.querySelector('h1').textContent=previous?'已选菜品':label;
    displayList();window.scrollTo(0,0);
  };
  let busy=false;
  const dirty=()=>!guest || snapshot.mine.length!==ids.size || snapshot.mine.some(id=>!ids.has(id));
  function sync() {
    const closed=snapshot?.closed;
    review.disabled=!ids.size&&!previous;
    review.setAttribute('aria-pressed',String(Boolean(previous)));
    main.querySelector('#review-label').textContent=previous?'返回菜单':ids.size?'查看已选':'';
    main.querySelector('#selection').textContent=closed?'已暂停点菜':`已选 ${ids.size} 道`;
    info.textContent=guest?(closed?'等待主厨重新开放':!dirty()&&ids.size?'已送到厨房，可改选':(snapshot.mine.length?'本次将替换上次选择':'选好后再提交')):'仅分享选中的菜';
    action.textContent=busy?'正在提交…':!guest?'生成菜单':closed?'暂停点菜':!dirty()&&ids.size?'已提交':snapshot.mine.length?(ids.size?'更新点菜':'撤回点菜'):'确认点菜';
    action.disabled=busy||closed||(!ids.size&&!snapshot?.mine.length)||!dirty();
    for (const button of main.querySelectorAll('[data-pick]')) {
      const chosen=ids.has(button.dataset.pick);
      button.disabled=busy||Boolean(closed);
      button.setAttribute('aria-pressed',String(chosen));
      const count=snapshot?.counts[button.dataset.pick];
      button.querySelector('.pick-label').textContent=chosen?'已选':count?`${count} 人想吃`:guest?'想吃':'选入菜单';
    }
  }
  function draw(r,index) {
    return `<button type="button" class="dish pick" data-pick="${esc(r.id)}" aria-pressed="${ids.has(r.id)}">${coverArt(r,index)}<strong>${esc(r.title)}</strong>
      <span class="dish-info">${byline(r)}<span class="pick-label"></span>${icon('plus')}${icon('check')}</span></button>`;
  }
  bindList(()=>previous?rows.filter(r=>ids.has(r.id)):rows,draw,filters,'还没选菜。点下方「返回菜单」继续挑选。');
  const list=main.querySelector('#recipe-list');
  list.addEventListener('click',e=>{
    const btn=e.target.closest('[data-pick]');if(!btn||busy||snapshot?.closed)return;
    const id=btn.dataset.pick;
    if(ids.has(id)) ids.delete(id);
    else if(ids.size>=60) return notify('一桌最多 60 道菜。');
    else ids.add(id);
    if(previous){
      const index=[...list.children].indexOf(btn);
      displayList();
      (list.querySelectorAll('button')[index]||review).focus({preventScroll:true});
    } else sync();
  });
  const redraw=displayList;
  displayList=()=>{redraw();sync();};
  sync();
  action.onclick=async()=>{
    if(action.disabled) return;
    busy=true;sync();
    try {
      const data={ids:Array.from(ids)};
      if(!guest) {
        const created=await menuCall('',data,true);
        if(action.isConnected) navigate('#table/'+created.id);
      } else {
        const updated=await menuCall('/'+snapshot.id+'/vote',{...data,guest:dinerId(snapshot.id)});
        if(!action.isConnected) return;
        Object.assign(snapshot,updated);
        notify(ids.size?'已送到厨房，想换菜可以直接改选。':'已撤回点菜，可以重新选择。');
      }
    } catch(error) {
      if(!action.isConnected)return;
      if(error.status===410||error.status===401) return tableFailure(error,guest);
      notify(error.message);
    } finally {busy=false;if(action.isConnected) sync();}
  };
  return fresh=>{
    const followServer=fresh && !dirty() && !busy && fresh.mine.join()!==snapshot.mine.join();
    if(fresh) Object.assign(snapshot,fresh);
    if(followServer){ids.clear();for(const id of snapshot.mine)ids.add(id);displayList();}
    else sync();
  };
}
function kitchen(state) {
  const link=new URL(location.pathname,location.origin);link.hash='order/'+state.id;
  main.innerHTML=`<header class="page-header"><div><h1 class="table-title">这一桌吃什么？</h1><p id="sync" class="sync" role="status"></p></div>
    <button type="button" class="button subtle" id="toggle-order"></button></header>
    <div class="banquet"><aside class="invite"><h2>邀请朋友点菜</h2>
    <p>${cloudUrl?'拿到链接就能点菜，无需口令。':'本机预览，链接仅在当前电脑有效。'}<br>有效至 ${timeOf(state.expires)}</p>
    <input id="share-url" aria-label="宾客点菜链接" readonly value="${esc(link.href)}">
    <div class="share-actions"><button id="copy-url" class="button primary">复制链接</button><a class="button subtle" href="${esc(link.href)}" target="_blank" rel="noopener">查看菜单 ${icon('link')}</a></div>
    <a class="button link" id="another" href="#table/new" hidden>另开一桌 ${icon('next')}</a></aside>
    <section class="tally"><div class="tally-head"><h2>点菜汇总</h2><span id="party-count" role="status"></span></div><div id="orders"></div></section></div>`;
  main.querySelector('#copy-url').onclick=async()=>{
    try{await navigator.clipboard.writeText(link.href);notify('已复制宾客链接。');}
    catch{const input=main.querySelector('#share-url');input.focus();input.select();notify('已选中链接，请手动复制。');}
  };
  const toggle=main.querySelector('#toggle-order');
  let version=-1;
  function sync(){
    if(version===state.version)return;
    version=state.version;
    toggle.textContent=state.closed?'重新开放':'暂停点菜';
    main.querySelector('#another').hidden=!state.closed;
    main.querySelector('#party-count').textContent=state.people?`${state.people} 人已点`:'等待朋友点菜';
    const focus=document.activeElement?.getAttribute('data-cook');
    const orders=main.querySelector('#orders');
    orders.innerHTML=state.ids.slice().sort((a,b)=>state.counts[b]-state.counts[a]).map((id,index)=>{
      const r=findRecipe(id);
      return `<a href="#cook/${id}" data-cook="${id}" class="order-row">${coverArt(r,index)}<span><strong>${esc(r.title)}</strong>${byline(r)}<small data-total>${state.counts[id]?`${state.counts[id]} 人想吃`:'还没人点'}</small></span><span>跟做 ${icon('next')}</span></a>`;
    }).join('');
    if(focus) orders.querySelector(`[data-cook="${focus}"]`)?.focus({preventScroll:true});
  }
  toggle.onclick=async()=>{
    toggle.disabled=true;
    try{
      const data=await menuCall('/'+state.id+(state.closed?'/open':'/close'),{},true);
      if(!toggle.isConnected)return;
      Object.assign(state,data);sync();
      main.querySelector('#sync').textContent=state.closed?'已暂停点菜，已点记录保留。':'已开放点菜，每 5 秒同步。';
    } catch(e){if(toggle.isConnected) e.status===401?tableFailure(e,false):notify(e.message);}
    finally{toggle.disabled=false;}
  };
  sync();return sync;
}
function liveTable(state,guest,who,seq) {
  const sync=guest?picker(state):kitchen(state);
  const status=main.querySelector('#sync');
  const label=()=>state.closed?'主厨已暂停点菜，已点记录保留。':guest?`${state.people} 人已点 · 每 5 秒同步`:'点菜中 · 每 5 秒同步';
  status.textContent=label();
  async function pollTable() {
    if(seq!==routeSequence)return;
    if(!document.hidden) {
      try {
        const fresh=await menuCall('/'+state.id,who,!guest);
        if(seq!==routeSequence)return;
        if(fresh.version>=state.version) {
          if(guest) sync(fresh);
          else {Object.assign(state,fresh);sync();}
          if(status.textContent!==label()) status.textContent=label();
        }
      } catch(e){
        if(seq!==routeSequence)return;
        if(e.status===410 || e.status===401)return tableFailure(e,guest);
        status.textContent='连接中断，正在重试。当前显示上次同步结果。';
      }
    }
    if(seq===routeSequence) tableTimer=setTimeout(pollTable,5000);
  }
  tableTimer=setTimeout(pollTable,5000);
}

function render() {
  clearTimeout(tableTimer);
  routeSequence += 1;
  displayList=null;
  clearTimeout(cloudTimer);
  const [page, first, second] = getRoute();
  if ((page==='table'||page==='order') && (cloudUrl || !library.readOnly)) {
    nav(page);void openTable(page==='order',first);return;
  }
  if (library.readOnly && ['inbox', 'edit'].includes(page)) {
    navigate('#recipes');
    return;
  }
  nav(page === 'inbox' || (page === 'edit' && first === 'inbox') ? 'inbox' : ['cook', 'add'].includes(page) ? page : 'recipes');
  if (page === 'inbox') inbox();
  else if (page === 'add' && cloudUrl) cloudForm();
  else if (page === 'recipe') findRecipe(first) ? detail(findRecipe(first)) : missing();
  else if (page === 'edit') edit(first, second);
  else if (page === 'cook') cook(first, second);
  else recipes();
}

// Only public Pages lists; do not cache private local data, inbox or table orders.
const pageCache=cloudUrl && document.querySelector('meta[name="recipe-library"]')
  ? 'zaotai-catalog-v1:'+location.pathname : '';
function cachedCatalog() {
  if (!pageCache) return null;
  try {
    const saved=JSON.parse(localStorage.getItem(pageCache));
    if (saved && Date.now()-saved.at < 86400000 && Array.isArray(saved.recipes) && saved.recipes.length) {
      return {readOnly:true,inbox:[],recipes:saved.recipes};
    }
  } catch {}
  return null;
}
async function refresh() {
  const sequence=++refreshSequence;
  const options={cache:'no-cache'};
  const [result,cloud]=await Promise.all([
    api(libraryUrl,options),
    pageCache ? api(new URL('./cloud/library.json',import.meta.url), options).catch(()=>null) : null
  ]);
  if (sequence < lastAppliedRefresh) return;
  lastAppliedRefresh=sequence;
  if (result.readOnly && pageCache) {
    const available=Array.isArray(cloud?.recipes);
    const old=available?[]:cachedCatalog()?.recipes.filter(r=>r.coverUrl?.startsWith('./cloud/covers/'))||[];
    const rows=available?cloud.recipes:old;
    const cloudIds=new Set(rows.map(r=>r.id));
    result.recipes=[...rows,...result.recipes.filter(r=>!cloudIds.has(r.id))];
    if (available) {
      try {
        const recipes=result.recipes.filter(r=>r.id!==sampleId);
        const data=JSON.stringify({at:Date.now(),recipes});
        if(data.length<1000000) localStorage.setItem(pageCache,data);
        else localStorage.removeItem(pageCache);
      } catch {}
    }
  }
  result.recipes=result.recipes.filter(r=>r.id!==sampleId);
  library = result;
  if (!library.readOnly && getRoute()[0] === 'inbox' && !main.querySelector('[data-upload]:focus')) inboxItems();
  refreshRecipeList();

}

main.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const submit = form.querySelector('[type="submit"]');
  if (!submit || submit.disabled) return;
  const data = new FormData(form);
  const sequence = routeSequence;
  submit.disabled = true;
  try {
    if (form.id === 'cloud-login') await cloudSignIn(form, data);
    else if (form.id === 'cloud-form') await submitCloud(data);
    else if (form.id === 'share-form') {
      const item = await api('/api/inbox', json('POST', { share: data.get('share') }));
      form.reset();
      await refresh();
      notify(item.status === 'queued' ? '已收藏，整理完成后会自动存入菜谱。' : '这条视频已经收藏。');
    } else if (form.id === 'recipe-form') {
      const inputs = (kind, fields) => [...form.querySelectorAll(`[data-kind="${kind}"]`)].map(row =>
        Object.fromEntries(fields.map(field => [field, row.querySelector(`[data-field="${field}"]`).value])));
      const original = editSources.get(form);
      const ingredients = [...form.querySelectorAll('[data-kind="ingredient"]')].map(row=>{
        const name=row.querySelector('[data-field="name"]').value.trim();
        const prior=original?.ingredients?.[Number(row.dataset.original)];
        return prior?.name===name ? {name,amount:prior.amount} : {name};
      });
      const steps = inputs('step', ['text', 'seconds', 'timestamp']).map(step => ({
        text: step.text, seconds: step.seconds ? Number(step.seconds) : null,
        timestamp: step.timestamp ? Number(step.timestamp) : null
      }));
      const { mode, id } = form.dataset;
      const recipe = await api(mode === 'recipe' ? `/api/recipes/${id}` : '/api/recipes',
        json(mode === 'recipe' ? 'PUT' : 'POST', {
          title: data.get('title'), summary: original?.summary, notes: original?.notes, ingredients, steps,
          importId: mode === 'inbox' ? id : undefined
        }));
      await refresh();
      if (sequence === routeSequence) navigate(`#recipe/${recipe.id}`);
      notify('已存入我的菜谱。');
    }
  } catch (error) { notify(error.message); }
  finally { submit.disabled = false; }
});

main.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.id === 'cloud-logout') {
    clearCloudAccount();
    main.querySelector('#cloud-result').hidden = true;
    main.querySelector('#cloud-status').textContent = '';
    showCloudAccess('已退出登录。');
  }
  if (button.id === 'cloud-auth-retry') void refreshCloudAccess();
  if (button.hasAttribute('data-remove')) button.closest('.entry').remove();
  if (button.dataset.add) {
    const ingredient = button.dataset.add === 'ingredient';
    const list = main.querySelector(ingredient ? '#edit-ingredients' : '#edit-steps');
    const limit = ingredient ? 60 : 180;
    if (list.children.length >= limit) return notify(`最多添加 ${limit} 项。`);
    list.insertAdjacentHTML('beforeend', ingredient ? ingredientRow() : stepRow());
    list.lastElementChild.querySelector('input,textarea').focus();
  }
  if (button.dataset.retry) {
    button.disabled = true;
    try {
      await api(`/api/inbox/${button.dataset.retry}/retry`, { method: 'POST' });
      await refresh();
      notify('已重新排队。');
    } catch (error) { notify(error.message); }
    finally { button.disabled = false; }
  }
  const timer = button.closest('[data-timer]');
  if (timer && (button.hasAttribute('data-start') || button.hasAttribute('data-reset'))) {
    if (button.hasAttribute('data-start')) timers.set(timer.dataset.timer, Date.now() + Number(timer.dataset.seconds) * 1000);
    else timers.delete(timer.dataset.timer);
    try { localStorage.setItem('zaotai-timers', JSON.stringify([...timers])); } catch {}
    updateTimer();
  }
});

main.addEventListener('change', async event => {
  const input = event.target;
  if (!input.dataset.upload || !input.files?.[0]) return;
  const file = input.files[0];
  if (file.size > 100 * 1024 * 1024) {
    notify('请选择 100 MB 以内的视频。');
    input.value = '';
    return;
  }
  input.disabled = true;
  try {
    await api(`/api/inbox/${input.dataset.upload}/video`, { method: 'POST', body: file });
    await refresh();
    notify('视频已上传，整理完成后会自动存入菜谱。');
  } catch (error) { notify(error.message); }
  finally {
    input.value = '';
    input.disabled = false;
    if (getRoute()[0] === 'inbox') inboxItems();
  }
});

async function poll() {
  if (refreshing || document.hidden || !library.inbox.some(item => ['queued', 'processing'].includes(item.status))) return;
  refreshing = true;
  try { await refresh(); } catch {}
  finally { refreshing = false; }
}

window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage || (event.key !== accountStorageKey && event.key !== null)) return;
  try { sessionStorage.removeItem(accountStorageKey); } catch {}
  setCloudAccount(event.newValue || '');
  if(getRoute()[0]==='table') render();
  else void refreshCloudAccess();
});

window.addEventListener('hashchange', () => {
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  main.focus({ preventScroll: true });
  if (['recipes', 'inbox', 'cook'].includes(getRoute()[0])) void refresh().catch(() => {});
});
document.addEventListener('visibilitychange', () => { updateTimer(); void poll(); });
setInterval(updateTimer, 250);
setInterval(poll, 2400);
const [initialPage, initialId]=getRoute();
const savedCatalog=(!initialPage || initialPage==='recipes' || (initialPage==='cook' && !initialId)) ? cachedCatalog() : null;
if (savedCatalog) {
  library=savedCatalog;
  render();
  void refresh().catch(()=>notify('暂时无法更新，正在显示上次的菜谱。'));
} else try {
  await refresh();
  render();
} catch (error) {
  main.innerHTML = `<div class="empty">暂时打开不了菜谱本。<br><a class="button subtle" href="${esc(location.pathname)}">重新加载</a></div>`;
  notify(error.message);
}
