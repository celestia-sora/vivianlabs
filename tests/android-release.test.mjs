import assert from "node:assert/strict";
import { test } from "node:test";
import { makeVivianAndroidReleaseRoute, parseVivianRelease, validVivianReleaseRedirect } from "../lib/android-release.ts";
const origin="https://vivianlabs.vercel.app", prefix="/api/android/releases/";
const token="github_pat_fakeOnly_123456789012345678901234567890";
const env={NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_ANDROID_RELEASE_OWNER_ID:"sora-immutable",
  VIVIAN_GOOGLE_CALENDAR_OWNER_EMAIL:"owner@example.invalid",VIVIAN_ANDROID_RELEASE_GITHUB_TOKEN:token};
const owner={id:"sora-immutable",email:"owner@example.invalid",email_confirmed_at:"2026-12-01T08:00:00Z",is_anonymous:false};
const asset={id:4587,state:"uploaded",name:"vivian-v1.1.0.apk",size:4,digest:"sha256:"+"a".repeat(64),browser_download_url:"https://github.com/private-url"};
const release={tag_name:"v1.1.0",name:"hidden",body:"secret metadata body",published_at:"2026-12-20T00:00:00Z",
  draft:false,prerelease:false,assets:[asset]};
const cdn="https://release-assets.githubusercontent.com/example?private=signed-upstream";
function req(path="latest", headers={}) {
  return new Request(origin+prefix+path,{headers:{host:new URL(origin).host,Authorization:"Bearer fake-session-token",...headers}});
}
const make=(fetcher,auth=owner,config=env)=>makeVivianAndroidReleaseRoute(async()=>({user:auth,denied:null}),config,fetcher);

test("disabled, unverified, unmatched, anonymous and cross-site access never reach GitHub",async()=>{
  let calls=0;
  const upstream=async()=>{calls++;throw Error("unexpected");};
  for(const u of [{...owner,id:"other-id"},{...owner,email:"other@example.invalid"},{...owner,is_anonymous:true},{...owner,email_confirmed_at:null}]) {
    assert.equal((await make(upstream,u)(req(),{kind:"latest"})).status,404);
  }
  for(const c of [{...env,VERCEL_ENV:"preview"},{...env,VIVIAN_ANDROID_RELEASE_GITHUB_TOKEN:"bad"},{...env,VIVIAN_ANDROID_RELEASE_OWNER_ID:""}])
    assert.equal((await make(upstream,owner,c)(req(),{kind:"latest"})).status,404);
  const route=make(upstream);
  assert.equal((await route(req("latest",{authorization:"other"}),{kind:"latest"})).status,401);
  assert.equal((await route(req("latest",{origin:"https://evil.invalid","sec-fetch-site":"cross-site"}),{kind:"latest"})).status,404);
  assert.equal((await route(req("latest?repo=elsewhere"),{kind:"latest"})).status,404);
  assert.equal((await route(req("download/123"),{kind:"download",tag:"123"})).status,404);
  assert.equal(calls,0);
});

test("metadata is private, GitHub-compatible and strips upstream data and URLs",async()=>{
  const hit=[];
  const route=make(async(url,init)=>{hit.push({url,init});return Response.json(release);});
  const response=await route(req(),{kind:"latest"});
  assert.equal(response.status,200);
  assert.match(response.headers.get("cache-control"),/no-store/);
  const meta=await response.json();
  assert.deepEqual(meta.assets,[{name:asset.name,size:asset.size,digest:asset.digest,browser_download_url:origin+prefix+"download/v1.1.0"}]);
  assert.equal(meta.tag_name,"v1.1.0");
  for(const forbidden of [token,"github.com","secret metadata body","4587"])assert.ok(!JSON.stringify(meta).includes(forbidden));
  assert.equal(hit.length,1);
  assert.equal(hit[0].url,"https://api.github.com/repos/celestia-sora/vivianapp/releases/latest");
  assert.equal(new Headers(hit[0].init.headers).get("authorization"),"Bearer "+token);
});

