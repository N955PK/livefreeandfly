"""Run with python3 tools/feed.test.py and Playwright. All records are fictional.
The test substitutes the native bridge, including decryption, not the feed UI.
"""
from pathlib import Path
import os
import shutil
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
INIT = r"""
(()=>{
localStorage.setItem('slate-ack','1');
const names={alex:'Alex Rivera',maya:'Maya Chen',sam:'Sam Patel',eli:'Eli Torres',bad:'Unverified'};
const profiles=Object.fromEntries(Object.keys(names).map(n=>[n,{username:n,name:names[n],user:n+'-id',hometown:n==='maya'?'Seattle, WA':'',diveCount:1}]));
const image=document.createElement('canvas').toDataURL();
const dive={photos:[image,image],id:'demo',site:'Eagle Ray Wall',place:'Cozumel, Mexico',lat:20.53661,lon:-86.9396,start:'2026-05-20T10:00',duration:47,tMin:27,notes:'A ray in the sand',profile:[[0,0,27],[300,15,27],[1800,18,27],[2820,0,27]],maxDepth:18,buddy:'Private',gearIds:['private']};
localStorage.setItem('tidemark-v1',JSON.stringify({dives:[dive],gear:[],sites:[],settings:{me:profiles.alex,buddies:['maya']}}));
const records=window.records=[],add=(type,name,creator,fields)=>records.push({type,name,creator:creator+'-id',fields});
for(const [n,p] of Object.entries(profiles)){
 add('Diver','u.'+n,n,p);add('FeedKey','fk.'+n,n,{key:n+'-key'})
}
for(const [from,to] of [['maya','alex'],['alex','maya'],['maya','sam'],['sam','maya'],['alex','bad']])add('Link','b.'+from+'.'+to,from,{from,to});
add('Link','b.bad.alex','sam',{from:'bad',to:'alex'});
const id='sf.d.'+'a'.repeat(32);
const item=(name,actor,kind,body,keys)=>records.push({name,type:'FeedItem',fields:{actor,owner:'maya',kind,thread:id},creator:actor+'-id',body:JSON.stringify(body),keys,revision:'1',created:Date.now()-600000});
item(id,'maya','post',{site:'Whalers Cove',area:'Point Lobos, CA',pin:{lat:36.520294,lon:-121.940385},water:12,mins:47,samples:[0,5,25,45,46,44,50,35,30,25,8,0],note:'A harbor seal followed us through the kelp.'});
item(id+'.sam','sam','activity',{like:true,comments:[{id:'b'.repeat(32),text:'How was the visibility?',at:Date.now()-300000}]});
item(id+'.maya','maya','activity',{shells:['b'.repeat(32)]});
item(id+'.bad','bad','activity',{like:true});
window.writes=[];
window.Capacitor={isNativePlatform:()=>true,registerPlugin:n=>n==='SlatePublish'?{
 me:async()=>({user:'alex-id'}),feedKey:async()=>({key:'alex-key'}),
 lookup:async({names})=>({records:records.filter(x=>names.includes(x.name))}),
 query:async({type,filters})=>({records:records.filter(r=>r.type===type&&filters.every(f=>f.op==='text'?r.fields[f.f].toLowerCase().includes(f.v.toLowerCase()):r.fields[f.f]===f.v))}),
 save:async r=>add(r.type,r.name,'alex',r.fields),
 remove:async({names})=>{for(const k of names){const i=records.findIndex(x=>x.name===k);if(i>=0)records.splice(i,1)}},
 feedIndex:async({owner,byActor})=>{
  if(window.failIndex)throw Error("Offline")
  if(window.pauseIndex){
   window.reads++;
   await new Promise(resolve=>{const prev=window.releaseIndex;window.releaseIndex=()=>{window.pauseIndex=false;prev?.();resolve()}})
  }
  return {records:records.filter(r=>r.type==='FeedItem'&&r.fields[byActor?'actor':'owner']===owner)}
 },
 feedRead:async({name})=>{window.readCount=(window.readCount||0)+1;return records.find(r=>r.name===name)},
 feedWrite:async r=>{
  const {name,actor,owner,thread,kind}=r;
  if(window.pauseWrite)await new Promise(resolve=>window.releaseWrite=()=>{window.pauseWrite=false;resolve()});
  if(kind==='post'&&window.offlineOnce){window.offlineOnce=false;throw Error('Offline')}
  const old=records.find(x=>x.name===name);
  if(old?.revision!==r.revision)throw Error('Stale update');
  const row=old||{name,type:'FeedItem',fields:{actor,owner,thread,kind},creator:'alex-id',created:Date.now()};
  Object.assign(row,{keys:r.keys,body:r.body,archive:r.archive,revision:String(1+(+r.revision||0))});
  if(!old)records.push(row);writes.push(r);return {revision:row.revision,created:row.created}
 }
}:null};
})();
"""


