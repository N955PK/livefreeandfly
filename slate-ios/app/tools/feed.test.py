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
const dive={photos:[image,image],id:'demo',site:'Eagle Ray Wall',place:'Cozumel, Mexico',lat:20.5366,lon:-86.9396,start:'2026-05-20T10:00',duration:47,tMin:27,notes:'A ray in the sand',profile:[[0,0,27],[300,15,27],[1800,18,27],[2820,0,27]],maxDepth:18,buddy:'Private',gearIds:['private']};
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
 feedIndex:async({owner,byActor})=>({records:records.filter(r=>r.type==='FeedItem'&&r.fields[byActor?'actor':'owner']===owner)}),
 feedRead:async({name})=>records.find(r=>r.name===name),
 feedWrite:async r=>{
  const {name,actor,owner,thread,kind}=r;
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
          window.saved=[];
          window.Capacitor={isNativePlatform:()=>true,registerPlugin:n=>n==='SlatePublish'?{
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
    shot('app-feed')
    assert page.locator('.sf').count() == 1, page.locator('#app').inner_text()
    assert page.locator('.sf .likers').inner_text().endswith('1')
    tap('.chaka')
    page.wait_for_selector('.chaka[aria-pressed=true]')
    assert page.evaluate("writes.at(-1).keys.join(',')==='alex-key,maya-key,sam-key'")
    tap('.commentLink')
    page.wait_for_selector('.reply')
    shot('app-comments')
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
    page.wait_for_function("writes.some(r=>r.kind==='post')")
    post = page.evaluate("writes.find(r=>r.kind==='post')")
    assert post['keys'] == ['alex-key','maya-key']
    assert 'Private' not in post['body'] and 'start' not in post['body'] and 'maxDepth' not in post['body']
    page.goto('https://slate.test/#more')
    tap('[data-act=settings]')
    page.wait_for_selector('[data-feed=privacy]:enabled')
    page.wait_for_selector('#toast.on',state='hidden')
    shot('app-settings')
    for v in ('false','true'):
        tap('[data-key=location]')
        page.wait_for_selector(f'[data-key=location][aria-checked={v}]:enabled')
        assert page.evaluate("'pin' in JSON.parse(writes.filter(r=>r.kind==='post').at(-1).body)") == (v == 'true')
    page.evaluate('window.offlineOnce=true')
    tap('[data-key=note]')
    tap('[data-feed=refresh]')
    page.wait_for_selector('[data-key=note][aria-checked=false]:enabled')
    assert page.evaluate("!('note' in JSON.parse(writes.filter(r=>r.kind==='post').at(-1).body))")
    tap('#top [data-act=back]')
    page.wait_for_url('**/#more')
    page.goto('https://slate.test/#buddies')
    tap('[data-tab=feed]')
    page.wait_for_selector('.sf')
    tap('.commentLink')
    page.wait_for_selector('.sf-thread input:focus')
    page.goto('https://slate.test/#dive-demo')
    tap('[data-act=dive-menu]')
    tap('#pop [data-act=feed-review]')
    tap('[data-feed=remove]')
    assert not page.evaluate("records.some(x=>x.fields.actor==='alex'&&x.fields.kind==='post')")
    page.evaluate("records.splice(0,records.length,...records.filter(x=>x.type!=='FeedItem'))")
    page.goto('https://slate.test/#buddies')
    tap('[data-tab=feed]')
    page.wait_for_selector('#app .empty .bowl')
    page.wait_for_selector('#toast.on',state='hidden')
    shot('app-empty')
    tap('.empty [data-act=add-buddy]')
    page.wait_for_selector('#bd-q:focus')
    pills = page.locator('[aria-label="Buddy list"]')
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
      const lines = document.querySelector('#top .pl').getClientRects();
      return lines[lines.length-1].top === document.querySelector('#top .dt').getBoundingClientRect().top;
    }''')
    assert not errors, errors
    page.close()
    print(theme, 'passed')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--no-sandbox'])
        for scenario in ('existing','new','offline','web'):
            onboarding(browser, scenario)
        for theme in ('light','dark'):
            fingerprint(browser, theme)
            check(browser, theme)
        browser.close()
