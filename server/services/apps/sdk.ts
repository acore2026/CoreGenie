// Served directly at /_cg/sdk.js on each app origin.
export const sdk = String.raw`
(() => {
 async function call(path,body){
 const form=body instanceof FormData;
 const res=await fetch("/_cg/"+path,{method:body?"POST":"GET",headers:form?{}:{"Content-Type":"application/json"},body:form?body:JSON.stringify(body)});
 const data=await res.json();
 if(!res.ok)throw Object.assign(new Error(data.error),{status:res.status});
 return data;
 }
 const send=(op,params)=>call("data",{op,...params});
 window.cg={
 llm:{
 chat:async messages=>(await call("llm",{messages:typeof messages==="string"?[{role:"user",content:messages}]:messages})).text
 },
 user:()=>call("user"),
 members:()=>call("members"),
 data:{
 get:key=>send("get",{key}),
 set:(key,value,version)=>send("set",{key,value,version}),
 remove:(key,version)=>send("remove",{key,version}),
 list:collection=>send("list",{collection}),
 add:(collection,value)=>send("add",{collection,value}),
 update:(collection,key,value,version)=>send("update",{collection,key,value,version}),
 delete:(collection,key,version)=>send("delete",{collection,key,version})
 },
 files:{
 list:()=>call("files"),
 upload:file=>{const form=new FormData();form.append("file",file);return call("files",form)},
 delete:id=>call("remove-file",{id})
 },
 watch(collection,fn){
 let last,stopped=false,timer;
 async function poll(){
 try{
 const revision=await call("revision");
 if(!stopped&&last!==revision)await fn({collection,revision});
 last=revision;
 }catch(e){console.warn(e)}
 if(!stopped)timer=setTimeout(poll,3000);
 }
 poll();
 return ()=>{stopped=true;clearTimeout(timer)};
 }
 };
})();`;
