require('./kings-branding').installDiscordBranding();
const { resilientFetchJson } = require('./api-resilience');
const {validateOfficialRoster}=require('./official-driver-roster');
const {writeCoverage}=require('./live-map-coverage');
const { loadTrackerTruckersMpIdentityIndex, markLinkedTruckersMpPlayers } = require('./tracker-driver-identity');
const fs = require("fs");
const path = require("path");

// ======================================================
// KINGS LOGISTICS — LIVE TRACKER
// CENTRAL LIVE DATA SOURCE
// ======================================================

const KINGS_VTC_ID = 64284;

const DISCORD_WEBHOOK_URL =
  process.env.DISCORD_WEBHOOK_URL;

const SERVERS_URL =
  "https://api.truckersmp.com/v2/servers";

const MEMBERS_URL =
  `https://api.truckersmp.com/v2/vtc/${KINGS_VTC_ID}/members`;

const ETS2_LOCATIONS_URL =
  "https://map.truckersmp.com/locations_ets2.min.json";

const ATS_LOCATIONS_URL =
  "https://map.truckersmp.com/locations_ats.min.json";

const SNAPSHOT_FILE =
  path.join(
    __dirname,
    "data",
    "live-tracker-snapshot.json"
  );

const KINGS_COLOR =
  parseInt(
    "182dff",
    16
  );

// ======================================================
// HELPERS
// ======================================================

function nowISO() {
  return new Date().toISOString();
}

function writeJson(
  file,
  data
) {
  fs.mkdirSync(
    path.dirname(file),
    {
      recursive: true
    }
  );

  fs.writeFileSync(
    file,
    JSON.stringify(
      data,
      null,
      2
    ) + "\n",
    "utf8"
  );
}

function readJson(
  file,
  fallback
) {
  if (
    !fs.existsSync(
      file
    )
  ) {
    return fallback;
  }

  try {
    return JSON.parse(
      fs.readFileSync(
        file,
        "utf8"
      )
    );
  } catch (error) {
    console.warn(
      `Could not read ${path.basename(file)}.`
    );
    return fallback;
  }
}

function getStoredDiscordMessageId() {
  const snapshot =
    readJson(
      SNAPSHOT_FILE,
      null
    );

  const messageId =
    snapshot &&
    snapshot.discordMessageId
      ? String(
          snapshot.discordMessageId
        ).trim()
      : "";

  return /^\d+$/.test(
    messageId
  )
    ? messageId
    : null;
}

// ======================================================
// KINGS MEMBER COUNT — ALL OFFICIAL TRUCKERSMP VTC MEMBERS
// This count is independent of Discord, Trial/Driver roles and the private
// identity register. VTC-only members belong to Kings and must be included.
// ======================================================

async function getOfficialMemberIds() {
  const data = await resilientFetchJson(
    MEMBERS_URL,
    {
      label: 'truckersmp-vtc-members-live-tracker',
      retries: 3,
      timeoutMs: 15000,
      validateJson: (payload) =>
        Boolean(
          payload &&
          payload.response &&
          Array.isArray(payload.response.members)
        )
    }
  );

  const ids=validateOfficialRoster(data).map(member=>Number(member.user_id));
  return new Set(ids);
}

async function getMemberCount(){return (await getOfficialMemberIds()).size;}

// ======================================================
// TRUCKERSMP SERVERS
// ======================================================

async function getServers({recheck=false}={}) {
  const data = await resilientFetchJson(
    SERVERS_URL,
    {
      label: 'truckersmp-servers',
      retries: recheck ? 0 : 3,
      timeoutMs: recheck ? 8000 : 15000,
      fetchOptions: {headers:{Accept:'application/json','Cache-Control':'no-cache'}},
      validateJson: (payload) =>
        Boolean(payload && (payload.error===false||payload.error==='false') && Array.isArray(payload.response))
    }
  );

  const seen=new Set();
  for(const server of data.response){
    if(typeof server?.online!=='boolean')throw Error('Official server availability is ambiguous.');
    if(!server.online)continue;
    const id=Number(server.mapid);
    if(!Number.isSafeInteger(id)||id<=0||seen.has(id)||!['ETS2','ATS'].includes(server.game)||
       typeof server.name!=='string'||!server.name.trim())
      throw Error('Official server directory is incomplete or ambiguous.');
    seen.add(id);
  }
  return data.response
    .filter(server => server.online===true)
    .map(server => ({
      name: server.name,
      mapId: Number(server.mapid),
      game: server.game,
      // Only an explicitly verified integer zero can skip a map lookup.
      // Missing/malformed counts are unknown, NEVER assumed offline.
      reportedPlayers: Number.isSafeInteger(server.players) && server.players >= 0
        ? server.players : null,
      isEvent: server.event === true || server.specialEvent === true
    }))
    .sort((a, b) => {
      const gameCompare = String(a.game).localeCompare(String(b.game));
      if (gameCompare !== 0) return gameCompare;
      return a.name.localeCompare(b.name);
    });
}

