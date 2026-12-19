'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  officialWebhookId, selectChannel, assertPrivateLeadershipChannel,
  parseWelcomeMessage, selectEarliestWelcomes, currentDrivers,
  buildWelcomeRows, buildWelcomePages, generateWelcomeReview
} = require('../driver-welcome-register-review.js');

const GUILD = '1114967437788577792';
const SOURCE = '1777777777777777771';
const DEST = '1777777777777777772';
const WEBHOOK = '444444444444444444';
const DRIVER = '111111111111111111';
const TRIAL = '222222222222222222';
const FORMER = '333333333333333333';
const DRIVER_ROLE = '1204836048845410405';
const TRIAL_ROLE = '170000000000000001';
const MANAGEMENT_ROLE = '170000000000000002';
const BOT = '999000000000000003';
const webhookUrl = 'https://discord.com/api/webhooks/'+WEBHOOK+'/test-token';

function welcome(discordId=DRIVER, timestamp='2026-10-01T12:30:00.000Z', id='900000000000000001') {
  return {
    id, webhook_id:WEBHOOK, timestamp, content:'<@'+discordId+'>',
    embeds:[{
      title:'👑 Welcome to the Kings Family!',
      description:'Please welcome <@'+discordId+'> to **Kings Logistics** as a **Driver**!'
    }]
  };
}
function privateChannel() {
  return {
    id:DEST,guild_id:GUILD,name:'🚛｜driver-leadership',type:0,
    permission_overwrites:[
      {id:GUILD,type:0,allow:'0',deny:'1024'},
      {id:MANAGEMENT_ROLE,type:0,allow:'1024',deny:'0'}
    ]
  };
}
function roles() {
  return [
    {id:GUILD,name:'@everyone',permissions:'0'},
    {id:DRIVER_ROLE,name:'Kings Driver'},
    {id:TRIAL_ROLE,name:'Kings Trial'},
    {id:MANAGEMENT_ROLE,name:'Driver Operations Manager',permissions:'0'}
  ];
}
function members() {
  return [
    {user:{id:DRIVER,bot:false},roles:[DRIVER_ROLE]},
    {user:{id:TRIAL,bot:false},roles:[TRIAL_ROLE]},
    {user:{id:FORMER,bot:false},roles:[]}
  ];
}
test('extract only official webhook welcome messages with one unambiguous Discord ID',()=>{
  assert.equal(officialWebhookId(webhookUrl),WEBHOOK);
  assert.throws(()=>officialWebhookId('https://evil.example/api/webhooks/'+WEBHOOK+'/x'),/belong to Discord/);
  assert.throws(()=>officialWebhookId('not a URL'),/missing or invalid/);
  assert.equal(parseWelcomeMessage(welcome(),WEBHOOK).discordId,DRIVER);
  assert.equal(parseWelcomeMessage(welcome(),WEBHOOK).sentAt,'2026-10-01T12:30:00.000Z');
  assert.equal(parseWelcomeMessage(welcome(),FORMER),null,'Different webhook cannot impersonate welcome');
  const promo=welcome();promo.embeds[0].title='🎉 Congratulations on Becoming a Kings Driver!';
  assert.equal(parseWelcomeMessage(promo,WEBHOOK),null,'Promotion is not original onboarding');
  const other=welcome();other.content='<@'+TRIAL+'>';
  assert.equal(parseWelcomeMessage(other,WEBHOOK),null,'Conflicting mentions must be rejected');
  const wrong=welcome();wrong.embeds[0].description='Please welcome a named driver with no verified ID.';
  assert.equal(parseWelcomeMessage(wrong,WEBHOOK),null,'Do not match display names');
});

