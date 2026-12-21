'use strict';
// Only a single, data-only request on main selects the GET-only recovery lane.
// Never interpret a commit message, input, or request field as executable code.
const {execFileSync}=require('node:child_process');
const REQUEST='.github/requests/event-discord-backup-recovery.json';
const SHA=/^[a-f0-9]{40}(?![\s\S])/;
const RUN=/^[1-9][0-9]{5,19}(?![\s\S])/;
const NONCE=/^[a-f0-9]{32}(?![\s\S])/;
function requestError(){return new Error('EVENT_BACKUP_REQUEST_INVALID');}
function parseRequest(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>1024)throw requestError();
 let data;
 try{data=JSON.parse(raw);}catch{throw requestError();}
 if(!data||typeof data!=='object'||Array.isArray(data)||
  !((data.version===1&&Object.keys(data).sort().join(',')==='backupRunId,requestId,version')||
    (data.version===2&&data.operation==='attachment-diagnosis'&&Object.keys(data).sort().join(',')==='backupRunId,operation,requestId,version'))||
  typeof data.backupRunId!=='string'||!RUN.test(data.backupRunId)||
  typeof data.requestId!=='string'||!NONCE.test(data.requestId))throw requestError();
 return data;
}
function classify({before,after,git=(args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:8*1024*1024})}){
 if(!SHA.test(before||'')||!SHA.test(after||'')||/^0+$/.test(before)||/^0+$/.test(after))throw requestError();
 const paths=git(['diff','--name-only','-z','--no-renames',before,after,'--']).split('\0').filter(Boolean);
 if(!paths.includes(REQUEST))return {route:'normal'};
 // Reject mixed requests, deletions, symlinks, and unchanged/replayed request IDs.
 if(paths.length!==1)throw requestError();
 const entry=git(['ls-tree',after,'--',REQUEST]);
 if(!/^100644 blob [a-f0-9]{40}\t/.test(entry))throw requestError();
 const current=parseRequest(git(['show',after+':'+REQUEST]));
 const previousEntry=git(['ls-tree',before,'--',REQUEST]);
 if(/^100644 blob [a-f0-9]{40}\t/.test(previousEntry)){
  let previous=null;
  const previousRaw=git(['show',before+':'+REQUEST]);
  try{previous=parseRequest(previousRaw);}catch{/* old malformed request is inert */}
  if(previous?.requestId===current.requestId)throw requestError();
 }
 return {route:current.version===2?'attachment-diagnosis':'discord-recovery',backupRunId:current.backupRunId};
}
if(require.main===module){
 try{
  const {before,after}=process.env;
  const result=classify({before,after});
  // Only fixed route and validated decimal run ID; no original data or secrets.
  process.stdout.write('route='+result.route+'\n'+(result.backupRunId?'backup_run_id='+result.backupRunId+'\n':''));
 }catch{console.error('EVENT_BACKUP_REQUEST_INVALID');process.exitCode=1;}
}
module.exports={REQUEST,parseRequest,classify};