// ======================================================
// LIVE PLAYER DATA
// ======================================================

async function getPlayers(server, options = {}) {
  const url =
    `https://tracker.ets2map.com/v3/area` +
    `?x1=-1000000` +
    `&y1=1000000` +
    `&x2=1000000` +
    `&y2=-1000000` +
    `&server=${server.mapId}`;

  const data = await resilientFetchJson(
    url,
    {
      label: 'truckersmp-map-live',
      // Every complete scan must include the first server. A failed first
      // probe proves the current global snapshot cannot be complete, so avoid
      // retrying eight servers during known provider outages.
      retries: options.probe ? 0 : 1,
      // The full-area map query may exceed the former 7s first-server
      // timeout. Keep bounded limits and fail closed if coverage is incomplete.
      timeoutMs: options.probe ? 16000 : 15000,
      fetchOptions: {headers:{Accept:'application/json','Cache-Control':'no-cache'}},
      validateJson: (payload) =>
        Boolean(payload && payload.Success===true && Array.isArray(payload.Data))
    }
  );

  return data.Data;
}

// ======================================================
// CITY / LOCATION DATA
// ======================================================

function collectCities(
  items,
  cities = []
) {
  if (!Array.isArray(items)) {
    return cities;
  }

  for (const item of items) {
    if (
      item.type === "city" &&
      typeof item.x ===
        "number" &&
      typeof item.y ===
        "number"
    ) {
      cities.push({
        name:
          item.name,

        x:
          item.x,

        y:
          item.y
      });
    }

    if (
      Array.isArray(
        item.pois
      )
    ) {
      collectCities(
        item.pois,
        cities
      );
    }
  }

  return cities;
}

async function getCities(
  url,
  game
) {
  const data = await resilientFetchJson(
    url,
    {
      label: `truckersmp-map-locations-${String(game).toLowerCase()}`,
      retries: 3,
      timeoutMs: 15000,
      validateJson: (payload) => Array.isArray(payload)
    }
  );

  return collectCities(data);
}

// City labels are optional: a map metadata outage must not prevent verified
// Kings VTC players from being counted when the player map itself is healthy.
async function getOptionalCities(url, game) {
  try { return await getCities(url, game); }
  catch {
    console.warn('Kings '+game+' city labels unavailable; using Location unavailable.');
    return [];
  }
}

function getNearestCity(
  x,
  y,
  cities
) {
  if (!cities.length) {
    return "Location unavailable";
  }

  let nearestCity =
    null;

  let nearestDistance =
    Infinity;

  for (
    const city
    of cities
  ) {
    const dx =
      x - city.x;

    const dy =
      y - city.y;

    const distance =
      dx * dx +
      dy * dy;

    if (
      distance <
      nearestDistance
    ) {
      nearestDistance =
        distance;

      nearestCity =
        city;
    }
  }

  return nearestCity
    ? nearestCity.name
    : "Location unavailable";
}

// ======================================================
// FIND ONLINE KINGS MEMBERS
// ======================================================

// The public server directory and map are separate moving observations.
const MAX_DIRECTORY_AGE_MS=30000;
const MAX_SCAN_AGE_MS=180000;
const MAX_DIRECTORY_REFRESHES=20;
// Only the already bounded second complete scan may resample an individual
// population mismatch. The same 3-minute and directory budgets still apply.
const MAX_RECOVERY_SERVER_RECHECKS=2;
function sameServerDirectory(left,right){
  if(!Array.isArray(left)||!Array.isArray(right)||left.length!==right.length)return false;
  const signature=servers=>servers.map(s=>JSON.stringify([s.mapId,s.game,s.name,s.isEvent===true])).sort();
  return JSON.stringify(signature(left))===JSON.stringify(signature(right));
}
function knownPopulation(value){
  return Number.isSafeInteger(value)&&value>=0?value:null;
}
function coverageError(reason,population=null){
  return Object.assign(Error('Live map coverage cannot be verified.'),{coverageReason:reason,population});
}

