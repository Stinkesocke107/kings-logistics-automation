'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildConvoyStatusPayload,matchesConvoyStatus,eventBannerUrl,eventDlcs}=require('../convoy-status-embed');
const banner='https://static.truckersmp.com/images/events/banner.png';
const slot='https://cdn.discordapp.com/attachments/123/456/slot.png?ex=one';
const item=()=>({
 threadId:'123',eventId:'42',name:'Original thread',status:'Scheduled',
 centerSource:{identityStatus:'verified'},
 truckersmpSync:{ok:true,authoritative:true},
 truckersmp:{id:42,name:'Convoy',bannerUrl:banner,dlcs:[]},
 kingsSlotImage:{attachmentId:'456',capturedUrl:slot},
 validation:{parsed:{eventDate:'2027-01-03',kingsSlot:'Confirmed Slot 8'},missing:[]}
});
test('only official website banner sources and explicit DLC values are accepted',()=>{
 assert.equal(eventBannerUrl(banner),banner);
 for(const u of ['http://static.truckersmp.com/a','https://truckersmp.com.evil.example/a','https://user@truckersmp.com/a','https://localhost/a',null])assert.equal(eventBannerUrl(u),null);
 assert.deepEqual(eventDlcs({'12':'Going East!'}),['Going East!']);
 assert.deepEqual(eventDlcs([]),[]);assert.equal(eventDlcs(undefined),null);assert.equal(eventDlcs({x:{name:'unknown'}}),null);
});
test('missing/mismatched event identity and slot attachments do not display unverified images',()=>{
 const x=item();x.truckersmpSync.ok=false;x.slotEvidenceConflict=true;
 const p=buildConvoyStatusPayload(x);
 assert.equal(p.embeds.length,1);assert.match(p.embeds[0].fields[3].value,/unavailable \/ unverified/);
 assert.match(p.embeds[0].fields[2].value,/conflicts/);
 const y=item();y.truckersmp.id=99;y.kingsSlotImage.capturedUrl='https://cdn.discordapp.com/attachments/999/456/slot.png';
 assert.equal(buildConvoyStatusPayload(y).embeds.length,1);
});
test('readback ignores CDN signature rotation and Discord metadata but detects wrong image/order/fields',()=>{
 const p=buildConvoyStatusPayload(item()), actual=structuredClone(p);
 actual.embeds[2].image.url=slot.replace('one','two');actual.embeds[2].image.proxy_url='https://example.test/proxy';
 actual.embeds[0].type='rich';
 assert.equal(matchesConvoyStatus(actual,p),true);
 actual.embeds.reverse();assert.equal(matchesConvoyStatus(actual,p),false);actual.embeds.reverse();
 actual.embeds[2].image.url=slot.replace('/456/','/457/');assert.equal(matchesConvoyStatus(actual,p),false);
 actual.embeds[2].image.url=slot;actual.embeds[1].fields[0].value='changed';assert.equal(matchesConvoyStatus(actual,p),false);
});
test('long text fits Discord limits, status remains present and mention policy is disabled',()=>{
 const x=item(),long='a'.repeat(10000);x.truckersmp.name=long;x.truckersmp.server=long;x.validation.parsed.route=long;x.validation.parsed.responsibleStaff='<@123>';x.validation.parsed.additionalNotes=long;
 const p=buildConvoyStatusPayload(x);
 assert.ok(p.embeds[1].title.length<=256);
 assert.ok(p.embeds[1].fields.every(x=>x.value.length<=1024));
 assert.match(p.embeds[1].fields[3].value,/Status/);
 assert.deepEqual(p.allowed_mentions,{parse:[]});
});
