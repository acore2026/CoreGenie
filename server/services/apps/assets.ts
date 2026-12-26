import fs from "node:fs/promises";
import path from "node:path";
import type { Response } from "express";
import { load } from "cheerio";

// Keep browser-generated absolute paths inside the current application.
// Relative URLs already resolve against the frame, including module imports.
const bootstrap = String.raw`
(()=>{
 const base = document.currentScript.dataset.root;
 function local(value) {
   if(typeof value !== "string" || !/^\/(?!\/)/.test(value) || value.startsWith(base+"/")) return value;
   return base+value;
 }
 const fetch=window.fetch.bind(window);
 window.fetch=(input,options)=>fetch(local(input),options);
 const open=XMLHttpRequest.prototype.open;
 XMLHttpRequest.prototype.open=function(method,url,...args){
   return open.call(this,method,local(url),...args);
 };
 const set=Element.prototype.setAttribute;
 Element.prototype.setAttribute=function(key,value){
   return set.call(this,key,/^(src|href|poster|action)$/i.test(key)?local(value):value);
 };
 for(const [type,key] of [[HTMLImageElement,"src"],[HTMLScriptElement,"src"],[HTMLMediaElement,"src"],[HTMLAnchorElement,"href"],[HTMLLinkElement,"href"],[HTMLFormElement,"action"]]){
   const prop=Object.getOwnPropertyDescriptor(type.prototype,key);
   if(prop?.set && prop.configurable) Object.defineProperty(type.prototype,key,{...prop,set(value){prop.set.call(this,local(value))}});
 }
 // Opaque frames cannot read the site's Web Storage. Only this app's
 // own key/value map is exchanged with its parent.
 function storage(persistent){
   const values = new Map();
   if(persistent) {
     try {for(const [k,v] of Object.entries(JSON.parse(window.name)))values.set(k,String(v))}catch{}
   }
   function save(){
     if(!persistent)return;
     window.name=JSON.stringify(Object.fromEntries(values));
     parent.postMessage({type:"cg-storage",value:window.name},"*");
   }
   return {
     get length(){return values.size},
     key(i){return [...values.keys()][i]??null},
     getItem(k){return values.get(String(k))??null},
     setItem(k,v){values.set(String(k),String(v));save()},
     removeItem(k){values.delete(String(k));save()},
     clear(){values.clear();save()}
   };
 }
 Object.defineProperty(window,"localStorage",{value:storage(true)});
 Object.defineProperty(window,"sessionStorage",{value:storage(false)});
})();
`;
const cssUrls = (source: string, base: string) =>
  source.replace(/(url\(\s*["']?)\/(?!\/)/gi, "$1" + base + "/");
export async function serveAsset(file: string, base: string, res: Response) {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".css") {
    res.type("css").send(cssUrls(await fs.readFile(file, "utf8"), base));
    return;
  }
  if (ext === ".js" || ext === ".mjs") {
    // Vite's production bundles may embed root-relative chunk and image URLs.
    const code = await fs.readFile(file, "utf8");
    res
      .type("js")
      .send(
        code.replace(/(["'\x60])\/(assets|static)\//g, "$1" + base + "/$2/")
      );
    return;
  }
  if (![".html", ".htm"].includes(ext)) {
    res.sendFile(file);
    return;
  }
  const $ = load(await fs.readFile(file, "utf8"));
  for (const attr of ["href", "src", "poster", "action"]) {
    $("[" + attr + "]").each((_, el) => {
      const value = $(el).attr(attr);
      if (value && /^\/(?!\/)/.test(value)) $(el).attr(attr, base + value);
    });
  }
  $("style").each((_, el) => {
    $(el).text(cssUrls($(el).text(), base));
  });
  $("head").prepend($("<script>").attr("data-root", base).text(bootstrap));
  res.type("html").send($.html());
}