async function scanKingsOnline(memberIds = null, {includeCities=true, reportCoverage=writeCoverage, observedOnly=false, recoveryRecheck=false, onVerifiedObservation=()=>{}}={}) {
  // The explicitly separate observation mode may SHOW positive source rows,
  // never infer offline users or generate full snapshots from mismatched counts.
  if(observedOnly&&(!memberIds||memberIds.size===0))throw Error('Verified roster required for observed map rows.');
  // The player map is the critical dependency. Do NOT spend API calls and
  // time on optional city labels until every official server was verified.
  // This prevents the city API's own outages from delaying recovery checks.

  const scanStartedAt=Date.now();
  let servers;
  try{servers=await getServers();}
  catch(error){reportCoverage('directory-unverified');throw error;}

  console.log("");

  console.log(
    `Loaded ${servers.length} online TruckersMP servers.`
  );

  if (!servers.length) {
    reportCoverage('directory-unverified');
    throw new Error("No usable online TruckersMP servers; keeping the last known good tracker state.");
  }

  const kingsOnline = [];
  let directory={servers,observedAt:Date.now()};
  let refreshes=0;
  let recoveryRechecks=0;
  const skippedEmpty=new Set();
  async function refreshDirectory(){
    if(++refreshes>MAX_DIRECTORY_REFRESHES||Date.now()-scanStartedAt>MAX_SCAN_AGE_MS)
      throw coverageError('directory-unverified');
    let fresh;
    try{fresh=await getServers({recheck:true});}
    catch{throw coverageError('directory-unverified');}
    if(!sameServerDirectory(servers,fresh))throw coverageError('directory-changed');
    if(Date.now()-scanStartedAt>MAX_SCAN_AGE_MS)throw coverageError('directory-unverified');
    directory={servers:fresh,observedAt:Date.now()};
    return directory;
  }
  function observation(server){
    return directory.servers.find(item=>item.mapId===server.mapId);
  }
  let successfulServerChecks =
    0;
  const allPlayerIds=new Set();

  for (
    const [serverIndex, server]
    of servers.entries()
  ) {
    console.log(
      `Checking ${server.game} - ${server.name}...`
    );

    try {
      // Refresh an aging directory instead of comparing against old counts.
      if(Date.now()-directory.observedAt>MAX_DIRECTORY_AGE_MS)await refreshDirectory();
      const before=knownPopulation(observation(server)?.reportedPlayers);
      if(before===0){
        skippedEmpty.add(server.mapId);
        successfulServerChecks++;
        console.log('Skipped confirmed empty TruckersMP server.');
        continue;
      }

      let players=await getPlayers(server,{probe:observedOnly||serverIndex===0});
      let mapCount=Array.isArray(players)?players.length:null;
      // Preserve exact equality. If the observations differ (or the
      // directory has aged), obtain ONE fresh directory observation right
      // after the map reply. It must describe the same server set and match
      // the ENTIRE received map population exactly. No tolerance, no mixing.
      if(mapCount===null)throw coverageError('provider-response-unverified');
      if(before===null||mapCount!==before||Date.now()-directory.observedAt>MAX_DIRECTORY_AGE_MS){
        await refreshDirectory();
        const after=knownPopulation(observation(server)?.reportedPlayers);
        if(after===null||mapCount!==after){
          if(observedOnly&&before!==null&&after!==null){
            console.log('Map population differs; only positive map observations are eligible for separate Discord display.');
          }else if(!observedOnly&&recoveryRecheck&&before!==null&&after!==null&&
                   recoveryRechecks<MAX_RECOVERY_SERVER_RECHECKS&&
                   refreshes<MAX_DIRECTORY_REFRESHES&&Date.now()-scanStartedAt<MAX_SCAN_AGE_MS){
            // The first complete scan was discarded. During its one full retry,
            // a single transient server mismatch need not discard that retry.
            // Replace the entire server frame (never union old/new identities);
            // require exact population against a fresh directory AFTER it.
            recoveryRechecks++;
            console.log('Waiting for independently refreshed counts before the bounded server recheck.');
            // The public server directory frequently holds the same population
            // while successive map frames change. Space the existing retry
            // across a provider refresh instead of issuing an immediate duplicate.
            // No extra map requests, tolerance, or merged player frames.
            await waitForMapRefresh();
            if(Date.now()-scanStartedAt>MAX_SCAN_AGE_MS)throw coverageError('directory-unverified');
            players=await getPlayers(server,{probe:true});
            mapCount=Array.isArray(players)?players.length:null;
            if(mapCount===null)throw coverageError('provider-response-unverified');
            await refreshDirectory();
            const latest=knownPopulation(observation(server)?.reportedPlayers);
            if(latest===null||mapCount!==latest)
              throw coverageError('population-mismatch',{officialBefore:after,mapCount,officialAfter:latest});
            console.log('MAP_RECOVERY_SERVER_RECHECK_MATCHED');
          }else{
            throw coverageError('population-mismatch',{officialBefore:before,mapCount,officialAfter:after});
          }
        }else console.log('Player-map population matched an immediate fresh official observation.');
      }
      for(const player of players){
        const id=Number(player?.MpId),vtc=Number(player?.VtcId);
        const identityIssue=!Number.isSafeInteger(id)||id<=0 ? 'invalid-player-id' :
          allPlayerIds.has(id) ? 'duplicate-player-id' :
          (!memberIds && (player.VtcId===null||player.VtcId===undefined||!Number.isSafeInteger(vtc)||vtc<0)) ? 'invalid-vtc-id' :
          memberIds && player.VtcId!==null && player.VtcId!==undefined && Number.isSafeInteger(vtc) && vtc>=0 && ((vtc===KINGS_VTC_ID)!==memberIds.has(id)) ? 'membership-conflict' :
          typeof player.Name!=='string'||!player.Name.trim() ? 'invalid-player-name' : null;
        if(identityIssue){
          // Fixed diagnostic labels only; never log a player or raw payload.
          console.error('Map identity validation failed: '+identityIssue);
          throw Object.assign(Error('Player map contains ambiguous or duplicated identities.'),{coverageReason:'identity-unverified'});
        }
        allPlayerIds.add(id);
      }
      successfulServerChecks++;

      const kingsPlayers =
        players
          .filter(
            player => memberIds ? memberIds.has(Number(player.MpId)) :
              Number(player.VtcId) === KINGS_VTC_ID
          )
          .map(player => ({
            name: player.Name,
            tmpId: Number(player.MpId),
            game: server.game,
            server: server.name,
            // Temporary in-memory coordinates for the optional city labels.
            // They are removed before the public tracker or state sees them.
            X: player.X,
            Y: player.Y,
            isEvent: server.isEvent
          }));

      kingsOnline.push(
        ...kingsPlayers
      );

      console.log(
        `Found ${kingsPlayers.length} Kings member(s).`
      );
    } catch (error) {
      // A single failed server makes the global online measurement
      // incomplete. Stop immediately rather than probing the others and
      // repeatedly hammering an unavailable map provider.
      const reason = ['population-mismatch','identity-unverified','directory-unverified','directory-changed','provider-response-unverified'].includes(error?.coverageReason)
        ? error.coverageReason
        : error?.name === 'AbortError' || error?.name === 'TimeoutError'
          ? 'provider-timeout'
          : error?.code === 'CIRCUIT_OPEN' ? 'provider-circuit-open'
          : error?.code === 'API_INVALID_RESPONSE' ? 'provider-response-unverified'
          : Number.isInteger(error?.status) ? 'provider-http' : 'provider-request-failed';
      if(reason==='directory-unverified'||reason==='directory-changed')reportCoverage(reason);
      else reportCoverage(reason,successfulServerChecks,servers.length,error?.population);
      if(reason==='population-mismatch'&&error?.population){
        const p=error.population;
        const count=value=>knownPopulation(value)===null?'unknown':String(value);
        console.log('Map population evidence (aggregate): official before='+count(p.officialBefore)+
          ', map='+count(p.mapCount)+', official after='+count(p.officialAfter)+'.');
      }
      // Fixed reason codes distinguish data validation from transport errors.
      // No player identity, payload, location or raw exception is logged.
      console.error('Kings map coverage incomplete ('+server.game+
        ' server '+server.mapId+'): '+reason);
      throw Object.assign(new Error(
        'Only ' + successfulServerChecks + '/' + servers.length +
        ' live TruckersMP server checks succeeded. Keeping the last known good tracker state instead of publishing incomplete online statistics.'
      ),{coverageReason:reason});
    }
  }

  // Never publish a partial online count as if it were complete.
  // In particular, 0 Kings Drivers on one responding server does not mean
  // 0 Kings Drivers across the servers that failed to respond.
  if (successfulServerChecks !== servers.length) {
    throw new Error(
      'Only ' + successfulServerChecks + '/' + servers.length +
      ' live TruckersMP server checks succeeded. Keeping the last known good tracker state instead of publishing incomplete online statistics.'
    );
  }

  // A new/removed server or a formerly empty server becoming occupied
  // would invalidate full coverage. Recheck the topology before publication.
  try{
    await refreshDirectory();
    if([...skippedEmpty].some(id=>knownPopulation(directory.servers.find(s=>s.mapId===id)?.reportedPlayers)!==0))
      throw coverageError('directory-changed');
  }catch(error){
    const reason=error?.coverageReason==='directory-changed'?'directory-changed':'directory-unverified';
    reportCoverage(reason);
    throw coverageError(reason);
  }

  /*
    Prevent duplicate Drivers.
  */

  if(!observedOnly){
    reportCoverage('all-servers-verified',successfulServerChecks,servers.length);
    // The first observation in this successful scan is the conservative
    // source generation. City labels, roster confirmation and Discord edits
    // must not make it appear fresher. A discarded scan never emits a time.
    onVerifiedObservation(new Date(scanStartedAt).toISOString());
  }

  const uniquePlayers =
    new Map();

  for (
    const player
    of kingsOnline
  ) {
    uniquePlayers.set(
      player.tmpId,
      player
    );
  }

  if(!includeCities)return Array.from(uniquePlayers.values()).map(({X,Y,...safe})=>safe);

  // City metadata is cosmetic; download only once a *complete* player
  // scan has succeeded. Failed city APIs must not invalidate verified players.
  const [ets2Cities, atsCities] = await Promise.all([
    getOptionalCities(ETS2_LOCATIONS_URL, "ETS2"),
    getOptionalCities(ATS_LOCATIONS_URL, "ATS")
  ]);
  const safePlayers = Array.from(uniquePlayers.values()).map(player => {
    const cities = player.game === "ATS" ? atsCities : ets2Cities;
    const { X, Y, ...safe } = player;
    return {
      ...safe,
      city: cities.length && Number.isFinite(X) && Number.isFinite(Y)
        ? getNearestCity(X, Y, cities)
        : "Location unavailable"
    };
  });
  // No coordinates leave this function or enter persisted snapshots.
  return safePlayers;
}

