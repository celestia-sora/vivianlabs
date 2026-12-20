const ORIGIN = "https://vivianlabs.vercel.app";
const API = "https://api.github.com/repos/celestia-sora/vivianapp";
const RELEASE_HOSTS = new Set(["release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com"]);
const VERSION = /^v(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/;
const MAX_METADATA = 256 * 1024;
const MAX_APK = 100 * 1024 * 1024;
const common = { "Cache-Control": "private, no-store, max-age=0", "Vary": "Authorization", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin" };
const failure = (status:number) => Response.json({code:status===401?"AUTH_REQUIRED":status===404?"NOT_AVAILABLE":"UPDATER_UNAVAILABLE"}, {status,headers:common});
type Owner = { id:string; email?:string|null; email_confirmed_at?:string|null; is_anonymous?:boolean };
type Verify = (req:Request)=>Promise<{user:Owner|null;denied:Response|null}>;
type Settings = Record<string,string|undefined>;
type Release = { tag:string; name:string; body:string; date:string; assetId:number; file:string; size:number; digest:string };
const settings = (env:Settings) => {
  if(env.NODE_ENV!=="production" || env.VERCEL_ENV!=="production" || env.DEV_BYPASS_LOGIN==="true" || env.NEXT_PUBLIC_DEV_BYPASS_LOGIN==="true") return null;
  const id=env.VIVIAN_ANDROID_RELEASE_OWNER_ID??"";
  const token=env.VIVIAN_ANDROID_RELEASE_GITHUB_TOKEN??"";
  const email=(env.VIVIAN_GOOGLE_CALENDAR_OWNER_EMAIL??"").trim().toLowerCase();
  const approvedTag=(env.VIVIAN_ANDROID_RELEASE_APPROVED_TAG??"").trim();
  const approvedDigest=(env.VIVIAN_ANDROID_RELEASE_APPROVED_SHA256??"").trim().toLowerCase();
  if((approvedTag||approvedDigest) && (!VERSION.test(approvedTag)||!/^sha256:[a-f0-9]{64}$/.test(approvedDigest)))return null;
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) && id!=="dev-local-preview" && /^github_pat_[A-Za-z0-9_]{20,244}$/.test(token) &&
    email.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? {id,token,email,approvedTag,approvedDigest} : null;
};
const authorized = (u:Owner, c:{id:string;email:string}) =>
  u.id===c.id && u.is_anonymous!==true && typeof u.email_confirmed_at==="string" && Number.isFinite(Date.parse(u.email_confirmed_at)) &&
  u.email?.trim().toLowerCase()===c.email;
const asObject = (value:unknown):Record<string,unknown>|null =>
  typeof value==="object" && value!==null && !Array.isArray(value) ? value as Record<string,unknown> : null;

export function parseVivianRelease(value:unknown):Release|null {
  const r=asObject(value), tag=r?.tag_name;
  if(!r || typeof tag!=="string" || !VERSION.test(tag) || r.draft!==false || r.prerelease!==false || !Array.isArray(r.assets) || r.assets.length>64) return null;
  const file="vivian-"+tag+".apk";
  const matches=r.assets.map(asObject).filter(a=>a?.name===file);
  if(matches.length!==1)return null;
  const a=matches[0], size=a?.size, id=a?.id, digest=a?.digest;
  // Never use API-provided URLs, names other than the exact release convention, or metadata without a digest.
  if(a?.state!=="uploaded" || typeof size!=="number" || !Number.isSafeInteger(size) || size<4 || size>MAX_APK || typeof id!=="number" ||
    !Number.isSafeInteger(id) || id<1 || typeof digest!=="string" || !/^sha256:[a-f0-9]{64}$/i.test(digest)) return null;
  const date=typeof r.published_at==="string" && Number.isFinite(Date.parse(r.published_at)) ? r.published_at : "";
  // Release notes may contain Markdown and links; don't pass provider-controlled content through a private proxy.
  return { tag,name:"Vivian "+tag.slice(1),body:"Vivian Android "+tag.slice(1),date,assetId:id,file,size,digest:digest.toLowerCase() };
}

async function boundedJson(response:Response):Promise<unknown> {
  const size=Number(response.headers.get("Content-Length"));
  if(!response.body || size>MAX_METADATA) return null;
  const chunks:Uint8Array[]=[];
  let count=0;
  const stream=response.body.getReader();
  try{
    for(;;){
      const {done,value}=await stream.read();
      if(done)break;
      count+=value.byteLength;
      if(count>MAX_METADATA){void stream.cancel().catch(()=>{});return null;}
      chunks.push(value);
    }
    const all=new Uint8Array(count);
    let offset=0;
    for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.byteLength;}
    const decoded=new TextDecoder("utf-8",{fatal:true}).decode(all);
    return JSON.parse(decoded) as unknown;
  } catch{return null;}
  finally{stream.releaseLock();}
}

