'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync,spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const yaml=fs.readFileSync(path.join(root,'.github/workflows/convoy-checker.yml'),'utf8');
const block=yaml.split('      - name: Persist healthy convoy count baseline\n')[1]
  .split('      - name: Generate convoy overview statistics')[0];
const script=block.split('        run: |\n')[1].replace(/^ {10}/gm,'').trim();
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const snapshot='data/convoy-completeness-state.json',health='data/api-health/convoy-test.json';
function fixture(t){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'kings-convoy-persistence-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const remote=path.join(base,'remote.git'),work=path.join(base,'work');
 fs.mkdirSync(work);git(base,'init','--bare','--initial-branch=main',remote);
 git(work,'init','--initial-branch=main');
 git(work,'config','user.name','Fixture');git(work,'config','user.email','fixture@example.test');
 fs.mkdirSync(path.join(work,'data/api-health'),{recursive:true});
 fs.mkdirSync(path.join(work,'scripts'));
 fs.copyFileSync(path.join(root,'scripts/git-safe-push.sh'),path.join(work,'scripts/git-safe-push.sh'));
 fs.writeFileSync(path.join(work,snapshot),'{"updatedAt":"2026-01-01T00:00:00Z"}\n');
 fs.writeFileSync(path.join(work,health),'{"ok":false}\n');
 fs.writeFileSync(path.join(work,'data/unrelated.json'),'{"untouched":true}\n');
 git(work,'add','.');git(work,'commit','-m','baseline');git(work,'remote','add','origin',remote);git(work,'push','-u','origin','main');
 fs.writeFileSync(path.join(work,snapshot),'{"updatedAt":"2026-01-01T00:15:00Z"}\n');
 fs.writeFileSync(path.join(work,health),'{"ok":true}\n');
 const run=()=>spawnSync('bash',['-c',script],{cwd:work,encoding:'utf8',env:{...process.env,GIT_SAFE_PUSH_ATTEMPTS:'1',GIT_SAFE_PUSH_BASE_DELAY_SECONDS:'0'}});
 const remoteFile=file=>git(remote,'show','main:'+file);
 return {work,remote,base,run,remoteFile};
}
test('real clean safe-push persists completeness and API health atomically, then reads remote baseline back',t=>{
 const f=fixture(t),r=f.run();
 assert.equal(r.status,0,r.stdout+r.stderr);
 assert.match(r.stdout,/CONVOY_COMPLETENESS_STORED_READBACK_VERIFIED/);
 assert.equal(JSON.parse(f.remoteFile(snapshot)).updatedAt,'2026-01-01T00:15:00Z');
 assert.equal(JSON.parse(f.remoteFile(health)).ok,true);
});
test('unrelated tracked mutation blocks publication without reset or fabricated readback',t=>{
 const f=fixture(t);
 fs.writeFileSync(path.join(f.work,'data/unrelated.json'),'{"untouched":false}\n');
 const r=f.run();
 assert.notEqual(r.status,0);
 assert.doesNotMatch(r.stdout,/CONVOY_COMPLETENESS_STORED_READBACK_VERIFIED/);
 assert.equal(JSON.parse(f.remoteFile(snapshot)).updatedAt,'2026-01-01T00:00:00Z');
 assert.equal(JSON.parse(fs.readFileSync(path.join(f.work,'data/unrelated.json'))).untouched,false);
});
test('overlapping remote baseline fails closed and never overwrites newer source',t=>{
 const f=fixture(t),other=path.join(f.base,'other');
 git(f.base,'clone',f.remote,other);git(other,'config','user.name','Fixture');git(other,'config','user.email','fixture@example.test');
 fs.writeFileSync(path.join(other,snapshot),'{"updatedAt":"2026-01-01T00:20:00Z"}\n');
 git(other,'add',snapshot);git(other,'commit','-m','newer baseline');git(other,'push','origin','main');
 const r=f.run();
 assert.notEqual(r.status,0);
 assert.doesNotMatch(r.stdout,/CONVOY_COMPLETENESS_STORED_READBACK_VERIFIED/);
 assert.equal(JSON.parse(f.remoteFile(snapshot)).updatedAt,'2026-01-01T00:20:00Z');
});
test('live workflow requires durable baseline success and restricts writes to owned paths',()=>{
 assert.match(block,/id: convoy_baseline/);
 assert.match(block,/steps\.mode\.outputs\.dry_run != 'true'/);
 assert.match(block,/steps\.convoy_completeness\.outcome == 'success'/);
 assert.doesNotMatch(block,/git reset --hard/);
 assert.match(yaml,/Require durable live Convoy completeness baseline[\s\S]*?BASELINE_OUTCOME:[^\n]*steps\.convoy_baseline\.outcome[\s\S]*?exit 1/);
});