test('legacy Kings welcome texts from historical bot/webhooks become manual-review candidates',()=>{
  const historic = {
    id:'900000000000000019',
    webhook_id:'888888888888888888',
    author:{id:'888888888888888888',bot:true},
    timestamp:'2025-02-02T12:30:00.000Z',
    content:'<:kings_arrow:1466617263699267694> Please welcome <@'+DRIVER+
      '> to the <:Kings_Logistics_Logo:1545254529648431124> **Kings Family** '+
      'as a **Driver**! We are happy to have you with us.',
    embeds:[]
  };
  const candidate=parseWelcomeMessage(historic,WEBHOOK);
  assert.equal(candidate.discordId,DRIVER);
  assert.equal(candidate.sentAt,'2025-02-02T12:30:00.000Z');
  assert.equal(candidate.sourceKind,'historical-bot-text');
  const withFakeUser={...historic,author:{id:'888888888888888888',bot:false}};
  assert.equal(parseWelcomeMessage(withFakeUser,WEBHOOK),null,
    'A human-written copy of the welcome text is not a verified historical bot candidate');
  const withWrongRecipient={...historic,content:historic.content+' <@'+TRIAL+'>'};
  assert.equal(parseWelcomeMessage(withWrongRecipient,WEBHOOK),null,
    'Conflicting Discord user IDs must never be assigned to one driver');
  const promo={...historic,content:'Congratulations <@'+DRIVER+'> on becoming a Kings Driver!'};
  assert.equal(parseWelcomeMessage(promo,WEBHOOK),null);
  const byName={...historic,content:'Please welcome SomeDriver to the Kings Family as a Driver'};
  assert.equal(parseWelcomeMessage(byName,WEBHOOK),null);
});

test('older webhook welcome embeds count as review-only candidates and preserve old origin',()=>{
  const historic={...welcome(),
    webhook_id:'888888888888888888',
    author:{id:'888888888888888888',bot:true}
  };
  const candidate=parseWelcomeMessage(historic,WEBHOOK);
  assert.equal(candidate.discordId,DRIVER);
  assert.equal(candidate.sourceKind,'historical-bot-embed');
  const index=selectEarliestWelcomes([welcome(DRIVER,'2026-11-01T12:00:00.000Z'),historic],WEBHOOK);
  const rows=buildWelcomeRows([{discordId:DRIVER,role:'Driver'}],index,GUILD,SOURCE);
  assert.equal(rows.length,1);
  assert.equal(rows[0].welcomeFound,true);
  assert.match(rows[0].text,/Older bot source: verify/);
});

test('human-authored Kings Driver Updates welcomes become explicitly unverified review candidates',()=>{
  const manual = {
    id:'900000000000000079',
    author:{id:'777777777777777777',bot:false},
    timestamp:'2025-02-20T12:00:00.000Z',
    content:'👑 Please welcome <@'+DRIVER+'> to the Kings Family! Enjoy your time as a Driver.',
    embeds:[]
  };
  const parsed=parseWelcomeMessage(manual,WEBHOOK);
  assert.equal(parsed.discordId,DRIVER);
  assert.equal(parsed.sourceKind,'manual-staff-text');
  const index=selectEarliestWelcomes([manual],WEBHOOK);
  const rows=buildWelcomeRows([{discordId:DRIVER,role:'Driver'}],index,GUILD,SOURCE);
  assert.equal(rows[0].welcomeFound,true);
  assert.match(rows[0].text,/Manual welcome: verify/);
  assert.match(rows[0].text,/20\.02\.2025/);
  assert.equal(parseWelcomeMessage({...manual,content:'Please welcome '+DRIVER+' to Kings Family'},WEBHOOK),null);
  assert.equal(parseWelcomeMessage({...manual,content:'Congratulations to <@'+DRIVER+'> for promotion to Driver'},WEBHOOK),null);
  assert.equal(parseWelcomeMessage({...manual,content:'Please welcome <@'+DRIVER+'> to another server'},WEBHOOK),null);
  assert.equal(parseWelcomeMessage({...manual,content:manual.content+' <@'+TRIAL+'>'},WEBHOOK),null);
  assert.equal(parseWelcomeMessage({...manual,author:null},WEBHOOK),null);
});

test('multiple welcomes for same member preserve oldest observed message, never claim verified join date',()=>{
  const messages=[
    welcome(DRIVER,'2026-11-01T12:30:00.000Z','900000000000000002'),
    welcome(DRIVER,'2026-10-01T12:30:00.000Z','900000000000000001'),
    welcome(TRIAL,'2026-11-05T12:30:00.000Z','900000000000000003')
  ];
  const map=selectEarliestWelcomes(messages,WEBHOOK);
  assert.equal(map.size,2);
  assert.equal(map.get(DRIVER).count,2);
  assert.equal(map.get(DRIVER).sentAt,'2026-10-01T12:30:00.000Z');
  assert.equal(map.get(DRIVER).messageId,'900000000000000001');
  const rows=buildWelcomeRows([{discordId:DRIVER,role:'Driver'},{discordId:FORMER,role:'Driver'}],map,GUILD,SOURCE);
  assert.equal(rows[0].welcomeFound,true);
  assert.match(rows[0].text,/01\.10\.2026/);
  assert.match(rows[0].text,/2×/);
  assert.match(rows[0].text,new RegExp('discord.com/channels/'+GUILD+'/'+SOURCE+'/900000000000000001'));
  assert.equal(rows[1].welcomeFound,false);
  assert.match(rows[1].text,/No verified welcome in scan/);
});

