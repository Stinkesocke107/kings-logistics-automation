'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {sandbox}=require('./sandbox.cjs');
const root=path.resolve(__dirname,'..');

const plan=(removed=0)=>({stats:{roleRemovals:removed}});
const authority=(enabled=true)=>({enabled,records:[['dummy','2024-01-01']]});

test('live Loyalty writes are blocked if original private Kings register is missing',()=>{
  const s=sandbox('driver-loyalty-roles.js',{env:{DRIVER_LOYALTY_ROLE_MODE:'live'}});
  assert.throws(()=>s.run('ensureLiveMutationAuthorized('+JSON.stringify(plan(0))+',{enabled:false,records:new Map()}, "live")'),/private original Kings joining-date register is unavailable/);
  assert.throws(()=>s.run('ensureLiveMutationAuthorized('+JSON.stringify(plan(0))+',{enabled:true}, "live")'),/private original Kings joining-date register is unavailable/);
  assert.equal(s.run('ensureLiveMutationAuthorized('+JSON.stringify(plan(0))+',{enabled:true,records:new Map()}, "live")'),true);
});

test('planned live Loyalty removals require a second confirmed operator input',()=>{
  const s=sandbox('driver-loyalty-roles.js',{env:{DRIVER_LOYALTY_ROLE_MODE:'live'}});
  for(const count of [1,2,5]){
    assert.throws(()=>s.run('ensureLiveMutationAuthorized('+JSON.stringify(plan(count))+',{enabled:true,records:new Map()}, "live", "")'),/explicit separate removal confirmation/);
    assert.equal(s.run('ensureLiveMutationAuthorized('+JSON.stringify(plan(count))+',{enabled:true,records:new Map()}, "live", "confirmed")'),true);
  }
  assert.throws(()=>s.run('ensureLiveMutationAuthorized('+JSON.stringify(plan(6))+',{enabled:true,records:new Map()}, "live", "confirmed")'),/too many role removals/);
  assert.equal(s.run('MAX_ROLE_REMOVALS_PER_RUN'),5);
});

test('dry-run remains read-only even without register or removal confirmation',async()=>{
  const s=sandbox('driver-loyalty-roles.js',{env:{DRIVER_LOYALTY_ROLE_MODE:'dry-run'},fetch:async()=>{throw Error('No network write allowed');}});
  assert.equal(s.run('ensureLiveMutationAuthorized('+JSON.stringify(plan(2))+',{enabled:false}, "dry-run")'),true);
  await assert.rejects(s.run('discord("/guilds/fake/members/fake/roles/fake",{method:"DELETE"})'),/Dry-run cannot write Discord roles/);
  assert.equal(s.calls.length,0);
});

test('live role API errors do not disclose member IDs or response bodies in public CI',async()=>{
  const s=sandbox('driver-loyalty-roles.js',{
    env:{DRIVER_LOYALTY_ROLE_MODE:'live'},
    fetch:async()=>new Response('private-marker-never-print',{status:403})
  });
  await assert.rejects(s.run('discord("/guilds/1/members/private-member-id/roles/3",{method:"GET"})'),error=>{
    assert.match(error.message,/HTTP 403/);
    assert.doesNotMatch(error.message,/private-member-id|private-marker-never-print/);
    return true;
  });
  assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].options.method,'GET');
});

test('production workflow requires independent manual checkbox before role-removal writes',()=>{
  const yaml=fs.readFileSync(path.join(root,'.github','workflows','driver-achievements.yml'),'utf8');
  const source=fs.readFileSync(path.join(root,'driver-loyalty-roles.js'),'utf8');
  assert.match(yaml,/confirm_role_removals:/);
  assert.match(yaml,/default: false/);
  assert.match(yaml,/DRIVER_LOYALTY_ROLE_REMOVALS_CONFIRMATION:/);
  assert.match(yaml,/inputs\.confirm_role_removals == true/);
  assert.match(source,/ensureLiveMutationAuthorized\(plan, register\);/);
  assert.match(source,/MAX_ROLE_REMOVALS_PER_RUN = 5/);
});

