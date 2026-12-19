const {test}=require('node:test');
const assert=require('node:assert/strict');
const {convoyField}=require('../central-overview-convoy');
const now=Date.parse('2026-12-19T12:00:00Z');
const row={key:'2026-12',total:6,kings:1,external:3,other:2,categorySplit:{partner:2,external:1},observedAt:'2026-12-19T10:00:00Z',closed:false};
const state={version:1,applied:[row],pending:[{...row,total:99}]};
test('overview uses acknowledged current month and distinguishes registration from attendance',()=>{
 assert.match(convoyField(state,now).value,/\*\*6\*\* elapsed registered convoys/);
 assert.match(convoyField(state,now).value,/Partner: \*\*2\*\* · External: \*\*1\*\*/);
 assert.doesNotMatch(convoyField(state,now).value,/99/);
});
test('overview rejects stale, missing, future and inconsistent aggregate',()=>{
 for(const r of [null,{...row,observedAt:'2026-12-16T10:00:00Z'},{...row,observedAt:'2026-12-19T13:00:00Z'},{...row,total:7},{...row,categorySplit:{partner:9,external:0}}]){
 assert.match(convoyField({version:1,applied:r?[r]:[]},now).value,/unavailable — not zero/);
 }
 const {categorySplit,...legacy}=row;
 assert.match(convoyField({version:1,applied:[legacy]},now).value,/Partner \/ External combined/);
});