test('verified Kings Driver and Trial roles determine list, former members excluded',()=>{
  const out=currentDrivers(roles(),members());
  assert.equal(out.length,2);
  assert.deepEqual(out.map(x=>x.discordId),[DRIVER,TRIAL]);
  assert.deepEqual(out.map(x=>x.role),['Driver','Trial']);
  assert.throws(()=>currentDrivers([{id:DRIVER_ROLE,name:'Separator'}],members()),/role not found/);
  assert.throws(()=>currentDrivers(roles(),[members()[0],members()[0]]),/Duplicate Kings Discord/);
});

test('Leadership output is private: @everyone and Driver roles cannot view explicitly',()=>{
  assert.doesNotThrow(()=>assertPrivateLeadershipChannel(privateChannel(),roles(),GUILD));
  const everyone={...privateChannel(),permission_overwrites:[
    {id:GUILD,type:0,allow:'1024',deny:'0'}
  ]};
  assert.throws(()=>assertPrivateLeadershipChannel(everyone,roles(),GUILD),/@everyone View Channel denied/);
  const driverAccess={...privateChannel(),permission_overwrites:[
    ...privateChannel().permission_overwrites,
    {id:DRIVER_ROLE,type:0,allow:'1024',deny:'0'}
  ]};
  assert.throws(()=>assertPrivateLeadershipChannel(driverAccess,roles(),GUILD),/non-Leadership role/);
});

test('CEO-approved readers, CEO and authenticated bot can access Driver Leadership',()=>{
  const access=[
    {id:'170000000000000010',name:'│ Head of HR',permissions:'0'},
    {id:'170000000000000016',name:'HR Manager',permissions:'0'},
    {id:'170000000000000011',name:'Founder & CEO'},
    {id:'170000000000000012',name:'Kings automation',tags:{bot_id:BOT}}
  ];
  const channel={...privateChannel(),permission_overwrites:[
    ...privateChannel().permission_overwrites,
    ...access.map(role=>({id:role.id,type:0,allow:'66560',deny:'0'})),
    {id:BOT,type:1,allow:'1024',deny:'0'}
  ]};
  assert.doesNotThrow(()=>assertPrivateLeadershipChannel(channel,[...roles(),...access],GUILD,BOT));
  assert.throws(()=>assertPrivateLeadershipChannel(channel,[...roles(),...access],GUILD,'999000000000000004'),/non-Leadership role/);
});

test('generic ranks, former Driver leads, unrelated departments and arbitrary grants fail closed',()=>{
  const nameList=['Management','Leadership','Advisor','Driver Director','Driver Team Lead',
    'Team Lead - Driver Services','Director - Driver Operations','Head of Driver Operations','Driver Operations Head','Staff',
    'External Staff','Kings Trial','Kings Driver','Driver Operations Manager Assistant','UNEXPECTED PRIVATE NAME'];
  for(const name of nameList){
    const role={id:'170000000000000013',name};
    const channel={...privateChannel(),permission_overwrites:[
      ...privateChannel().permission_overwrites,{id:role.id,type:0,allow:'1024',deny:'0'}]};
    assert.throws(()=>assertPrivateLeadershipChannel(channel,[...roles(),role],GUILD,BOT),err=>{
      assert.match(err.message,/non-Leadership role/);
      assert.doesNotMatch(err.message,/UNEXPECTED PRIVATE NAME|170000000000000013/);
      return true;
    });
  }
  assert.throws(()=>assertPrivateLeadershipChannel({...privateChannel(),permission_overwrites:[
    ...privateChannel().permission_overwrites,{id:'170000000000000014',type:1,allow:'1024',deny:'0'}
  ]},roles(),GUILD,BOT),/individual View Channel/);
  const duplicate={id:'170000000000000015',name:'│ Driver Operations Manager'};
  assert.throws(()=>assertPrivateLeadershipChannel(privateChannel(),[...roles(),duplicate],GUILD,BOT),/ambiguous role/);
  const unsafe=roles().map(r=>r.id===GUILD?{...r,permissions:'8'}:r);
  assert.throws(()=>assertPrivateLeadershipChannel(privateChannel(),unsafe,GUILD,BOT),/@everyone Administrator/);
  assert.throws(()=>assertPrivateLeadershipChannel({...privateChannel(),permission_overwrites:[
    ...privateChannel().permission_overwrites,privateChannel().permission_overwrites[1]
  ]},roles(),GUILD,BOT),/duplicate permission overwrite/);
  assert.throws(()=>assertPrivateLeadershipChannel({...privateChannel(),permission_overwrites:[
    {id:GUILD,type:0,allow:'1024',deny:'1024'},privateChannel().permission_overwrites[1]
  ]},roles(),GUILD,BOT),/@everyone View Channel denied/);
});

