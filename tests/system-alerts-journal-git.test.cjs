'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const {createRequire}=require('node:module');
const ROOT=path.resolve(__dirname,'..');
const SOURCE=path.join(ROOT,'system-alerts.js');
const SCRIPT=path.join(ROOT,'scripts/git-safe-push.sh');
const branding=require('../kings-branding');
const run=(cwd,args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trimEnd();

test('durable alert journal verifies the actual isolated Git remote before authorizing a POST',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'kings-alert-journal-'));
  try{
    const repo=path.join(tmp,'repo'),remote=path.join(tmp,'remote.git');
    fs.mkdirSync(repo);
    run(tmp,['init','--bare',remote]);
    run(repo,['init','-b','main']);
    run(repo,['config','user.name','Local test']);run(repo,['config','user.email','test@example.invalid']);
    run(repo,['remote','add','origin',remote]);
    fs.mkdirSync(path.join(repo,'data/api-health'),{recursive:true});fs.mkdirSync(path.join(repo,'scripts'));
    fs.copyFileSync(SCRIPT,path.join(repo,'scripts/git-safe-push.sh'));
    const journal=path.join(repo,'data/system-alerts-state.json');
    fs.writeFileSync(journal,JSON.stringify({version:1,mode:'technical-alerts-only',active:{},pending:{}},null,2)+'\n');
    run(repo,['add','.']);run(repo,['commit','-m','initial fixture']);run(repo,['push','-u','origin','main']);
    const mainBlock="\nmain().catch((error) => {\n  console.error('Kings System Alerts failed:', error.message);\n  process.exit(1);\n});\n";
    const original=fs.readFileSync(SOURCE,'utf8');
    assert.ok(original.includes(mainBlock));
    const code=original.replace(mainBlock,"\nmodule.exports={prepareDelivery,verifyRemoteJournal,persistDurableJournal};\n");
    const localRequire=createRequire(SOURCE),module={exports:{}};
    const proc={env:{DISCORD_BOT_TOKEN:'offline-test-token',GITHUB_ACTIONS:'true',GITHUB_REF:'refs/heads/main',KINGS_ALERT_DURABLE_GIT:'main'},pid:process.pid,exit(){throw Error('unexpected exit');}};
    vm.runInNewContext(code,{module,exports:module.exports,require:n=>n==='./kings-branding'?{...branding,installDiscordBranding(){}}:localRequire(n),
      __dirname:repo,process:proc,console,fetch:()=>{throw Error('Network forbidden');},AbortSignal,setTimeout});
    const api=module.exports;
    api.verifyRemoteJournal();
    const health={checkedAt:new Date().toISOString(),status:'UNHEALTHY',summary:{criticalIssues:1,warnings:0},issues:[{id:'controlled-test',severity:'critical',system:'Test',message:'Mock only'}]};
    const prepared=api.prepareDelivery(health,JSON.parse(fs.readFileSync(journal,'utf8')));
    api.persistDurableJournal(prepared.state);
    assert.deepEqual(JSON.parse(run(repo,['show','origin/main:data/system-alerts-state.json'])),JSON.parse(fs.readFileSync(journal,'utf8')));
    prepared.state.outbox.batches[0].status='attempted';
    api.persistDurableJournal(prepared.state);
    assert.equal(JSON.parse(run(repo,['show','origin/main:data/system-alerts-state.json'])).outbox.batches[0].status,'attempted');
    // A changed local journal cannot authorize delivery against older main.
    fs.writeFileSync(journal,'{}\n');
    assert.throws(()=>api.verifyRemoteJournal(),/differs from durable main/);
    proc.env.KINGS_ALERT_DURABLE_GIT='';
    assert.throws(()=>api.persistDurableJournal(prepared.state),/not enabled/);
    assert.equal(JSON.parse(run(repo,['show','origin/main:data/system-alerts-state.json'])).outbox.batches[0].status,'attempted');
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
});