// Fresh observation-only path: no persisted tracker snapshot, coverage success,
// statistics, or historical data changes. Only invoke after a count mismatch.
async function getObservedKingsOnline(){
  const began=Date.now();
  const ids=await getOfficialMemberIds();
  const players=await scanKingsOnline(ids,{observedOnly:true,reportCoverage:()=>{}});
  const confirmed=await getOfficialMemberIds();
  if(ids.size!==confirmed.size||[...ids].some(id=>!confirmed.has(id))||
     Date.now()-began>MAX_SCAN_AGE_MS||players.length>ids.size)
    throw Error('Observed map rows or roster no longer fresh and consistent.');
  return {players,memberCount:ids.size,observedAt:new Date(began).toISOString()};
}

// A count or active-server set can change during independent observations.
// Refresh the entire scan ONCE on those specific mismatches. Both attempts
// independently require exact counts and globally unique identities. Never
// merge two partial scans or retry a transport/identity failure.
async function waitForMapRefresh(){await new Promise(resolve=>setTimeout(resolve,10000));}

async function getKingsOnline(memberIds = null, options={}){
  const reportCoverage=options.reportCoverage||writeCoverage;
  reportCoverage('scan-started');
  try{return await scanKingsOnline(memberIds, {...options,observedOnly:false,recoveryRecheck:false});}
  catch(error){
    if(!['population-mismatch','directory-changed'].includes(error?.coverageReason))throw error;
    console.log('Rechecking complete map with a fresh official server directory (one bounded retry).');
    // Give independently refreshed providers time to converge; never merge partial scans.
    if(error.coverageReason==='population-mismatch') await waitForMapRefresh();
    reportCoverage('scan-started');
    return await scanKingsOnline(memberIds, {...options,observedOnly:false,recoveryRecheck:true});
  }
}