test('read-only preview can inspect welcome history without private publish permission but publish cannot',async()=>{
  const publicDestination={...privateChannel(),permission_overwrites:[
    {id:GUILD,type:0,allow:'1024',deny:'0'}
  ]};
  const payload=data=>new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
  const transport=async (url,options)=>{
    assert.equal(options.method,'GET');
    const route=url.replace('https://discord.com/api/v10','');
    if(route==='/guilds/'+GUILD+'/channels') return payload([
      {id:SOURCE,guild_id:GUILD,name:'🚛｜driver-updates',type:0},publicDestination
    ]);
    if(route==='/guilds/'+GUILD+'/roles') return payload(roles());
    if(route==='/users/@me')return payload({id:BOT,bot:true});
    if(route.startsWith('/guilds/'+GUILD+'/members?'))return payload(members());
    if(route.startsWith('/channels/'+SOURCE+'/messages?'))return payload([welcome()]);
    throw Error('Unexpected read-only Discord path');
  };
  const preview=await generateWelcomeReview({
    token:'test-bot',webhookUrl,transport,enforcePrivateDestination:false
  });
  assert.equal(preview.counts.withWelcome,1);
  assert.equal(preview.pages.length,1);
  await assert.rejects(generateWelcomeReview({
    token:'test-bot',webhookUrl,transport,enforcePrivateDestination:true
  }),/@everyone View Channel denied/);
});

test('paginate Discord output within strict message length and never set Kings joining dates automatically',()=>{
  const base=Array.from({length:80},(_,i)=>({
    discordId:String(200000000000000001n+BigInt(i)),role:'Driver',
    welcomeFound:false,text:'• \`'+String(200000000000000001n+BigInt(i))+'\` • Driver • *No verified welcome in scan*'
  }));
  const pages=buildWelcomePages(base,{completeScan:false,scannedMessages:3000});
  assert.ok(pages.length>1);
  assert.ok(pages.every(page=>page.length<=1900));
  assert.match(pages[0],/Welcome message timestamp ≠ verified Kings joining date/);
  assert.match(pages[0],/Only most recent 3000 messages checked/);
  assert.doesNotMatch(pages.join('\n'),/kings_join_date: \d|auto-assigned|automatic award/i);
});

test('read-only Discord source scan yields ID/date leadership candidates without register writes',async()=>{
  const calls=[];
  const payload=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
  const transport=async (url,options)=>{
    calls.push({url,method:options.method});
    if (options.method!=='GET') throw new Error('Review may not write Discord');
    const route=url.replace('https://discord.com/api/v10','');
    if(route==='/guilds/'+GUILD+'/channels')return payload([
      {id:SOURCE,guild_id:GUILD,name:'🚛｜driver-updates',type:0},
      privateChannel()
    ]);
    if(route==='/guilds/'+GUILD+'/roles')return payload(roles());
    if(route==='/users/@me')return payload({id:BOT,bot:true});
    if(route.startsWith('/guilds/'+GUILD+'/members?'))return payload(members());
    if(route.startsWith('/channels/'+SOURCE+'/messages?'))return payload([
      welcome(DRIVER),
      welcome(FORMER,'2026-10-02T12:30:00.000Z','900000000000000004')
    ]);
    throw Error('Unexpected Discord route '+route);
  };
  const r=await generateWelcomeReview({token:'test-bot',webhookUrl,transport});
  assert.equal(r.counts.currentDrivers,2);
  assert.equal(r.counts.withWelcome,1);
  assert.equal(r.counts.withoutWelcome,1);
  assert.equal(r.counts.completeScan,true);
  assert.equal(r.leadershipChannelId,DEST);
  assert.match(r.pages.join('\n'),new RegExp(DRIVER));
  assert.match(r.pages.join('\n'),new RegExp(TRIAL));
  assert.doesNotMatch(r.pages.join('\n'),new RegExp(FORMER),'Former driver not listed');
  assert.ok(calls.every(c=>c.method==='GET'),'Read-only scan must not write messages');
});