test('blocked aggregate dry-run can be recorded but does not permit live role writes',()=>{
  const dry=sandbox('driver-loyalty-roles.js',{env:{DRIVER_LOYALTY_ROLE_MODE:'dry-run'}});
  const live=sandbox('driver-loyalty-roles.js',{env:{DRIVER_LOYALTY_ROLE_MODE:'live'}});
  const expr=`planDiscordLoyalty(
    [{user:{id:'driver'},roles:['full']}, ...Array.from({length:6},(_,i)=>({user:{id:'former-'+i},roles:['umbrella']}))],
    {driver:{id:'full'},ids:['umbrella'],umbrella:{id:'umbrella'},tiers:[]},
    new Date('2026-12-02T00:00:00Z'), {enabled:true,records:new Map()},
    {recordBlockedPreview:true})`;
  const result=dry.run(expr);
  assert.equal(result.stats.roleRemovals,6);
  assert.equal(result.reviewRequired,true);
  assert.throws(()=>live.run(expr),/Unusually large Loyalty role-removal plan/);
  assert.equal(dry.calls.length,0);
  assert.equal(live.calls.length,0);
});

test('blocked dry-run remains a failure after privacy-safe summary persistence',()=>{
  const source=fs.readFileSync(path.join(root,'driver-loyalty-roles.js'),'utf8');
  const yaml=fs.readFileSync(path.join(root,'.github','workflows','driver-achievements.yml'),'utf8');
  assert.match(source,/MANAGEMENT_REVIEW_REQUIRED/);
  assert.match(source,/writeSummary\(summary\);[\s\S]*if \(plan\.reviewRequired\)[\s\S]*throw new Error/);
  assert.match(yaml,/steps\.loyalty_mode\.outputs\.mode == 'dry-run' && steps\.loyalty_sync\.outcome == 'failure'/);
  assert.doesNotMatch(yaml,/continue-on-error:\s*true/);
});

test('explicit bounded batch preserves whole member transitions and total approval limits',()=>{
  const s=sandbox('driver-loyalty-roles.js',{env:{DRIVER_LOYALTY_ROLE_MODE:'live',DRIVER_LOYALTY_BATCH_APPROVAL:'confirmed'}});
  const full={stats:{roleAdditions:13,roleRemovals:7},changes:[
    ...Array.from({length:7},(_,i)=>({userId:'synthetic-'+i,add:['next'],remove:['old']})),
    ...Array.from({length:6},(_,i)=>({userId:'extra-'+i,add:['earned'],remove:[]}))
  ]};
  const expr=JSON.stringify(full);
  const batch=s.run('selectBoundedBatch('+expr+',13,7)');
  assert.equal(batch.stats.roleRemovals,5);
  assert.equal(batch.stats.roleAdditions,11);
  assert.equal(batch.remainingRoleRemovals,2);
  assert.equal(batch.remainingRoleAdditions,2);
  assert.ok(batch.changes.every(c=>c.add.length===1));
  assert.throws(()=>s.run('selectBoundedBatch('+expr+',12,7)'),/exceeds explicitly approved/);
  assert.throws(()=>s.run('selectBoundedBatch('+expr+',13,6)'),/exceeds explicitly approved/);
  assert.equal(s.calls.length,0);
});
test('batch preflight and approval are explicitly restricted to manual workflow inputs',()=>{
  const yaml=fs.readFileSync(path.join(root,'.github','workflows','driver-achievements.yml'),'utf8');
  assert.match(yaml,/bounded_batch:\s*\n[\s\S]*?default: false/);
  assert.match(yaml,/DRIVER_LOYALTY_BATCH_APPROVAL:.*github.event_name == 'workflow_dispatch'.*inputs.role_sync_mode == 'live'.*inputs.bounded_batch == true/);
  assert.match(yaml,/DRIVER_LOYALTY_BATCH_PREFLIGHT:.*github.event_name == 'workflow_dispatch'/);
  const source=fs.readFileSync(path.join(root,'driver-loyalty-roles.js'),'utf8');
  assert.match(source,/ensureLiveMutationAuthorized\(plan, register\);/);
  assert.match(source,/await applyVerifiedRolePlan\(change, managed\)/);
});
test('role readback stops on changed member state before any write',async()=>{
  const s=sandbox('driver-loyalty-roles.js',{env:{DRIVER_LOYALTY_ROLE_MODE:'live'},fetch:async()=>new Response(JSON.stringify({user:{id:'123'},roles:['full','unexpected']}),{status:200})});
  await assert.rejects(s.run("applyVerifiedRolePlan({userId:'123',member:{roles:['full','old']},isDriver:true,add:['next'],remove:['old']},{driver:{id:'full'},ids:['old','next','unexpected']})"),/state changed/);
  assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].options.method,'GET');
});