const githubHeaders=(token:string,accept:string)=>({Authorization:"Bearer "+token,Accept:accept,"X-GitHub-Api-Version":"2022-11-28","User-Agent":"Vivian-Android-Updates"});
const noUrlLog = (r:Response)=>{if(r.body)void r.body.cancel().catch(()=>{});};

export function validVivianReleaseRedirect(location:string|null):URL|null {
  if(!location || location.length>8192)return null;
  try {
    const url=new URL(location);
    return url.protocol==="https:" && !url.username && !url.password && !url.port && !url.hash &&
      RELEASE_HOSTS.has(url.hostname) ? url : null;
  }catch{return null;}
}

async function streamAsset(release:Release,token:string,fetcher:typeof fetch,signal:AbortSignal):Promise<Response> {
  let response=await fetcher(API+"/releases/assets/"+release.assetId,{
    headers:githubHeaders(token,"application/octet-stream"),redirect:"manual",cache:"no-store",signal,
  });
  if(response.status===302 || response.status===303 || response.status===307){
    const target=validVivianReleaseRedirect(response.headers.get("Location"));
    noUrlLog(response);
    if(!target)return failure(503);
    response=await fetcher(target,{headers:{Accept:"application/octet-stream"},redirect:"manual",cache:"no-store",signal});
  }
  const type=response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  const length=response.headers.get("Content-Length");
  if(response.status!==200 || !response.body || (type!=="application/octet-stream" && type!=="application/vnd.android.package-archive") ||
    (length!==null && (!/^[1-9]\d*$/.test(length) || Number(length)!==release.size))) {
    noUrlLog(response);
    return failure(503);
  }
  let actual=0;
  const bounded=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    transform(chunk,controller){
      actual+=chunk.byteLength;
      if(actual>release.size){controller.error(Error("Invalid APK size"));return;}
      controller.enqueue(chunk);
    },
    flush(controller){ if(actual!==release.size)controller.error(Error("Incomplete APK")); },
  }));
  return new Response(bounded,{headers:{...common,"Content-Type":"application/vnd.android.package-archive",
    "Content-Disposition":'attachment; filename="'+release.file+'"',"Content-Length":String(release.size)}});
}

export function makeVivianAndroidReleaseRoute(verify:Verify,env:Settings=process.env,fetcher:typeof fetch=fetch) {
  return async (request:Request,route:{kind:"latest"}|{kind:"download";tag:string}):Promise<Response>=>{
    const url=new URL(request.url), origin=request.headers.get("origin");
    const expected="/api/android/releases/"+(route.kind==="latest"?"latest":"download/"+route.tag);
    if(request.method!=="GET" || url.origin!==ORIGIN || request.headers.get("host")!==new URL(ORIGIN).host || url.pathname!==expected ||
      url.search || url.hash || (origin && origin!==ORIGIN) || request.headers.get("sec-fetch-site")==="cross-site" ||
      (route.kind==="download"&&!VERSION.test(route.tag))) return failure(404);
    if(!/^Bearer (?!dev-bypass$)[^\s]{8,4096}$/i.test(request.headers.get("authorization")??""))return failure(401);
    const c=settings(env);
    if(!c)return failure(404);
    try {
      const {user,denied}=await verify(request);
      if(!user || denied) return failure(denied?.status===401?401:denied?.status===503?503:404);
      if(!authorized(user,c))return failure(404);
      const metadataSignal=AbortSignal.any([request.signal,AbortSignal.timeout(10_000)]);
      const upstream=await fetcher(API+"/releases/latest",{headers:githubHeaders(c.token,"application/vnd.github+json"),redirect:"error",cache:"no-store",signal:metadataSignal});
      if(!upstream.ok){noUrlLog(upstream);return failure(upstream.status===404?404:503);}
      const release=parseVivianRelease(await boundedJson(upstream));
      if(!release || (c.approvedTag && (release.tag!==c.approvedTag || release.digest!==c.approvedDigest)))return failure(404);
      if(route.kind==="download"){
        if(route.tag!==release.tag)return failure(404);
        return await streamAsset(release,c.token,fetcher,AbortSignal.any([request.signal,AbortSignal.timeout(110_000)]));
      }
      return Response.json({
        tag_name:release.tag,name:release.name,body:release.body,published_at:release.date,draft:false,prerelease:false,
        assets:[{name:release.file,size:release.size,digest:release.digest,browser_download_url:ORIGIN+"/api/android/releases/download/"+release.tag}],
      },{headers:common});
    }catch{return failure(503);}
  };
}