// ======================================================
// BUILD PUBLIC-SAFE CENTRAL LIVE SNAPSHOT
// ======================================================

function assertFreshMapObservation(observedAt,now=Date.now()){
  const source=Date.parse(observedAt||'');
  if(!Number.isFinite(source)||source<=0||source>now||now-source>MAX_SCAN_AGE_MS)
    throw Error('Verified player map observation expired before publication.');
}

function buildLiveSnapshot(
  players,
  members,
  discordMessageId,
  observedAt=nowISO()
) {
  const ets2Online =
    players.filter(
      player =>
        player.game ===
        "ETS2"
    ).length;

  const atsOnline =
    players.filter(
      player =>
        player.game ===
        "ATS"
    ).length;

  const activeServerMap =
    new Map();

  for (
    const player
    of players
  ) {
    const key =
      `${player.game}|||${player.server}`;

    if (
      !activeServerMap.has(
        key
      )
    ) {
      activeServerMap.set(
        key,
        {
          game:
            player.game,

          name:
            player.server,

          online:
            0,

          isEvent:
            player.isEvent
        }
      );
    }

    activeServerMap.get(
      key
    ).online++;
  }

  const activeServers =
    Array.from(
      activeServerMap.values()
    ).sort(
      (a, b) =>
        b.online -
          a.online ||
        `${a.game} ${a.name}`.localeCompare(
          `${b.game} ${b.name}`
        )
    );

  /*
    IMPORTANT:
    The repository snapshot contains only aggregated
    information.

    Individual driver names, TruckersMP IDs and live
    locations are intentionally NOT stored here.

    Individual player information exists only during
    the current tracker run and is used for the Discord
    Live Tracker message.
  */

  return {
    version:
      2,

    updatedAt:
      observedAt,

    members,

    discordMessageId:
      discordMessageId ||
      null,

    online:
      players.length,

    ets2Online,

    atsOnline,

    activeServers
  };
}