def onboarding(browser, scenario):
    theme = 'dark' if scenario == 'existing' else 'light'
    page = browser.new_page(viewport={'width': 390, 'height': 844}, color_scheme=theme,
                            has_touch=True, is_mobile=True, reduced_motion='reduce')
    page.set_default_timeout(4500)
    page.route('https://slate.test/**', lambda r: r.fulfill(path=ROOT / (r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    if scenario != 'web':
        page.add_init_script("window.scenario='" + scenario + "';" + """
          window.saved=[];window.alertCalls=[];
          window.Capacitor={isNativePlatform:()=>true,registerPlugin:n=>n==='SlatePublish'?{
            alerts:async opts=>{alertCalls.push(opts);return {enabled:!!opts.profile}},
            me:async()=>({user:'owner'}),
            query:async({type})=>{
              if(scenario==='offline')throw Error('Offline');
              return {records:type==='Diver'&&scenario==='existing'?
                [{type,name:'u.alex',creator:'owner',fields:{username:'alex',name:'Alex Rivera',diveCount:42}}]:[]}
            },
            save:async r=>saved.push(r),lookup:async()=>({records:[]})
          }:null};
        """)
    page.goto('https://slate.test/')
    page.locator('#splash').wait_for(state='hidden')
    page.tap('#modalRoot [data-act=modal-ok]')
    prompt = page.locator('#modalRoot .profile-choice')
    if scenario == 'web':
        assert not prompt.count()
        page.close()
        return
    assert page.evaluate("alertCalls.filter(c=>c.launch).length===1 && alertCalls[0].launch && !alertCalls[0].profile")
    if scenario == 'offline':
        prompt.get_by_text('Try again').wait_for()
        assert not prompt.get_by_text('Create profile').count()
        page.evaluate("window.scenario='new'")
        prompt.get_by_text('Try again').tap()
    existing = scenario == 'existing'
    primary = 'Done' if existing else 'Create profile'
    prompt.get_by_text(primary).wait_for()
    assert not page.evaluate('saved.length')
    if existing:
        assert page.evaluate("alertCalls.some(c=>c.profile==='alex' && !c.launch)")
        assert 'Alex Rivera' in page.locator('#modalRoot').inner_text()
        assert prompt.locator('button').count() == 1
    if 'SLATE_SHOTS' in os.environ and scenario in ('existing','new'):
        page.screenshot(path=str(Path(os.environ['SLATE_SHOTS']) / f'first-{scenario}.png'))
    if scenario == 'new':
        prompt.get_by_text(primary).tap()
        page.locator('.modal.gone').wait_for(state='detached')
        page.fill('#bd-name','Sam Patel')
        assert not page.evaluate('saved.length')
        page.tap('[data-act=bud-create]')
        page.wait_for_selector('.buddy-summary')
        assert page.evaluate("alertCalls.some(c=>c.profile && !c.launch)")
        assert page.evaluate("saved.filter(r=>r.type==='Diver').length") == 1
    else:
        prompt.get_by_text('Done' if existing else 'Skip for now').tap()
        page.reload()
        page.locator('#splash').wait_for(state='hidden')
        assert not page.locator('#modalRoot .modal').count()
        assert not page.evaluate('saved.length')
    page.close()
    print(scenario, 'passed')


def fingerprint(browser, theme):
    page = browser.new_page(viewport={'width': 390, 'height': 844}, color_scheme=theme,
                            has_touch=True, is_mobile=True, reduced_motion='reduce')
    page.set_default_timeout(5000)
    page.route('https://slate.test/**', lambda r: r.fulfill(path=ROOT / (r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    page.add_init_script(INIT + """
    const log = JSON.parse(localStorage.getItem('tidemark-v1'));
    log.dives = [];
    log.settings.me.diveCount = 0;
    localStorage.setItem('tidemark-v1', JSON.stringify(log));
    """)
    def show():
        page.goto('https://slate.test/#buddies')
        page.locator('#splash').wait_for(state='hidden')
        page.tap('[data-tab=buddies]')
        page.wait_for_selector('.buddy-summary canvas')
    def art():
        return page.locator('.buddy-summary canvas').evaluate('c=>c.toDataURL()')
    show()
    assert page.evaluate("""()=>{
      const curves=buddyTraces(ME().username);
      return S.dives.length===0 && new Set(BUDDY_CURVES).size===50 &&
        BUDDY_CURVES.every(c=>/^[A-Z]{65}$/.test(c)) &&
        curves.length===10 && curves.every(c=>c.length===33 && Math.max(...c)>Math.min(...c))
    }""")
    original = art()
    if 'SLATE_SHOTS' in os.environ:
        page.screenshot(path=str(Path(os.environ['SLATE_SHOTS']) / f'fingerprint-{theme}.png'))
    page.evaluate('window.savedArt=BUD.art.canvas')
    page.tap('[data-tab=requests]')
    page.tap('[data-tab=buddies]')
    assert page.evaluate('BUD.art.canvas===window.savedArt') and art()==original
    page.reload()
    show()
    assert art()==original
    page.evaluate("""()=>{
      S.settings.me.name='New Name';
      S.dives.push({id:'new',start:'2026-05-12T08:00',duration:24,profile:[[0,0],[60,9],[1440,0]]});
      save();BUD.art=null;render()
    }""")
    assert art()==original
    page.evaluate("S.settings.me.username='another';render()")
    assert art()!=original
    page.close()
    print('fingerprint', theme, 'passed')


def bridge_and_keyboard(browser):
    page = browser.new_page(viewport={'width':390,'height':844}, is_mobile=True, has_touch=True)
    page.set_default_timeout(5500)
    page.route('https://slate.test/**',lambda r:r.fulfill(path=ROOT/(r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    page.add_init_script(INIT + """
      const register=Capacitor.registerPlugin;
      window.registrations={};
      Capacitor.Plugins={SlateWhere:{status:async()=>({state:'ask'})}};
      Capacitor.registerPlugin=name=>{
        registrations[name]=(registrations[name]||0)+1;
        return register(name);
      };
    """)
    page.goto('https://slate.test/#dives')
    page.locator('#splash').wait_for(state='hidden')
    assert page.evaluate("pubP()===pubP() && registrations.SlatePublish===1")
    assert page.evaluate("nativePlugin('SlateWhere')===Capacitor.Plugins.SlateWhere && !registrations.SlateWhere")
    page.tap('#strip [data-act=search-slate]')
    page.fill('#search-all','Eagle')
    page.evaluate("""document.querySelector('#search-all').addEventListener('blur',e=>{
      window.blurredInSheet=!!e.target.closest('#sheetRoot');
    })""")
    page.evaluate('closeSheet()')
    assert page.evaluate('window.blurredInSheet && !document.activeElement.matches("input,textarea")')
    page.fill('#q','Eagle')
    page.press('#q','Enter')
    assert page.input_value('#q')=='Eagle' and not page.locator('#q:focus').count()
    page.close()
    print('bridge and keyboard passed')


def check(browser, theme):
    page = browser.new_page(viewport={'width': 390, 'height': 844}, color_scheme=theme,
                            has_touch=True, is_mobile=True, reduced_motion='reduce')
    page.set_default_timeout(4500)
    page.route('https://slate.test/**', lambda r: r.fulfill(path=ROOT / (r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    page.add_init_script(INIT)
    errors = []
    page.on('pageerror', lambda e: (errors.append(str(e)), print(e)))
    def shot(label):
        page.wait_for_timeout(300)
        if 'SLATE_SHOTS' in os.environ:
            page.screenshot(path=str(Path(os.environ['SLATE_SHOTS']) / f'{label}-{theme}.png'))
    def tap(s):
        page.locator(s).first.tap()
    page.goto('https://slate.test/#buddies')
    page.locator('#splash').wait_for(state='hidden')
    def hold(selector, title, person):
        target=page.locator(selector).first
        target.scroll_into_view_if_needed()
        rect=target.bounding_box()
        cdp=page.context.new_cdp_session(page)
        point={'x':rect['x']+rect['width']/2,'y':rect['y']+rect['height']/2}
        cdp.send('Input.dispatchTouchEvent',dict(type='touchStart',touchPoints=[point]))
        page.wait_for_timeout(580)
        cdp.send('Input.dispatchTouchEvent',dict(type='touchEnd',touchPoints=[]))
        page.wait_for_selector(f'#modalRoot .grab b:text-is("{title}")')
        assert person in page.locator('#modalRoot').inner_text()
        assert target.get_attribute('aria-pressed')=='false'
        shot(title)
        tap('#modalRoot [data-act=modal-cancel]')
        cdp.detach()
    def pull(distance, cancel=False):
        cdp=page.context.new_cdp_session(page)
        def touch(kind, points):
            cdp.send('Input.dispatchTouchEvent',dict(type='touch'+kind,touchPoints=points))
        touch('Start',[dict(x=168,y=280)])
        for step in range(1,6):
            touch('Move',[dict(x=168,y=280+distance*step/5)])
        touch('Cancel' if cancel else 'End',[])
        cdp.detach()
    def refresh_feed(empty=False, moving=False):
        page.evaluate("window.reads=0;window.pauseIndex=true;window.releaseIndex=null")
        pull(38)
        pull(110,True)
        assert page.evaluate('reads===0')
        pull(110)
        page.wait_for_function('!!window.releaseIndex')
        page.wait_for_selector('.sf-pull.refreshing')
        assert page.evaluate('reads===2')   # the feed, and dives sent to you
        assert page.locator('#toast').text_content()==''
        fish=page.locator('.sf-pull .swimmer')
        assert fish.evaluate("e=>getComputedStyle(e).animationName")==('swim' if moving else 'none')
        shot('pull-empty' if empty else 'pull-feed')
        page.evaluate("window.releaseIndex()")
        page.wait_for_selector('.sf-pull.refreshing',state='detached')
        assert page.locator('.sf-pull').count()==1
    page.goto('https://slate.test/#dive-demo')
    tap('[data-act=dive-menu]')
    tap('#pop [data-act=edit-dive]')
    tap('[data-act=save-dive]')
    page.wait_for_selector('#toast.on:text-is("Dive updated")')
    page.goto('https://slate.test/#buddies')
    page.wait_for_selector('#app .sf-list')
    assert page.locator('#toast').text_content()==''
    shot('app-feed')
    refresh_feed()   # with reduced motion the fish holds still
    page.evaluate('window.failIndex=true')
    pull(110)
    page.wait_for_selector('#toast:text-is("Could not refresh feed")')
    page.evaluate('window.failIndex=false')
    assert page.locator('.sf').count()==1
    page.wait_for_selector('#toast.on',state='hidden')
    page.wait_for_function("document.querySelector('#toast').textContent===''")
    page.wait_for_selector('.sf-map[data-painted]')
    assert page.evaluate("replica(buildPane('buddies')).querySelector('.sf-map').dataset.painted==='1'")
    hold('.chaka','Chakas','Sam Patel')
    assert page.locator('.sf').count() == 1, page.locator('#app').inner_text()
    assert page.locator('.sf .likers').inner_text().endswith('1')
    page.evaluate('window.pauseWrite=true')
    tap('.chaka')
    page.wait_for_selector('.chaka[aria-pressed=true]')
    page.wait_for_function("!!window.releaseWrite")
    page.evaluate('window.releaseWrite()')
    page.wait_for_function('writes.length>0')
    assert page.evaluate("writes.at(-1).keys.join(',')==='alex-key,maya-key,sam-key'")
    tap('.commentLink')
    page.wait_for_selector('.reply')
    shot('app-comments')
    hold('.shell','Shells','Maya Chen')
    tap('.shell')
    page.wait_for_selector('.shell[aria-pressed=true]')
    tap('.respond')
    box = page.locator('.sf-thread input')
    assert box.input_value() == '@Sam Patel '
    box.fill('@Sam Patel About 25 feet.')
    tap('.send')
    page.wait_for_selector('.reply:nth-child(2) .mention')
    tap('.actions [data-feed=invite]')
    page.wait_for_selector('.actions .muted')
    page.goto('https://slate.test/#dive-demo')
    tap('[data-act=dive-menu]')
    tap('#pop [data-act=feed-review]')
    page.wait_for_selector('[data-feed=publish]')
    shot('app-share')
    tap('[data-feed=photo]')
    tap('[aria-label="Show photo 2"]')
    page.wait_for_selector('.pages button:nth-child(2)[aria-current=true]')
    tap('.sf-view .exit')
    tap('[data-feed=publish]')
    page.wait_for_selector('#toast:text-is("Shared with buddies")')
    tap('#nav [data-to=buddies]')
    tap('[data-act=buddy-tab][data-tab=feed]')
    page.wait_for_function("document.querySelector('#app .sf-list .sf')?.dataset.post===S.dives[0].feedId")
    page.wait_for_selector('#app .sf-list .sf:first-child .sf-map[data-painted]')
    assert page.eval_on_selector_all('#app .sf-list .sf-map', """maps=>maps.length>=2 && maps.every(c=>{
      const w=c.width,h=c.height,ctx=c.getContext('2d');
      return w===480 && h===330 && [[0,0,w,1],[0,h-1,w,1],[0,0,1,h],[w-1,0,1,h]].every(edge=>
        !ctx.getImageData(...edge).data.some((value,i)=>i%4===3 && value))
    })""")
    # Whalers Cove uses catalog coordinates. The custom Cozumel pin is near a catalog site.
    assert page.eval_on_selector_all('#app .sf-list .sf-map', """maps=>maps.every(c=>{
      const color=getComputedStyle(document.documentElement).getPropertyValue('--amber').trim();
      const amber=parseInt(color.slice(1),16),ctx=c.getContext('2d');
      const pixels=ctx.getImageData(0,0,c.width,c.height).data;
      let count=0;
      for(let i=0;i<pixels.length;i+=4)
        if(pixels[i+3]===255 && pixels[i]*65536+pixels[i+1]*256+pixels[i+2]===amber)count++;
      return (count>100)===(c.dataset.lat==='36.520294')
    })""")
    shot('published')
    page.wait_for_function("writes.some(r=>r.kind==='post')")
    post = page.evaluate("writes.find(r=>r.kind==='post')")
    assert post['keys'] == ['alex-key','maya-key']
    assert 'Private' not in post['body'] and 'start' not in post['body'] and 'maxDepth' not in post['body']
    page.goto('https://slate.test/#home')
    tap('#strip [data-act=settings]')
    page.wait_for_selector('[data-feed=privacy]:enabled')
    page.wait_for_selector('#toast.on',state='hidden')
    shot('app-settings')
    for v in ('false','true'):
        page.evaluate('window.releaseWrite=null;window.pauseWrite=true')
        tap('[data-key=location]')
        page.wait_for_selector(f'[data-key=location][aria-checked={v}]:enabled')
        page.wait_for_function('!!window.releaseWrite')
        page.evaluate('window.releaseWrite()')
        page.wait_for_function("document.querySelector('#privacy-status').textContent.includes('Changes apply')")
        assert page.evaluate("'pin' in JSON.parse(writes.filter(r=>r.kind==='post').at(-1).body)") == (v == 'true')
    page.evaluate('window.offlineOnce=true')
    tap('[data-key=note]')
    tap('[data-feed=retry-privacy]')
    page.wait_for_function("document.querySelector('#privacy-status').textContent.includes('Changes apply')")
    page.wait_for_selector('[data-key=note][aria-checked=false]:enabled')
    assert page.evaluate("!('note' in JSON.parse(writes.filter(r=>r.kind==='post').at(-1).body))")
    tap('#top [data-act=back]')
    page.wait_for_url('**/#home')
    page.goto('https://slate.test/#buddies')
    tap('[data-tab=feed]')
    page.wait_for_selector('.sf .chaka[data-feed=likes]')
    before=page.evaluate("writes.length")
    tap('.sf .chaka[data-feed=likes]')
    page.wait_for_selector('#modalRoot .grab b:text-is("Chakas")')
    assert page.evaluate("writes.length")==before
    tap('#modalRoot [data-act=modal-cancel]')
    tap('.commentLink')
    page.wait_for_selector('.sf-thread input:focus')
    page.goto('https://slate.test/#dives')
    page.wait_for_selector('.dive .feed-mark')
    page.wait_for_selector('#toast.on',state='hidden')
    page.wait_for_selector('.dive .pinm + .feed-mark')
    shot('shared-logbook')
    tap('.dive[data-id=demo]')
    page.wait_for_selector('#top .feed-mark')
    page.evaluate('window.offlineOnce=true;S.dives[0].duration=49;save();render()')
    page.wait_for_function('!window.offlineOnce && S.dives[0].feedPending')
    assert not page.locator('#toast.on').count(), page.locator('#toast').text_content()
    page.goto('https://slate.test/#buddies')
    page.wait_for_selector('#app .sf-list')
    for _ in range(2):
        page.evaluate("window.offlineOnce=true;scrollTo(0,0)")
        pull(110)
        page.wait_for_function('!window.offlineOnce && S.dives[0].feedPending')
        assert not page.locator('#toast.on').count(), page.locator('#toast').text_content()
    page.goto('https://slate.test/#dive-demo')
    page.evaluate('window.offlineOnce=true')
    tap('#top [data-act=feed-retry]')
    page.wait_for_selector('#toast.on:text-is("Feed update pending")')
    page.evaluate("window.dispatchEvent(new Event('online'))")
    page.wait_for_function('!S.dives[0].feedPending')
    assert page.evaluate('''() => {
        const posts=records.filter(r=>r.fields.actor==='alex'&&r.fields.kind==='post');
        return posts.length===1 && posts[0].name===S.dives[0].feedId &&
          JSON.parse(posts[0].body).mins===49 && !('note' in JSON.parse(posts[0].body))
    }''')
    page.wait_for_selector('#toast.on',state='hidden')
    page.wait_for_selector('#top .dt .feed-mark')
    shot('shared-dive')
    page.goto('https://slate.test/#dive-demo')
    tap('[data-act=dive-menu]')
    tap('#pop [data-act=feed-review]')
    tap('[data-feed=remove]')
    page.wait_for_function("!S.dives[0].feedId")
    assert not page.locator('#top .feed-mark').count()
    assert not page.evaluate("records.some(x=>x.fields.actor==='alex'&&x.fields.kind==='post')")
    page.evaluate("records.splice(0,records.length,...records.filter(x=>x.type!=='FeedItem'))")
    page.goto('https://slate.test/#buddies')
    tap('[data-tab=feed]')
    page.wait_for_selector('#app .empty .bowl')
    page.wait_for_selector('#toast.on',state='hidden')
    shot('app-empty')
    page.emulate_media(reduced_motion='no-preference')
    refresh_feed(empty=True, moving=True)   # and otherwise it swims
    page.emulate_media(reduced_motion="reduce")
    tap('.empty [data-act=add-buddy]')
    page.wait_for_selector('#bd-q:focus')
    pills = page.locator('[aria-label="Buddies sections"]')
    top = pills.bounding_box()['y']
    assert page.locator('.buddy-summary').bounding_box()['y'] < page.locator('#bd-q').bounding_box()['y']
    for tab in ('requests','feed','buddies'):
        tap(f'[data-tab={tab}]')
        assert pills.bounding_box()['y'] == top
    shot('app-profile')
    tap('#strip [data-act=search-slate]')
    query = page.locator('.slate-search input')
    query.fill('Maya')
    page.wait_for_selector('.slate-search .lrow:has-text("Maya Chen")')
    find = page.locator('.slate-search .lrow:has-text("Find new buddies by name")')
    assert find.evaluate("el => el.previousElementSibling.textContent.includes('Maya Chen')")
    shot('app-search')
    tap('.slate-search .search-clear')
    assert query.input_value() == '' and not page.locator('.slate-search .lrow').count()
    assert not page.locator('.slate-search .search-clear').is_visible()
    query.fill('Eli')
    assert find.evaluate("el => el.previousElementSibling.matches('h2') && el.previousElementSibling.textContent === 'Buddies'")
    shot('app-find-buddy')
    find.tap()
    page.wait_for_selector('#bd-res [data-act=bud-ask]')
    tap('.buddy-searchbox .search-clear')
    assert page.locator('#bd-q:focus').input_value() == ''
    page.wait_for_selector('.buddy-directory')
    tap('#strip [data-act=search-slate]')
    query.fill('gradient factor')
    page.wait_for_selector('.slate-search .lrow:has-text("Gradient factor (GF)")')
    query.fill('ray in the sand')
    tap('.slate-search .lrow:has-text("Eagle Ray Wall")')
    page.wait_for_url('**/#dive-demo')
    page.wait_for_selector('#top .pl')
    assert page.evaluate('''() => {
      // The date's text sits on the place's line: compare the text, not the inline-block box around the place.
      const text = n => {const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().top};
      return text(document.querySelector('#top .pl')) === text(document.querySelector('#top .dt'));
    }''')
    assert not errors, errors
    page.close()
    print(theme, 'passed')



def editor(browser, theme):
    page = browser.new_page(viewport={'width':390,'height':844}, color_scheme=theme,
                            has_touch=True, is_mobile=True, reduced_motion='reduce')
    page.set_default_timeout(5500)
    page.route('https://slate.test/**',lambda r:r.fulfill(path=ROOT/(r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    page.add_init_script(INIT.replace('photos:[image,image]', 'photos:[]') + """
      const register=Capacitor.registerPlugin;
      window.attempts=[0,0,0];window.picks=0;
      Capacitor.registerPlugin=n=>n==='SlateInbox'?{
        addListener:async()=>{}, theme:async()=>{}, take:async()=>({files:[]}), tap:async()=>{},
        pickDivePhotos:async()=>({batch:'test',count:++picks===1?3:2}),
        readDivePhoto:async({index})=>{
          attempts[index]++;
          if(index===1&&attempts[index]===1){
            await new Promise(resolve=>window.resumePhoto=resolve);
            throw Error('Download failed')
          }
          const c=document.createElement('canvas');c.width=360;c.height=650;
          const ctx=c.getContext('2d'),g=ctx.createLinearGradient(0,0,0,650);
          g.addColorStop(0,'#32c9cb');g.addColorStop(1,'#0b253d');
          ctx.fillStyle=g;ctx.fillRect(0,0,360,650);
          return {photo:c.toDataURL('image/jpeg')}
        },
        endDivePhotos:async()=>{window.finished=true}
      }:register(n);
    """)
    errors=[]
    page.on('pageerror', lambda e: (errors.append(str(e)), print(e)))
    def shot(label):
        if 'SLATE_SHOTS' in os.environ:
            page.screenshot(path=str(Path(os.environ['SLATE_SHOTS']) / f'{label}-{theme}.png'))
    page.goto('https://slate.test/#dives')
    page.locator('#splash').wait_for(state='hidden')
    page.evaluate("S.dives[0].start=new Date(Date.now()-"+('2' if theme=='light' else '30')+"*3600000).toISOString().slice(0,16);render()")
    page.tap('[data-act=fly]')
    page.wait_for_selector('.fly-time')
    page.wait_for_timeout(300)
    shot('fly')
    page.tap('#modalRoot [data-act=modal-cancel]')
    page.tap('.dive[data-id=demo]')
    page.tap('[data-act=dive-menu]')
    page.tap('#pop [data-act=edit-dive]')
    page.wait_for_selector('[data-act=bud-pick][data-u=maya]')
    page.locator('#buddy-choices').evaluate("e=>e.scrollIntoView({block:'center'})")
    shot('buddy-choices')
    page.tap('[data-act=bud-pick][data-u=maya]')
    assert page.evaluate("SH.draft.slateBuddies[0].id==='maya' && SH.draft.buddy.includes('Private')")
    page.tap('[data-act=add-photo]')
    page.wait_for_function("window.resumePhoto!==undefined")
    shot('photos-loading')
    page.evaluate("resumePhoto()")
    page.wait_for_function('window.finished')
    page.wait_for_selector('#toast:text-is("Could not add one photo")')
    assert page.evaluate("attempts.join()==='1,1,1' && SH.draft.photos.length===2")
    page.locator('.photo-open').first.tap()
    assert page.locator('.sf-view').bounding_box()==dict(x=0,y=0,width=390,height=844)
    shot('viewer')
    page.tap('.sf-view .exit')
    page.tap('[data-act=save-dive]')
    page.wait_for_function("S.dives[0].photos.length===2 && S.dives[0].slateBuddies[0].id==='maya'")
    page.tap('[data-act=dive-menu]')
    page.tap('#pop [data-act=feed-review]')
    page.tap('[data-feed=publish]')
    page.wait_for_selector('#toast:text-is("Shared with buddies")')
    page.tap('#nav [data-to=buddies]')
    page.tap('[data-act=buddy-tab][data-tab=feed]')
    page.wait_for_selector('#app .sf-list .sf')
    post=page.evaluate('S.dives[0].feedId')
    mine=page.locator(f'#app .sf[data-post="{post}"]')
    page.locator('#app .sf-list .sf').last.locator('.dots').tap()
    assert not page.locator('[data-feed=add-photos]').count()
    page.tap('#modalRoot [data-act=modal-cancel]')
    mine.locator('.dots').tap()
    page.wait_for_selector('[data-feed=add-photos]')
    page.wait_for_timeout(350)
    shot('post-photos')
    page.tap('[data-feed=add-photos]')
    page.wait_for_function("S.dives[0].photos.length===4 && !S.dives[0].feedPending")
    assert mine.locator('.sf-photos span').inner_text()=='+2'
    mine.locator('.commentLink').tap()
    page.fill('.sf-thread input','Unsent comment')
    mine.locator('.dots').tap()
    page.tap('[data-feed=add-photos]')
    page.wait_for_function("S.dives[0].photos.length===6 && !S.dives[0].feedPending")
    assert mine.locator('.sf-photos span').inner_text()=='+4'
    assert page.input_value('.sf-thread input')=='Unsent comment'
    assert page.evaluate("JSON.parse(records.find(r=>r.name===S.dives[0].feedId).body).photos.length===6")
    mine.locator('.dots').tap()
    assert not page.locator('[data-feed=add-photos]').count()
    assert not errors,errors
    page.close()
    print('editor',theme,'passed')



def improvements(browser, theme):
    p=browser.new_page(viewport=dict(width=390,height=844),has_touch=True,is_mobile=True,
                       color_scheme=theme,reduced_motion='reduce')
    p.set_default_timeout(5500)
    p.route('https://slate.test/**',lambda r:r.fulfill(path=ROOT/(r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    p.add_init_script(INIT.replace('dives:[dive]',"""dives:[dive,{...dive,id:'two',site:'Garden',start:'2026-05-21T10:00',lat:null,lon:null},
      {...dive,id:'three',site:'Garden',start:'2026-05-21T14:00',lat:null,lon:null}]""").replace(' me:async()=>',""" alerts:async opts=>{(window.alertCalls??=[]).push(opts);return {enabled:true}},
 me:async()=>"""))
    errors=[]
    p.on('pageerror',lambda e:(print(e),errors.append(str(e))))
    def shot(label):
        p.wait_for_timeout(200)
        if 'SLATE_SHOTS' in os.environ:
            p.screenshot(path=str(Path(os.environ['SLATE_SHOTS'])/f'{label}-{theme}.png'))
    def act(a):
        p.locator('[data-act="'+a+'"]').first.tap()
    def menu(a):
        act('page-menu')
        p.wait_for_selector('#pop')
        p.locator('#pop [data-act="'+a+'"]').tap()
    p.goto('https://slate.test/#dives')
    p.locator('#splash').wait_for(state='hidden')
    menu('tidy-sites')
    assert 'Missing pin' in p.locator('.cleanup').text_content()
    assert p.locator('.cleanup input[type=checkbox]').count()==2
    assert not p.locator('.cleanup input:checked').count()
    assert p.locator('[data-act=batch-next]').is_disabled()
    p.tap('.cleanup input[value=two]')
    assert p.locator('#batch-count').inner_text()=='1 selected'
    p.tap('.batch-filter button:last-child')
    assert p.locator('.cleanup input[type=checkbox]').count()==3
    assert p.locator('.cleanup input[value=two]').is_checked()
    p.tap('button[data-day="2026-05-21"]')
    assert p.locator('#batch-count').inner_text()=='2 selected'
    act('batch-next')
    assert p.eval_on_selector_all('.batch .btn, #batch-place', '''els=>els.every(e=>
        e.offsetHeight===44 && (e.tagName==='INPUT'||getComputedStyle(e).justifyContent==='center'))''')
    act('batch-back')
    assert p.locator('.cleanup input:checked').count()==2
    act('batch-next')
    p.fill('#batch-place','Bonai')
    p.tap('[data-act=batch-suggest][data-place="Bonaire"]')
    act('batch-apply')
    assert p.evaluate("S.dives.filter(d=>d.place==='Bonaire' && d.site==='Garden' && d.lat==null).length===2")
    assert p.evaluate("S.dives[0].place==='Cozumel, Mexico'")
    act('toast-undo')
    assert p.evaluate("S.dives.every(d=>d.place==='Cozumel, Mexico')")
    menu('tidy-sites')
    p.fill('#batch-q','Garden')
    act('batch-all')
    assert p.locator('#batch-count').inner_text()=='2 selected'
    shot('batch')
    act('batch-next')
    shot('actions')
    act('batch-add')
    p.tap('[data-act=bud-pick][data-u=maya]')
    act('batch-save')
    assert p.evaluate("S.dives.filter(d=>d.slateBuddies?.[0].id==='maya').length===2")
    p.goto('https://slate.test/#dive-two')
    act('logged-profile')
    assert 'Maya Chen' in p.locator('#modalRoot').inner_text()
    p.tap('#modalRoot [data-act=modal-cancel]')
    p.goto('https://slate.test/#dives')
    menu('tidy-sites')
    p.fill('#batch-q','Garden')
    act('batch-all')
    act('batch-next')
    act('batch-site')
    p.fill('#sp-ll','12.34, -54.32')
    act('sp-llsave')
    p.fill('#sc-name','New Garden')
    act('sc-ok')
    assert p.evaluate("S.dives.filter(d=>d.site==='New Garden'&&d.lat===12.34).length===2")
    menu('select-dives')
    p.fill('#batch-q','Garden')
    act('batch-all')
    act('batch-next')
    act('batch-remove')
    p.tap('.batch input[value="id:maya"]')
    act('batch-save')
    assert p.evaluate("S.dives.every(d=>!d.slateBuddies && d.buddy==='Private')")
    p.goto('https://slate.test/#home')
    act('settings')
    assert not p.locator('#push-alerts,[data-feed=push]').count()
    assert p.evaluate("alertCalls.length===1 && alertCalls[0].launch && alertCalls[0].profile==='alex'")
    p.wait_for_selector('#toast.on',state='hidden',timeout=12000)
    shot('settings-no-toggle')
    p.goto('https://slate.test/#buddies')
    p.wait_for_selector('.sf .scene')
    p.locator('.sf .scene').first.dblclick()
    p.wait_for_selector('.chaka[aria-pressed=true]')
    p.locator('.sf .scene').first.dblclick()
    assert p.locator('.chaka').first.get_attribute('aria-pressed')=='true'
    p.evaluate('''async()=>{
        window.readCount=0;
        await FEED.refresh(true);
    }''')
    assert p.evaluate('readCount===0')
    p.goto('https://slate.test/#dive-demo')
    p.evaluate("""()=>{
      const c=document.createElement('canvas');c.width=900;c.height=900;
      const g=c.getContext('2d'),im=g.createImageData(900,900);
      for(let i=0;i<im.data.length;i+=4){
       const f=i/im.data.length,v=Math.random()*24;
       im.data[i]=15+v;im.data[i+1]=195-170*f+v;im.data[i+2]=205-110*f+v;im.data[i+3]=255
      }
      g.putImageData(im,0,0);S.dives[0].photos[1]=c.toDataURL('image/png')
    }""")
    assert p.evaluate('S.dives[0].photos[1].length>800000')
    act('dive-menu')
    p.tap('#pop [data-act=edit-dive]')
    act('photo-first')
    assert p.evaluate('SH.draft.photos[0].length>800000')
    p.locator('.form-photos').evaluate("e=>e.scrollIntoView({block:'center'})")
    p.wait_for_selector('#toast.on',state='hidden')
    shot('photo-editor')
    cdp=p.context.new_cdp_session(p)
    def touch(kind,*pts):
        cdp.send('Input.dispatchTouchEvent',dict(type='touch'+kind,touchPoints=[dict(x=x,y=y,id=i) for i,(x,y) in enumerate(pts)]))
    def drag(x,y,dx,dy):
        touch('Start',(x,y))
        for i in range(1,6):touch('Move',(x+dx*i/5,y+dy*i/5))
        touch('End')
    p.locator('.photo-open').first.tap()
    p.wait_for_selector('.sf-view')
    touch('Start',(125,400),(265,400))
    for i in range(1,6):touch('Move',(125-12*i,400),(265+12*i,400))
    touch('End')
    assert p.locator('.sf-view img').first.bounding_box()['width']>500
    drag(190,360,0,160)
    assert p.locator('.sf-view').is_visible()
    touch('Start',(45,400),(345,400))
    for i in range(1,6):touch('Move',(45+i*26,400),(345-i*26,400))
    touch('End')
    drag(260,410,-170,0)
    p.wait_for_selector('.pages button:nth-child(2)[aria-current=true]')
    drag(200,330,0,160)
    p.wait_for_selector('.sf-view',state='detached')
    cdp.detach()
    act('save-dive')
    act('dive-menu')
    p.tap('#pop [data-act=feed-review]')
    p.tap('[data-feed=publish]')
    p.wait_for_selector('#toast:text-is("Shared with buddies")')
    p.tap('#nav [data-to=buddies]')
    p.tap('[data-act=buddy-tab][data-tab=feed]')
    p.wait_for_function("S.dives[0].feedId && document.querySelector('#app .sf-list .sf')?.dataset.post===S.dives[0].feedId")
    assert p.evaluate("JSON.parse(writes.find(x=>x.kind==='post').body).photos.length===2")
    p.evaluate("""()=>{
      const id=S.dives[0].feedId;
      records.push({name:id+'.maya',type:'FeedItem',fields:{owner:'alex',actor:'maya',kind:'activity',thread:id},
        creator:'maya-id',revision:'1',created:Date.now(),body:JSON.stringify({like:true,comments:[{id:'d'.repeat(32),text:'Wonderful',at:Date.now()}]})})
    }""")
    p.evaluate("FEED.refresh(true)")
    p.wait_for_selector('[data-tab=requests]:has-text("2")')
    p.tap('[data-tab=requests]')
    p.wait_for_selector('[data-feed=open-post]')
    assert p.locator('[data-feed=open-post]').count()==2
    p.wait_for_selector('#toast.on',state='hidden')
    shot('activity')
    p.tap('[data-tab=buddies]')
    shot('new-profile')
    p.tap('[data-feed=archive]')
    p.wait_for_selector('.post-archive')
    shot('archive')
    p.tap('.post-archive [data-feed=open-post]')
    p.wait_for_selector('.reply:has-text("Wonderful")')
    p.goto('https://slate.test/#dive-demo')
    p.evaluate("window.offlineOnce=true;S.dives[0].duration=52;save();render()")
    p.wait_for_function('!window.offlineOnce && S.dives[0].feedPending')
    p.tap('#top [data-act=feed-retry]')
    p.wait_for_function('!S.dives[0].feedPending')
    p.goto('https://slate.test/#home')
    act('settings')
    p.wait_for_selector('[data-feed=privacy]:enabled')
    p.evaluate('window.pauseWrite=true')
    p.tap('[data-key=note]')
    p.wait_for_function('!!window.releaseWrite')
    assert p.evaluate("JSON.parse(localStorage.getItem('slate-privacy-alex-id-alex')).note===false")
    p.reload()
    p.wait_for_function("writes.some(r=>r.kind==='prefs' && JSON.parse(r.body).note===false)")
    p.wait_for_function("localStorage.getItem('slate-privacy-alex-id-alex')===null")
    p.wait_for_selector('[data-key=note][aria-checked=false]')
    assert not errors,errors
    p.close()
    print(theme,'improvements passed')



def single_refresh_fish(browser):
    """Opening a page and retrying offline must never stack two loaders."""
    for route in ('buddies','profile','activity'):
        page=browser.new_page(viewport=dict(width=390,height=844),is_mobile=True,has_touch=True,
                              color_scheme='dark' if route=='profile' else 'light')
        page.set_default_timeout(6000)
        page.route('https://slate.test/**',lambda r:r.fulfill(path=ROOT/(r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
        page.add_init_script(INIT + """
          const register=Capacitor.registerPlugin;
          window.linksPaused=new Promise(resolve=>window.releaseLinks=resolve);
          window.failIndex=true;
          Capacitor.registerPlugin=n=>{
            const p=register(n);if(!p)return p;
            const query=p.query;
            p.query=async q=>{if(q.type==='Link')await linksPaused;return query(q)};
            return p
          }
        """)
        page.goto('https://slate.test/#'+route)
        page.locator('#splash').wait_for(state='hidden')
        page.wait_for_selector('#app .sf-pull.refreshing')
        def fish_top():
            assert page.locator('#app .swimmer').count()==1
            return page.locator('#app .sf-pull svg').bounding_box()['y']
        def drag():
            page.evaluate("""()=>{
              const el=document.querySelector('#app .buddies');
              for(const [type,y] of [['start',250],['move',410]]){
                const t=new Touch({identifier:1,target:el,clientX:150,clientY:y});
                el.dispatchEvent(new TouchEvent('touch'+type,{touches:[t],bubbles:true,cancelable:true}))
              }
            }""")
        def end():
            page.evaluate("document.querySelector('#app .buddies').dispatchEvent(new TouchEvent('touchend',{bubbles:true}))")
        def capture(label):
            if 'SLATE_SHOTS' in os.environ:
                page.screenshot(path=str(Path(os.environ['SLATE_SHOTS'])/f'fish-{label}.png'),clip=dict(x=0,y=0,width=390,height=300))
        top=fish_top()
        assert abs(top-page.locator('#app').bounding_box()['y']-18)<1
        drag()
        assert fish_top()==top
        capture(route)
        end()
        page.evaluate('releaseLinks()')
        if route=='buddies':
            page.wait_for_selector('.fish-off')
            page.evaluate('window.failIndex=false;window.pauseIndex=true')
            drag()
            end()
            page.wait_for_function('!!window.releaseIndex')
            page.wait_for_timeout(350)
            assert abs(fish_top()-top)<1
            drag()
            assert abs(fish_top()-top)<1
            capture('retry')
            end()
            page.evaluate('releaseIndex()')
            page.wait_for_selector('#app .sf-list')
        page.wait_for_selector('#app .sf-pull.refreshing',state='detached')
        page.close()


def accept_request(browser):
    """Delay a save and return an older Link query, as CloudKit can do."""
    page=browser.new_page(viewport=dict(width=390,height=844),has_touch=True,is_mobile=True)
    page.set_default_timeout(5000)
    page.route('https://slate.test/**',lambda r:r.fulfill(path=ROOT/(r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    page.add_init_script(INIT + r"""
      records.push({name:'b.eli.alex',creator:'eli-id',type:'Link',fields:{from:'eli',to:'alex'}});
      const register=Capacitor.registerPlugin;
      window.attempts=0;
      Capacitor.registerPlugin=n=>{
        const p=register(n);if(!p)return p;
        const {save,query}=p;
        p.save=async r=>{
          if(r.name==='b.alex.eli'){
            attempts++;
            await new Promise(resolve=>window.releaseSave=resolve);
            if(attempts===1)throw Error('Offline')
          }
          return save(r)
        };
        p.query=async q=>{
          const result=await query(q);
          if(q.type==='Link'&&q.filters[0].f==='from'&&q.filters[0].v==='alex'){
            result.records=result.records.filter(r=>r.name!=='b.alex.eli');
            if(window.holdQuery){window.holdQuery=false;await new Promise(resolve=>window.releaseQuery=resolve)}
          }
          return result
        };
        return p
      }
    """)
    page.goto('https://slate.test/#activity')
    page.locator('#splash').wait_for(state='hidden')
    accept=page.locator('#app [data-act=bud-yes][data-u=eli]')
    accept.wait_for()
    page.wait_for_function('!BUD.fetching')
    accept.tap()
    page.evaluate("releaseSave()")
    accept.wait_for()
    page.wait_for_function("!BUD.fetching")
    page.evaluate("window.holdQuery=true;window.slowLoad=budLoad();void 0")
    page.wait_for_function("!!window.releaseQuery")
    accept.tap()
    page.evaluate("render()")
    assert not accept.count()
    page.evaluate("acceptBuddy('eli')")
    assert page.evaluate("attempts===2")
    assert not page.evaluate("budNames().includes('eli')")
    page.locator('#app [role=status]').filter(has_text='Accepting').wait_for()
    if 'SLATE_SHOTS' in os.environ:
        page.wait_for_selector('#toast.on',state='hidden')
        page.screenshot(path=str(Path(os.environ['SLATE_SHOTS'])/'accepting.png'))
    page.evaluate("releaseSave()")
    page.wait_for_function("budNames().includes('eli')")
    page.evaluate("releaseQuery()")
    page.wait_for_function("() => slowLoad.then(()=>true)")
    page.evaluate("budLoad()")
    page.evaluate("render()")
    assert not accept.count()
    assert page.evaluate("attempts===2 && budNames().includes('eli') && !budNames().includes('bad')")
    assert page.locator('#app .buddy-row').filter(has_text='Eli Torres').filter(has_text='Now buddies').count()==1
    page.evaluate("records.splice(records.findIndex(r=>r.name==='b.alex.eli'),1)")
    page.evaluate("budLoad()")
    assert page.evaluate("!budNames().includes('eli') && BUD.links.asks.includes('eli')")
    page.close()


def incoming_pills(browser,theme):
    page=browser.new_page(viewport=dict(width=402,height=874),has_touch=True,is_mobile=True,color_scheme=theme)
    page.route('https://slate.test/**',lambda r:r.fulfill(path=ROOT/(r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    page.add_init_script(INIT)
    page.goto('https://slate.test/#tools')
    page.locator('#splash').wait_for(state='hidden')
    page.wait_for_selector('#nav .on')
    for target in ['buddies','tools']*2:
        # Inspect the incoming page while the finger is still down, before the route changes.
        page.evaluate("""to=>{
          const app=document.querySelector('#app'),left=to==='buddies';
          window.drag=(type,x)=>{
            const t=new Touch({identifier:1,target:app,clientX:left?x:innerWidth-x,clientY:340});
            app.dispatchEvent(new TouchEvent('touch'+type,{touches:type==='end'?[]:[t],changedTouches:[t],bubbles:true,cancelable:true}))
          };
          drag('start',380);drag('move',370);drag('move',25)
        }""",target)
        page.wait_for_selector('#pgin')
        # Tools and the feed have no section pills. Their shared nav tracks the swipe.
        if target=='buddies':
            page.wait_for_selector('#pgin .buddies')
        page.wait_for_function("""name=>{
          const pill=document.querySelector('#nav .nthumb').getBoundingClientRect();
          const button=document.querySelector('#nav [data-to="'+name+'"]').getBoundingClientRect();
          return Math.abs(pill.left-button.left)<button.width/3
        }""",arg=target,timeout=5000)
        if 'SLATE_SHOTS' in os.environ:
            page.screenshot(path=str(Path(os.environ['SLATE_SHOTS'])/f'incoming-{target}-{theme}.png'))
        page.evaluate("drag('end',25)")
        page.wait_for_function("name=>location.hash==='#'+name&&!document.querySelector('#pgin')",arg=target)
        assert page.locator('#nav button.on').get_attribute('data-to')==target
    page.close()
    print(theme,'incoming pills passed')


def dive_plots(browser):
    page=browser.new_page(viewport=dict(width=390,height=844),has_touch=True,is_mobile=True,reduced_motion='reduce')
    page.route('https://slate.test/**',lambda r:r.fulfill(path=ROOT/(r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    page.add_init_script(INIT.replace("localStorage.setItem('tidemark-v1'", """
        dive.profile=Array.from({length:181},(_,i)=>[10*i, Math.min(i,18,(180-i)*.9),27]);
        localStorage.setItem('tidemark-v1'"""))
    page.goto('https://slate.test/#dive-demo')
    page.locator('#splash').wait_for(state='hidden')
    page.locator('.chk .ok').filter(has_text='Fastest ascent').wait_for(state='visible')
    page.locator('.chartwrap>.plot-expand').first.tap()
    dialog=page.locator('dialog.plot-full')
    assert dialog.locator('.buddy-key').is_visible()
    for key in ('vs','sgf'):
        dialog.locator('select').select_option(key)
    assert dialog.locator('.plot-extra').count()==2
    assert not dialog.locator('.plot-add').is_visible()
    dialog.locator('#extra-sgf').tap()
    assert page.evaluate("""()=>{
        const x=[...document.querySelectorAll('.plot-full g.cur line')].map(l=>l.getBoundingClientRect().left);
        return x.length===3 && Math.max(...x)-Math.min(...x)<1
    }""")
    dialog.locator('.plot-remove').first.tap()
    assert dialog.locator('.plot-add').is_visible()
    dialog.locator('.plot-close').tap()
    dialog.wait_for(state='detached')
    assert page.locator('.buddy-key').is_visible()
    page.locator('[data-t="deco"]').first.click()
    page.locator('.hwrap .plot-expand').tap()
    assert dialog.locator('#tbars').is_visible() and dialog.locator('.tbar').count()==16
    dialog.locator('#tis-play').tap()
    dialog.locator('#tis-play').filter(has_text='Pause').wait_for(state='visible')
    page.close()
    print('Dive plots passed')


def swipe_tabs(browser):
    page=browser.new_page(viewport=dict(width=320,height=812),has_touch=True,is_mobile=True)
    page.route('https://slate.test/**',lambda r:r.fulfill(path=ROOT/(r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html')))
    page.add_init_script(INIT)
    page.goto('https://slate.test/#dive-demo')
    page.locator('#splash').wait_for(state='hidden')
    # Force overflow even when the test browser's fonts are narrower than the phone's.
    page.add_style_tag(content='#top .dtabs .btn{min-width:94px}')
    page.evaluate('thumbs(true)')
    for cancel in (True,False,False):
        result=page.evaluate("""async cancel=>{
          const bar=document.querySelector('#top .dtabs'),app=document.querySelector('#app');
          const frame=()=>new Promise(requestAnimationFrame);
          function touchAt(type,x){
            const t=new Touch({target:app,identifier:1,clientX:x,clientY:300});
            app.dispatchEvent(new TouchEvent('touch'+type,{bubbles:true,cancelable:true,changedTouches:[t],touches:type==='move'||type==='start'?[t]:[]}))
          }
          const start=bar.scrollLeft,first=bar.querySelector('.on');
          touchAt('start',280);touchAt('move',265);await frame();touchAt('move',70);await frame();await frame();
          const dragged=bar.scrollLeft,expected=cancel?first:first.nextElementSibling;
          touchAt(cancel?'cancel':'end',70);
          const pill=bar.querySelector('.thumb');
          while(DG)await frame();
          const x=pill.getBoundingClientRect().left;
          let drift=0;
          for(let t=performance.now();performance.now()-t<350;){
            await frame();
            drift=Math.max(drift,Math.abs(pill.getBoundingClientRect().left-x))
          }
          return {start,dragged,drift,aligned:Math.abs(x-expected.getBoundingClientRect().left)<1.5,
            selected:expected.getAttribute('aria-selected')==='true'}
        }""",cancel)
        assert result['dragged']>result['start'] and result['drift']<1, result
        assert result['aligned'] and result['selected'],result
    page.close()
    print('Swipe alignment passed')


def automatic_pairing(browser):
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, reduced_motion='reduce')
    page.set_default_timeout(7000)
    page.route('**/*', lambda r: r.fulfill(path=ROOT / (r.request.url.split('slate.test/')[1].split('?')[0] or 'index.html'))
               if r.request.url.startswith('https://slate.test/') else r.abort())
    page.add_init_script(INIT + """
    const plugin = Capacitor.registerPlugin('SlatePublish'), lookup = plugin.lookup;
    window.listeners = {};
    Object.assign(plugin, {
      addListener: async (name, cb) => { listeners[name] = cb },
      watchPairing: async opts => { window.watched = opts.buddies },
      pairingDone: async opts => { window.done = opts },
      lookup: async opts => {
        if(opts.names.includes('sf.t.maya')) window.checks = (window.checks || 0) + 1;
        return lookup(opts)
      }
    });
    Capacitor.registerPlugin = name => name === 'SlatePublish' ? plugin : null;
    """)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto('https://slate.test/#dives')
    page.wait_for_function('window.checks && window.watched?.join()==="maya"')
    page.locator('#splash').wait_for(state='hidden')
    page.evaluate('window.before=checks')
    page.tap('.dive[data-id=demo]')
    page.wait_for_function('checks>before')
    page.tap('[data-act=dive-menu]')
    page.tap('#pop [data-act=edit-dive]')
    page.locator('#f-start').evaluate("e=>e.value='2026-05-20T10:07'")
    page.tap('[data-act=save-dive]')
    page.wait_for_function("writes.some(w=>w.kind==='times' && JSON.parse(w.body).starts[0][0]===startMin('2026-05-20T10:07'))")
    # The second device publishes the matching time and then its profile in separate pushes.
    page.evaluate("""async()=>{
      window.t=buddyDiveTime(S.dives[0]);
      window.publishBuddy=(name,kind,data)=>records.push({name,type:'FeedItem',creator:'maya-id',modified:1,
        fields:{actor:'maya',owner:'maya',thread:name,kind},body:JSON.stringify(data)});
      publishBuddy('sf.t.maya','times',{starts:[[t]]});
      await listeners.pairing({id:'first'})
    }""")
    assert page.evaluate("done.ok && done.id==='first' && loggedBuddies(S.dives[0]).some(b=>b.id==='maya')")
    page.evaluate("""async()=>{
      publishBuddy('sf.d.maya.'+t,'profile',{samples:[[0,0],[120,10],[180,0]]});
      await listeners.pairing({id:'second'})
    }""")
    assert page.evaluate("done.ok && done.id==='second' && S.dives[0].buddyTraces[0].id==='maya' && location.hash==='#dive-demo'")
    def back_to(key):
        page.tap('#top [data-act=back]')
        page.wait_for_function('key=>location.hash==="#"+key && lastRoute===location.hash', arg=key)

    # A shared dive can even be opened from the same dive via its buddy.
    page.evaluate("buddyDetailOpen('maya')")
    page.tap('.spc-dives .dive[data-id=demo]')
    back_to('buddy-maya')
    back_to('dive-demo')
    back_to('dives')
    page.evaluate("go('profile')")
    page.wait_for_function("lastRoute==='#profile'")
    page.evaluate("buddyDetailOpen('maya')")
    page.tap('.spc-dives .dive[data-id=demo]')
    page.wait_for_function("lastRoute==='#dive-demo'")
    page.evaluate("backOpen();backSettle(true)")
    page.wait_for_function("lastRoute==='#buddy-maya'")
    back_to('profile')
    page.evaluate("ACT['new-dive']()")
    page.locator('#f-start').evaluate("e=>e.value='2026-05-21T09:15'")
    page.fill('#f-max', '50')
    page.fill('#f-dur', '35')
    page.tap('[data-act=save-dive]')
    page.wait_for_function("writes.some(w=>w.kind==='times' && JSON.parse(w.body).starts.length===2)")
    assert not errors, errors
    page.close()
    print('Automatic pairing passed')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--no-sandbox'])
        automatic_pairing(browser)
        single_refresh_fish(browser)
        accept_request(browser)
        dive_plots(browser)
        swipe_tabs(browser)
        bridge_and_keyboard(browser)
        for scenario in ('existing','new','offline','web'):
            onboarding(browser, scenario)
        # The flows once; dark only for the short checks, where the colours are what is tested.
        for theme in ('light','dark'):
            incoming_pills(browser, theme)
            fingerprint(browser, theme)
        improvements(browser, 'light')
        editor(browser, 'light')
        check(browser, 'light')
        browser.close()
