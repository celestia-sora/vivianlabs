import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

test("a real Tasks consent button hands off before OAuth in Android and still redirects in a regular browser", { timeout: 30_000 }, async () => {
  const bundle = await build({
    absWorkingDir: process.cwd(),
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents:
      'import Tasks from "./app/integrations/google-tasks/tasks";import{createElement}from"react";import{createRoot}from"react-dom/client";createRoot(document.getElementById("root")).render(createElement(Tasks,{personalMode:true,scheduleAvailable:false}));' },
    bundle: true, write: false, platform: "browser", outdir: "fixture-output", loader: { ".css": "local-css" },
    plugins: [{ name: "fixture-only dependencies", setup(p) {
      p.onResolve({ filter: /^(@\/lib\/auth\/fetch|@\/app\/components\/plugins-entry|next\/link)$/ }, ({ path }) => ({ namespace: "fixture", path }));
      p.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents:
        path.endsWith("/fetch") ? 'export const getAuthToken=()=> "fixture-token"' :
        path === "next/link" ? "export default function Link(){return null}" : "export function PluginsBackLink(){return null}" }));
    }}],
  });
  const js=bundle.outputFiles.find(x=>x.path.endsWith(".js")).text;
  const browser=await chromium.launch({headless:true,...(existsSync(chromium.executablePath())?{}:{channel:"chrome"})});
  const origin="https://android-consent-fixture.invalid";
  const google="https://accounts.google.com/o/oauth2/v2/auth?state=fixture-only";
  try {
    for (const android of [true,false]) {
      const context=await browser.newContext({locale:"en-US",serviceWorkers:"block"});
      try {
        const calls=[];
        await context.addInitScript(embedded=>{
          window.localStorage.setItem("vivian-app-locale","en");
          if(embedded)window.VivianAndroid={postMessage:action=>window.androidTestAction=action};
        },android);
        await context.route("**/*",async route=>{
          const request=route.request();
          const url=new URL(request.url());
          if(request.url()===google){calls.push("external");return route.fulfill({contentType:"text/html",body:"Synthetic Google consent"});}
          if(url.origin!==origin)return route.abort();
          if(url.pathname==="/integrations/google-tasks")return route.fulfill({contentType:"text/html",body:'<!doctype html><div id="root"></div><script src="/fixture.js"></script>'});
          if(url.pathname==="/fixture.js")return route.fulfill({contentType:"text/javascript",body:js});
          assert.equal(request.method(),"POST");
          assert.equal(request.headers().authorization,"Bearer fixture-token");
          const action=url.pathname.split("/").at(-1);
          calls.push(action);
          if(action==="status")return route.fulfill({json:{connected:false}});
          if(action==="start")return route.fulfill({json:{url:google}});
          return route.abort();
        });
        const page=await context.newPage();
        await page.goto(origin+"/integrations/google-tasks");
        await page.getByRole("button",{name:"Connect Google Tasks",exact:true}).click();
        if(android){
          await page.waitForFunction(()=>window.androidTestAction==="browser-connect");
          assert.equal(page.url(),origin+"/integrations/google-tasks");
          assert.deepEqual(calls,["status"]);
        }else{
          await page.waitForURL(google);
          assert.deepEqual(calls,["status","start","external"]);
        }
      }finally{await context.close();}
    }
  }finally{await browser.close();}
});