test('reuses existing 42-workflow registry and only runs manual welcome review modes',()=>{
  const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/driver-leadership-reports.yml'),'utf8');
  assert.match(workflow,/welcome-review-preview/);
  assert.match(workflow,/welcome-review-publish/);
  assert.match(workflow,/github\.event_name == 'workflow_dispatch'/);
  assert.match(workflow,/LEADERSHIP_CONSOLIDATED_ONLY: 'false'/);
  assert.match(workflow,/DRIVER_UPDATES_WEBHOOK_URL: \$\{\{ secrets\.DRIVER_UPDATES_WEBHOOK_URL \}\}/);
  assert.match(workflow,/DRIVER_WELCOME_REVIEW_MODE: \$\{\{ inputs\.report/);
  assert.match(workflow,/Read-only Welcome Review privacy preflight/);
  assert.match(workflow,/DRIVER_WELCOME_REVIEW_MODE: preflight/);
  assert.match(workflow,/continue-on-error: true/);
  assert.doesNotMatch(workflow,/run: node driver-welcome-register-review.js[\s\S]*Save.+Register/i);
});


test('approved reader roles cannot have explicit or inherited channel writes or Administrator',()=>{
  const readRole={id:'170000000000000020',name:'HR Manager',permissions:'0'};
  const channel=(allow,deny='0')=>({...privateChannel(),permission_overwrites:[
    ...privateChannel().permission_overwrites,{id:readRole.id,type:0,allow,deny}]});
  assert.doesNotThrow(()=>assertPrivateLeadershipChannel(channel('66560'),[...roles(),readRole],GUILD,BOT));
  const voiceOnly=66560+2**20;
  assert.doesNotThrow(()=>assertPrivateLeadershipChannel(channel(String(voiceOnly)),[...roles(),readRole],GUILD,BOT));
  assert.throws(()=>assertPrivateLeadershipChannel({...channel(String(voiceOnly)),type:2},[...roles(),readRole],GUILD,BOT),/private text channel/);
  assert.throws(()=>assertPrivateLeadershipChannel(channel(String(voiceOnly+2048)),[...roles(),readRole],GUILD,BOT),/extra: SEND_MESSAGES/);
  assert.throws(()=>assertPrivateLeadershipChannel(channel(String(66560+2048)),[...roles(),readRole],GUILD,BOT),err=>{assert.match(err.message,/extra: SEND_MESSAGES/);assert.doesNotMatch(err.message,/HR Manager|170000000000000020/);return true;});
  assert.throws(()=>assertPrivateLeadershipChannel(channel('66560'),[...roles(),{...readRole,permissions:'2048'}],GUILD,BOT),/inherits channel write or management permissions \(SEND_MESSAGES\)/);
  assert.doesNotThrow(()=>assertPrivateLeadershipChannel(channel('66560','2048'),[...roles(),{...readRole,permissions:'2048'}],GUILD,BOT));
  assert.throws(()=>assertPrivateLeadershipChannel(channel('66560'),[...roles(),{...readRole,permissions:'8'}],GUILD,BOT),/Administrator/);
  assert.throws(()=>assertPrivateLeadershipChannel(channel('66560'),[...roles(),{...readRole,permissions:undefined}],GUILD,BOT),/invalid permission metadata/);
  const duplicate={id:'170000000000000021',name:'HR Manager',permissions:'0'};
  assert.throws(()=>assertPrivateLeadershipChannel(channel('66560'),[...roles(),readRole,duplicate],GUILD,BOT),/ambiguous role/);
});
