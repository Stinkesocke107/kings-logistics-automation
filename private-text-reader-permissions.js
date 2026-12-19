'use strict';
const VIEW_CHANNEL=1n<<10n;
// CONNECT applies only to voice/stage channels, never to the validated type-0 text destination.
// https://github.com/discord/discord-api-docs/blob/main/developers/topics/permissions.mdx
const READER_ALLOW=VIEW_CHANNEL|(1n<<16n)|(1n<<20n);
// Channel mutations: channel/role/message/webhook management, reactions,
// messaging/thread creation or posting, application commands, voice/polls/pins.
const READER_WRITE=[4n,6n,11n,12n,13n,28n,29n,31n,34n,35n,36n,38n,46n,49n,50n,51n]
  .reduce((mask,bit)=>mask|(1n<<bit),0n);
const ADMINISTRATOR=1n<<3n;
// Safe diagnostic names are fixed public permission flags, never role/member IDs.
const PERMISSION_LABELS=[
  'CREATE_INSTANT_INVITE','KICK_MEMBERS','BAN_MEMBERS','ADMINISTRATOR','MANAGE_CHANNELS',
  'MANAGE_GUILD','ADD_REACTIONS','VIEW_AUDIT_LOG','PRIORITY_SPEAKER','STREAM','VIEW_CHANNEL',
  'SEND_MESSAGES','SEND_TTS_MESSAGES','MANAGE_MESSAGES','EMBED_LINKS','ATTACH_FILES',
  'READ_MESSAGE_HISTORY','MENTION_EVERYONE','USE_EXTERNAL_EMOJIS','VIEW_GUILD_INSIGHTS',
  'CONNECT','SPEAK','MUTE_MEMBERS','DEAFEN_MEMBERS','MOVE_MEMBERS','USE_VAD','CHANGE_NICKNAME',
  'MANAGE_NICKNAMES','MANAGE_ROLES','MANAGE_WEBHOOKS','MANAGE_GUILD_EXPRESSIONS',
  'USE_APPLICATION_COMMANDS','REQUEST_TO_SPEAK','MANAGE_EVENTS','MANAGE_THREADS',
  'CREATE_PUBLIC_THREADS','CREATE_PRIVATE_THREADS','USE_EXTERNAL_STICKERS',
  'SEND_MESSAGES_IN_THREADS','USE_EMBEDDED_ACTIVITIES','MODERATE_MEMBERS',
  'VIEW_CREATOR_MONETIZATION_ANALYTICS','USE_SOUNDBOARD','CREATE_GUILD_EXPRESSIONS',
  'CREATE_EVENTS','USE_EXTERNAL_SOUNDS','SEND_VOICE_MESSAGES',null,'SET_VOICE_CHANNEL_STATUS',
  'SEND_POLLS','USE_EXTERNAL_APPS','PIN_MESSAGES','BYPASS_SLOWMODE'
];
function permissionLabels(mask) {
  const labels=[];
  let unknown=mask;
  for(const [bit,label] of PERMISSION_LABELS.entries()){
    const flag=1n<<BigInt(bit);
    if(label&&(mask&flag)){labels.push(label);unknown&=~flag;}
  }
  if(unknown)labels.push('OTHER_PERMISSION_BITS');
  return labels.join(', ')||'none';
}

function channelRolePermissions(role,everyoneRole,everyoneOverwrite,roleOverwrite,scope) {
  const base=permissionBits(role.permissions,scope)|permissionBits(everyoneRole.permissions,scope);
  if(base&ADMINISTRATOR)throw Error(''+scope+' blocked: approved reader has Administrator.');
  const afterEveryone=(base&~permissionBits(everyoneOverwrite.deny,scope))|permissionBits(everyoneOverwrite.allow,scope);
  return (afterEveryone&~permissionBits(roleOverwrite.deny,scope))|permissionBits(roleOverwrite.allow,scope);
}
function permissionBits(value,scope='Private text reader check') {
  if(typeof value!=='string'||!/^\d+$/.test(value))
    throw new Error(''+scope+' blocked: invalid permission metadata.');
  return BigInt(value);
}

function assertReadOnlyTextRole({channel,role,everyoneRole,everyoneOverwrite,roleOverwrite,scope='Private text reader check'}) {
  if(Number(channel?.type)!==0||!role||!everyoneRole||!everyoneOverwrite||!roleOverwrite)
    throw Error(scope+' blocked: private text reader metadata unverified.');
  const allow=permissionBits(roleOverwrite.allow,scope),deny=permissionBits(roleOverwrite.deny,scope);
  const extra=allow&~READER_ALLOW,overlap=allow&deny;
  if(extra||overlap)
    throw Error(scope+' blocked: approved reader grants permissions beyond read-only access (extra: '+permissionLabels(extra)+'; conflicting: '+permissionLabels(overlap)+').');
  const inherited=channelRolePermissions(role,everyoneRole,everyoneOverwrite,roleOverwrite,scope)&READER_WRITE;
  if(inherited)
    throw Error(scope+' blocked: approved reader inherits channel write or management permissions ('+permissionLabels(inherited)+').');
}
module.exports={assertReadOnlyTextRole,permissionBits};
