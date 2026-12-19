'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../driver-achievements.js'),'utf8').replace(/main\(\)\.catch\([\s\S]*$/,'');
function setup(exists,raw){
 const sandbox={Buffer,require:n=>n==='fs'?{existsSync:()=>exists,readFileSync:()=>raw}:n==='./kings-branding'?{installDiscordBranding(){}}:require(n),__dirname:'/synthetic',process:{env:{DRIVER_STATE_KEY:'x'.repeat(32),DISCORD_BOT_TOKEN:'synthetic'}},console};
 vm.createContext(sandbox);vm.runInContext(source,sandbox);
 return code=>vm.runInContext(code,sandbox);
}
test('missing achievement state permits baseline but corrupt existing state does not',()=>{
 assert.equal(setup(false,'')('loadAchievementState()'),null);
 for(const raw of ['{broken','null','false','{}'])assert.throws(()=>setup(true,raw)('loadAchievementState()'));
});
test('encrypted invalid achievement root cannot become empty baseline',()=>{
 const run=setup(true,'');
 assert.throws(()=>run("readJson=()=>encrypt({version:1,mode:'recognition-only'},'kings-driver-achievements-v1');loadAchievementState()"),/invalid/);
});
