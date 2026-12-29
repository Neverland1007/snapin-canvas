import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source=await readFile(new URL('../src/backend/desktop-focus.js',import.meta.url),'utf8');
const root='http://127.0.0.1:52184/';
const primary=root+'?project=first#snapin-dock';

// Run the actual JXA entry point without accessing system settings or real tabs.
function probe(id,groups,{running=true,denied=false,native=false}={}){
  const actions=[];
  const windows=groups.map((urls,i)=>{
    const items=urls.map((url,j)=>({
      url:()=>url,focus:()=>actions.push(['focus',i,j]),select:()=>actions.push(['select',i,j])
    }));
    const tabs=Object.assign(()=>items,items,{url:()=>urls});
    return {
      tabs,mode:()=>urls.private?'incognito':'normal',
      get minimized(){return ()=>true},set minimized(v){actions.push(['minimized',i,v])},
      get miniaturized(){return ()=>true},set miniaturized(v){actions.push(['miniaturized',i,v])},
      get index(){return ()=>i+1},set index(v){actions.push(['index',i,v])},
      set activeTabIndex(v){actions.push(['chromium',i,v-1])},
      set currentTab(v){actions.push(['safari',i,items.indexOf(v)])}
    };
  });
  let queries=0;
  const run=runInNewContext(source+'\nrun',{
    ...(native?{snapinRoot:root}:{}),
    ObjC:{import(){},unwrap:x=>x},
    $:{NSWorkspace:{sharedWorkspace:{URLForApplicationToOpenURL:u=>u}},
      NSURL:{URLWithString:u=>u},NSBundle:{bundleWithURL:()=>({bundleIdentifier:id})},
      NSRunningApplication:{runningApplicationsWithBundleIdentifier:()=>({count:String(Number(running))})}},
    Application:target=>{
      assert.equal(target,id);
      queries++;
      if(denied)throw Error('automation denied');
      return {windows:()=>windows,activate:()=>actions.push(['activate'])};
    }
  });
  const status=run(native?[]:[root]);
  return {status,actions,queries};
}

for(const [id,command] of [
  ['company.thebrowser.dia','focus'],['company.thebrowser.Browser','select'],
  ['com.apple.Safari','safari'],['com.google.Chrome','chromium'],
  ['com.microsoft.edgemac','chromium'],['com.brave.Browser','chromium'],
  ['org.chromium.Chromium','chromium'],['com.vivaldi.Vivaldi','chromium'],
  ['com.operasoftware.Opera','chromium']
]){
  test(id+' selects the marked tab across windows without navigating',()=>{
    const result=probe(id,[[root+'?project=second'],[root+'api/session',primary]]);
    assert.equal(result.status,'focused');
    assert.deepEqual(result.actions,[
      [command==='safari'?'miniaturized':'minimized',1,false],
      [command,1,1],...(command==='focus'?[]:[['index',1,1]]),['activate']
    ]);
  });
}

test('only exact board origins and the front-end root are eligible',()=>{
  const result=probe('com.google.Chrome',[
    [root+'api/session',root+'assets/logo.svg',root+'preview?project=first',
      'https://example.com/?url='+root,'http://127.0.0.1:521840/','http://127.0.0.1:52185/',
      'http://localhost:52184/','https://127.0.0.1:52184/',null],
    Object.assign([primary],{private:true})
  ]);
  assert.deepEqual(result,{status:'missing',actions:[],queries:1});
  assert.equal(probe('com.apple.Safari',[[root+'?project=existing']]).status,'focused');
  assert.equal(probe('company.thebrowser.dia',[[root]]).status,'focused');
});

test('browser closed, unsupported or permission denied falls back without activation',()=>{
  assert.deepEqual(probe('com.apple.Safari',[],{running:false}),{status:'missing',actions:[],queries:0});
  assert.deepEqual(probe('org.mozilla.firefox',[[primary]]),{status:'fallback',actions:[],queries:0});
  assert.deepEqual(probe('com.google.Chrome',[[primary]],{denied:true}),{status:'fallback',actions:[],queries:1});
});

test('a tab that navigated away between lookup and selection is left alone',()=>{
  const {focusBoard}=runInNewContext(source+'\n({focusBoard})');
  const tabs={url:()=>[primary],0:{url:()=>'https://example.org/'}};
  assert.equal(focusBoard({windows:()=>[{tabs}]},'safari',root),'missing');
});

test('native helper and command line select the same tab without retaining a previous target',()=>{
  for(const id of ['company.thebrowser.dia','com.google.Chrome','com.apple.Safari']){
    for(const windows of [[[root,primary]],[[root+'api/session']],[[root+'?project=new']]]){
      assert.deepEqual(probe(id,windows,{native:true}),probe(id,windows));
    }
  }
});