test("private APK stream passes auth only to GitHub API; client never sees provider redirect",async()=>{
  const hit=[];
  const route=make(async(url,init)=>{
    hit.push({url:String(url),authorization:new Headers(init.headers).get("authorization"),redirect:init.redirect});
    if(hit.length===1) return Response.json(release);
    if(hit.length===2) return new Response(null,{status:302,headers:{location:cdn}});
    return new Response(Uint8Array.of(80,75,3,4),{headers:{"Content-Type":"application/octet-stream","Content-Length":"4"}});
  });
  const response=await route(req("download/v1.1.0"),{kind:"download",tag:"v1.1.0"});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("location"),null);
  assert.equal(response.headers.get("content-type"),"application/vnd.android.package-archive");
  assert.equal(response.headers.get("content-length"),"4");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],[80,75,3,4]);
  assert.deepEqual(hit,[
    {url:"https://api.github.com/repos/celestia-sora/vivianapp/releases/latest",authorization:"Bearer "+token,redirect:"error"},
    {url:"https://api.github.com/repos/celestia-sora/vivianapp/releases/assets/4587",authorization:"Bearer "+token,redirect:"manual"},
    {url:cdn,authorization:null,redirect:"manual"},
  ]);
});

test("strict release/redirect allowlists and transfer length fail closed",async()=>{
  for(const value of [{...release,prerelease:true},{...release,draft:true},{...release,tag_name:"v1.1.0-rc"},
    {...release,assets:[asset,asset]},{...release,assets:[{...asset,name:"app-release.apk"}]},
    {...release,assets:[{...asset,size:101*1024*1024}]},{...release,assets:[{...asset,digest:null}]}])
    assert.equal(parseVivianRelease(value),null);
  for(const location of ["http://release-assets.githubusercontent.com/path","https://release-assets.githubusercontent.com.evil.invalid/path",
    "https://api.github.com/path","https://x@release-assets.githubusercontent.com/path","https://release-assets.githubusercontent.com:8080/path"])
    assert.equal(validVivianReleaseRedirect(location),null);
  for(const location of ["https://evil.invalid/secret", cdn]){
    let calls=0;
    const route=make(async()=>{if(++calls===1)return Response.json(release);
      if(calls===2)return new Response(null,{status:302,headers:{Location:location}});
      return new Response(null,{status:302,headers:{Location:"https://evil.invalid/second"}});
    });
    assert.equal((await route(req("download/v1.1.0"),{kind:"download",tag:"v1.1.0"})).status,503);
    assert.equal(calls,location===cdn?3:2);
  }
  for(const bytes of [[80,75],[80,75,3,4,5]]) {
    const route=make(async(url)=>String(url).endsWith("/latest")?Response.json(release):new Response(Uint8Array.from(bytes),{headers:{"Content-Type":"application/octet-stream"}}));
    const res=await route(req("download/v1.1.0"),{kind:"download",tag:"v1.1.0"});
    await assert.rejects(res.arrayBuffer(),/APK/);
  }
  let calls=0;
  const route=make(async()=>{calls++;return Response.json(release);});
  assert.equal((await route(req("download/v1.0.0"),{kind:"download",tag:"v1.0.0"})).status,404);
  assert.equal(calls,1);
});

test("a configured optional tag-and-digest approval both gates and pins latest",async()=>{
  const github=async()=>Response.json(release);
  for(const [tag,digest,want] of [["v1.0.0",asset.digest,404],["v1.1.0","sha256:"+"b".repeat(64),404],["v1.1.0","",404],["v1.1.0",asset.digest,200]]){
    const route=make(github,owner,{...env,VIVIAN_ANDROID_RELEASE_APPROVED_TAG:tag,VIVIAN_ANDROID_RELEASE_APPROVED_SHA256:digest});
    assert.equal((await route(req(),{kind:"latest"})).status,want);
  }
});
