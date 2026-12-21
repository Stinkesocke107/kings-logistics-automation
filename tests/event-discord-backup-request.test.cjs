'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {REQUEST,parseRequest,classify}=require('../scripts/event-discord-backup-request.cjs');
const A='a'.repeat(40),B='b'.repeat(40);
const run='50717332955',one='1'.repeat(32),two='2'.repeat(32);
const make=(requestId=one,backupRunId=run)=>JSON.stringify({version:1,backupRunId,requestId});
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kings-recovery-request-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const git=args=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','ignore']});
 git(['init','-q']);git(['config','user.name','Test']);git(['config','user.email','test@example.invalid']);
 const write=(f,s)=>{fs.mkdirSync(path.dirname(path.join(dir,f)),{recursive:true});fs.writeFileSync(path.join(dir,f),s);};
 const commit=()=>{git(['add','-A']);git(['commit','-qm','synthetic']);return git(['rev-parse','HEAD']).trim();};
 write('regular.txt','old');const initial=commit();
 return {dir,git,write,commit,initial};
}
test('request schema admits only a versioned decimal run ID and opaque request ID',()=>{
 assert.deepEqual(parseRequest(make()),{version:1,backupRunId:run,requestId:one});
 for(const raw of ['junk','[]','null',make(one,'$(whoami)'),make(one,'1\nroute=normal'),make(one,run+'\n'),make(one+'\n'),make(one,123456),make('abc'),
  JSON.stringify({version:1,backupRunId:run,requestId:one,command:'publish'}),make(one,'0'.repeat(20)), ' '.repeat(1025)]){
  assert.throws(()=>parseRequest(raw),/EVENT_BACKUP_REQUEST_INVALID/);
 }
});
test('isolated committed request selects only the recovery route, and ordinary pushes ignore old requests',t=>{
 const e=fixture(t);
 e.write(REQUEST,make());const first=e.commit();
 assert.deepEqual(classify({before:e.initial,after:first,git:e.git}),{route:'discord-recovery',backupRunId:run});
 e.write('regular.txt','new');const normal=e.commit();
 assert.deepEqual(classify({before:first,after:normal,git:e.git}),{route:'normal'});
 e.write(REQUEST,make(two));const retry=e.commit();
 assert.deepEqual(classify({before:normal,after:retry,git:e.git}),{route:'discord-recovery',backupRunId:run});
});
test('mixed change, unchanged nonce, symlink, invalid request and deletion fail closed',t=>{
 const e=fixture(t);
 e.write(REQUEST,make());const first=e.commit();
 e.write(REQUEST,make(one,'50717332956'));const replay=e.commit();
 assert.throws(()=>classify({before:first,after:replay,git:e.git}),/EVENT_BACKUP_REQUEST_INVALID/);
 e.write(REQUEST,make(two));e.write('regular.txt','changed');const mixed=e.commit();
 assert.throws(()=>classify({before:replay,after:mixed,git:e.git}),/EVENT_BACKUP_REQUEST_INVALID/);
 e.write(REQUEST,'invalid');const invalid=e.commit();
 assert.throws(()=>classify({before:mixed,after:invalid,git:e.git}),/EVENT_BACKUP_REQUEST_INVALID/);
 fs.unlinkSync(path.join(e.dir,REQUEST));const deleted=e.commit();
 assert.throws(()=>classify({before:invalid,after:deleted,git:e.git}),/EVENT_BACKUP_REQUEST_INVALID/);
 fs.symlinkSync('regular.txt',path.join(e.dir,REQUEST));const symlink=e.commit();
 assert.throws(()=>classify({before:deleted,after:symlink,git:e.git}),/EVENT_BACKUP_REQUEST_INVALID/);
 assert.throws(()=>classify({before:'0'.repeat(40),after:B,git:e.git}),/EVENT_BACKUP_REQUEST_INVALID/);
});
test('protected workflow routes all other push jobs away from request; only read-only verification receives the secrets',()=>{
 const yaml=fs.readFileSync(path.join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
 const jobs=yaml.split('\njobs:\n')[1].split(/\n(?=  [a-z_]+:\n)/);
 const get=name=>jobs.find(j=>j.startsWith('  '+name+':\n'));
 assert.match(yaml,/      - '\.github\/requests\/event-discord-backup-recovery\.json'/);
 const gate=get('classify_event_route'),restore=get('event_discord_recovery_request');
 assert.match(gate,/permissions:\n      contents: read/);
 assert.doesNotMatch(gate,/secrets\./);
 assert.match(restore,/github\.ref == 'refs\/heads\/main'/);
 assert.match(restore,/github\.event_name == 'push'/);
 assert.match(restore,/needs\.classify_event_route\.outputs\.route == 'discord-recovery'/);
 assert.match(restore,/contents: read/);
 assert.match(restore,/persist-credentials: false/);
 assert.match(restore,/run: node event-original-backup-discord\.js verify "\$BACKUP_RUN_ID"/);
 assert.doesNotMatch(restore,/contents: write|actions: write|upload-artifact|gh run download|event-original-backup\.js capture|continue-on-error|node .* publish/);
 for(const name of ['verify','invitation_source_verify','event_integrated_source_verify','convoy_statistics_existing_panel','convoy_statistics_monthly','event_original_backup','report']){
  const j=get(name);assert.ok(j,name);
  assert.match(j,/needs: (?:\[)?classify_event_route/);
  assert.match(j,/needs\.classify_event_route\.outputs\.route == 'normal'/);
  if(j.includes('always() &&'))assert.match(j,/needs\.classify_event_route\.result == 'success'/);
 }
 for(const name of ['capacity_source_verify','event_staff_command_verify'])assert.match(get(name),/if: .*github\.event_name == 'workflow_dispatch'/);
 assert.match(yaml,/retention-days: 90/);assert.match(yaml,/EVENT_ORIGINAL_BACKUP_PARTIAL_NO_CLEANUP/);
});
test('attachment diagnosis is a separate explicit schema and route; generic actions are rejected',t=>{
 const e=fixture(t),req={version:2,operation:'attachment-diagnosis',backupRunId:run,requestId:two};
 assert.deepEqual(parseRequest(JSON.stringify(req)),req);
 for(const x of [{...req,operation:'publish'},{...req,operation:'attachment-diagnosis\n'},{...req,extra:true},{...req,version:1}]){
  assert.throws(()=>parseRequest(JSON.stringify(x)),/EVENT_BACKUP_REQUEST_INVALID/);
 }
 e.write(REQUEST,make());const first=e.commit();e.write(REQUEST,JSON.stringify(req));const second=e.commit();
 assert.deepEqual(classify({before:first,after:second,git:e.git}),{route:'attachment-diagnosis',backupRunId:run});
 const w=fs.readFileSync(path.join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
 const job=w.slice(w.indexOf('  event_attachment_diagnosis_request:'),w.indexOf('\n  verify:'));
 assert.match(job,/needs\.classify_event_route\.outputs\.route == 'attachment-diagnosis'/);
 assert.match(job,/node event-original-attachment-diagnosis-run\.js capture "\$BACKUP_RUN_ID"/);
 assert.match(job,/git add "\$file"[\s\S]*bash scripts\/git-safe-push\.sh main[\s\S]*node event-original-attachment-diagnosis-run\.js publish "\$BACKUP_RUN_ID"/);
 assert.doesNotMatch(job,/upload-artifact|event-original-backup\.js capture|continue-on-error|actions: write/);
});