function saveLiveSnapshot(
  players,
  members,
  discordMessageId,
  observedAt
) {
  assertFreshMapObservation(observedAt);
  const snapshot =
    buildLiveSnapshot(
      players,
      members,
      discordMessageId,
      observedAt
    );

  writeJson(
    SNAPSHOT_FILE,
    snapshot
  );

  console.log("");

  console.log(
    "Public-safe Central Live Snapshot saved."
  );

  console.log(
    `Snapshot Members: ${snapshot.members}`
  );

  console.log(
    `Snapshot Online: ${snapshot.online}`
  );

  console.log(
    `Snapshot ETS2: ${snapshot.ets2Online}`
  );

  console.log(
    `Snapshot ATS: ${snapshot.atsOnline}`
  );

  console.log(
    `Snapshot Active Servers: ${snapshot.activeServers.length}`
  );
}

// ======================================================
// DISCORD EMBEDS
// ======================================================

function buildDiscordEmbeds(
  players, {includeContent=false,observedAt=nowISO()}={}
) {
  const ets2Count =
    players.filter(
      player =>
        player.game ===
        "ETS2"
    ).length;

  const atsCount =
    players.filter(
      player =>
        player.game ===
        "ATS"
    ).length;

  const timestamp =
    Math.floor(
      Date.parse(observedAt) /
      1000
    );

  const embeds = [];

  // ====================================================
  // EMBED 1 — OVERVIEW
  // ====================================================

  let overviewDescription =
    "See which **Kings Logistics Family** members " +
    "are currently online on TruckersMP.\n\n";

  if (
    players.length === 0
  ) {
    overviewDescription +=
      "**No Kings Logistics members are currently online on TruckersMP.**";
  } else {
    overviewDescription +=
      `**${players.length} Kings member${
        players.length === 1
          ? ""
          : "s"
      } currently online**`;
  }

  overviewDescription +=
    `\n\nETS2: **${ets2Count}**` +
    ` • ATS: **${atsCount}**` +
    `\nLast updated <t:${timestamp}:R>`;

  embeds.push({
    title:
      "Live TruckersMP VTC Members Online",

    description:
      overviewDescription,

    color:
      KINGS_COLOR
  });

  if (
    players.length === 0
  ) {
    return includeContent?{embeds,content:'',displayed:0}:embeds;
  }

  const layout=appendDriverMapEmbeds(embeds,players,{observed:false});
  return includeContent?layout:layout.embeds;
}

// Discord's per-description, total embed-text and embed-count limits are
// independent. Pack whole rows, using compact links if needed; never slice a
// link or silently call omitted players offline. Keep the existing message.
function safeMapLabel(value,max=80){
  return String(value??'Unknown').replace(/[\r\n\t\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max)
    .replace(/[\\`*_~|\[\]<>]/g,'\\$&').replace(/💙/g,'');
}
function embedTextSize(embed){
  return (embed.title||'').length+(embed.description||'').length+
    (embed.footer?.text||'').length+(embed.author?.name||'').length+
    (embed.fields||[]).reduce((n,f)=>n+f.name.length+f.value.length,0);
}
function appendDriverMapEmbeds(base,players,{observed=false}={}){
  const groups=new Map();
  for(const player of players){
    if(!Number.isSafeInteger(player.tmpId)||player.tmpId<=0)throw Error('Invalid map link identity.');
    const key=JSON.stringify([player.game,player.server]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(player);
  }
  const sorted=[...groups].sort(([a],[b])=>a.localeCompare(b));
  function pack(style){
    const embeds=base.map(e=>({...e}));
    let total=embeds.reduce((sum,e)=>sum+embedTextSize(e),0),displayed=0;
    const layoutGroups=style==='full'?sorted:[[JSON.stringify(['TruckersMP','All servers']),players]];
    const remaining=[];
    let capacityReached=false;
    for(const [key,rows] of layoutGroups){
      const [game,server]=JSON.parse(key);
      const title=safeMapLabel(game+' — '+server,150)+' — '+rows.length+(observed?' observed':' online');
      let current=null;
      for(const player of [...rows].sort((a,b)=>a.name.localeCompare(b.name))){
        const url='https://map.truckersmp.com/?follow='+player.tmpId;
        const name=safeMapLabel(player.name,64)||String(player.tmpId);
        const row=style==='full'?
          '**'+name+'**\n'+safeMapLabel(player.city||'Location unavailable',100)+'\nTruckersMP ID: '+player.tmpId+
          (player.identityLinked?' • Kings Identity Linked':'')+'\n[Profile](https://truckersmp.com/user/'+player.tmpId+') • [Live Map]('+url+')':
          style==='compact'?'['+name+']('+url+') · '+safeMapLabel(player.server,35):'['+player.tmpId+']('+url+')';
        const separator=style==='full'?'\n\n':'\n';
        const newEmbed=!current||current.description.length+separator.length+row.length>3900;
        const cost=row.length+(newEmbed?title.length:separator.length);
        // Keep a small reserve for status text and brand normalization.
        if(capacityReached||total+cost>5700||(newEmbed&&embeds.length>=10)){
          capacityReached=true;remaining.push(player);continue;
        }
        if(newEmbed){
          current={title,description:row,color:KINGS_COLOR};
          embeds.push(current);
        }else current.description+=separator+row;
        displayed++;
        total+=cost;
      }
    }
    return {embeds,displayed,remaining,content:''};
  }
  let result;
  for(const style of ['full','compact','id-only']){
    result=pack(style);
    if(result.displayed===players.length){
      if(style!=='full')result.embeds[0].description+='\n\nCompact view: click a driver '+(style==='id-only'?'ID':'name')+' to open their live map.';
      return result;
    }
  }
  // Use the existing message's independent content budget for remaining
  // complete ID-follow links instead of creating or deleting more messages.
  let content='Additional '+(observed?'observed':'online')+' driver map links (TruckersMP IDs):';
  for(const player of result.remaining){
    const row='\n['+player.tmpId+'](https://map.truckersmp.com/?follow='+player.tmpId+')';
    if(content.length+row.length>1900)break;
    content+=row;result.displayed++;
  }
  if(result.displayed>players.length-result.remaining.length)result.content=content;
  const missing=players.length-result.displayed;
  result.embeds[0].description+='\n\nCompact view: click a driver ID to open their live map.'+
    (result.content?' Additional links are above the embeds.':'')+
    (missing?' Discord message capacity reached: '+missing+' additional '+(observed?'observed':'online')+' driver(s) not listed. [Open TruckersMP Map](https://map.truckersmp.com/).':'');
  return result;
}

// ======================================================
// CREATE / UPDATE DISCORD MESSAGE
// ======================================================

async function updateDiscordMessage(
  players,
  observedAt
) {
  assertFreshMapObservation(observedAt);
  if (
    !DISCORD_WEBHOOK_URL
  ) {
    throw new Error(
      "DISCORD_WEBHOOK_URL is missing."
    );
  }

  const {embeds,content} =
    buildDiscordEmbeds(
      players,{includeContent:true,observedAt}
    );

  const messageId =
    getStoredDiscordMessageId();

  if (!messageId) {
    throw new Error('Live Tracker stored Discord message ID missing or invalid; refusing to create another message.');
  }

  const editUrl =
    `${DISCORD_WEBHOOK_URL}/messages/` +
    `${messageId}`;

  const response =
    await fetch(
      editUrl,
      {
        method:
          "PATCH",

        headers: {
          "Content-Type":
            "application/json"
        },

        body:
          JSON.stringify({
            content,
            embeds,
            allowed_mentions: { parse: [] }
          }),
        signal: AbortSignal.timeout(15000)
      }
    );

  if (response.ok) {
    console.log("");
    console.log(
      "Discord Live Tracker message updated successfully."
    );

    return messageId;
  }

  if (response.status === 404) {
    throw new Error('Live Tracker stored Discord message is missing or webhook ownership changed; refusing duplicate publication.');
  }

  throw new Error(`Live Tracker Discord update failed: HTTP ${response.status}.`);
}

// ======================================================
// SAFE PUBLIC LIVE TRACKER DIAGNOSTICS
// ======================================================

// Never print arbitrary thrown Error objects, provider payloads, player IDs,
// coordinates, Discord webhook URLs, headers or stack traces to public CI.
// Preserve the verified *coverage numbers* needed to diagnose map outages.
function publicTrackerFailureReason(error) {
  const raw=typeof error?.message==='string'?error.message:'';
  const coverage=/^Only (\d{1,3})\/(\d{1,3}) live TruckersMP server checks succeeded\./.exec(raw);
  if(coverage){
    const checked=Number(coverage[1]),total=Number(coverage[2]);
    if(total>0&&checked<=total)
      return 'Incomplete live map coverage ('+checked+'/'+total+
        ' servers); last known-good snapshot preserved.';
  }
  if(raw==='Verified player map observation expired before publication.')
    return 'Verified map observation expired before publication; last known-good snapshot preserved.';
  if(raw==='No usable online TruckersMP servers; keeping the last known good tracker state.')
    return 'No usable online TruckersMP servers; last known-good snapshot preserved.';
  if(raw==='Live Tracker stored Discord message is missing or webhook ownership changed; refusing duplicate publication.')
    return 'Stored Discord Live Tracker message missing or changed ownership; refusing duplicate post.';
  const discord=/^Live Tracker Discord update failed: HTTP ([4-5]\d\d)\.$/.exec(raw);
  if(discord)return 'Discord Live Tracker message update failed (HTTP '+discord[1]+').';
  if(error?.name==='AbortError'||error?.name==='TimeoutError')
    return 'Live Tracker provider timeout (details withheld).';
  if(error?.code==='CIRCUIT_OPEN')
    return 'Live Tracker provider circuit open (details withheld).';
  if(Number.isSafeInteger(error?.status)&&error.status>=400&&error.status<=599)
    return 'Live Tracker provider HTTP '+error.status+' (details withheld).';
  return 'Live Tracker execution or provider failure (details withheld).';
}

// ======================================================
// START TRACKER
// ======================================================

async function start() {
  // Reuse the read-only scanner without activating Tracker publication.
  if(typeof module!=='undefined' && require.main!==module)return;
  const memberIds = await getOfficialMemberIds();
  let observedAt=null;
  const kingsOnline = await getKingsOnline(memberIds,{onVerifiedObservation:at=>{observedAt=at;}});
  const confirmedIds = await getOfficialMemberIds();
  if(memberIds.size!==confirmedIds.size || [...memberIds].some(id=>!confirmedIds.has(id)))
    throw Error('Official Kings membership changed during live scan.');
  const memberCount = memberIds.size;

  if(kingsOnline.length>memberCount)throw Error('Live Kings population exceeds verified VTC membership.');

  // The private register adds an optional identityLinked display marker only.
  // It must NEVER filter Kings VTC players or change VTC membership/online totals.
  // Match only explicitly registered TruckersMP IDs via the private
  // Management-authored Kings Driver identity register. Never persist,
  // display or log the underlying Discord IDs or Kings joining dates.
  let trackedPlayers = markLinkedTruckersMpPlayers(kingsOnline, null);
  if (process.env.TRACKER_IDENTITY_SYNC_ENABLED === 'true') {
    try {
      const identity = await loadTrackerTruckersMpIdentityIndex();
      if (identity.enabled) {
        trackedPlayers = markLinkedTruckersMpPlayers(kingsOnline, identity.index);
        console.log('Live Tracker private ID matches: ' +
          trackedPlayers.filter(p => p.identityLinked).length + '/' + trackedPlayers.length);
      } else {
        console.log('Live Tracker private identity register not configured; standard display retained.');
      }
    } catch {
      // An unavailable or unsafe private register must NEVER invent matches
      // or take down the existing live player feed.
      console.warn('Private Kings identity lookup unavailable; publishing without identity markers.');
    }
  }

  console.log("");

  console.log(
    "=============================="
  );

  console.log(
    "Kings Logistics Live Tracker"
  );

  console.log(
    "=============================="
  );

  console.log(
    `Members: ${memberCount}`
  );

  console.log(
    `Online: ${kingsOnline.length}`
  );

  // Never log per-player names, locations or server presence in public CI.
  // Aggregate game totals and snapshot safety checks are logged above.

  /*
    First update the public Discord Live Tracker.

    Only after the Discord update succeeds do we save
    the shared, public-safe aggregated snapshot used
    by other Kings systems.
  */

  assertFreshMapObservation(observedAt);
  const discordMessageId =
    await updateDiscordMessage(
      trackedPlayers,
      observedAt
    );

  saveLiveSnapshot(
    trackedPlayers,
    memberCount,
    discordMessageId,
    observedAt
  );

  console.log("");

  console.log(
    "Kings Live Tracker completed successfully."
  );
}

if(typeof module!=='undefined')module.exports={getKingsOnline,getOfficialMemberIds,getObservedKingsOnline,appendDriverMapEmbeds};

start().catch(error => {
  console.error('Kings Live Tracker failed: '+publicTrackerFailureReason(error));
  // Public logs contain only fixed categories/coverage. Keep CI failing
  // until a genuinely complete, independently verified live scan succeeds.
  process.exit(1);
});
