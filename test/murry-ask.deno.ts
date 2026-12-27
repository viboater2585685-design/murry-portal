// Made-up data. Run from an empty folder: deno run -A <repo>/test/murry-ask.deno.ts
import assert from "node:assert/strict";
let H:any; (Deno as any).serve=(h:any)=>{H=h;return {}};
for(const [k,v] of Object.entries({SUPABASE_URL:"https://x.supabase.co",SUPABASE_ANON_KEY:"a",ANTHROPIC_API_KEY:"k"}))Deno.env.set(k,v);
let claude:any[]=[],sent:any[]=[],posts:any[]=[],urls:string[]=[],owner=true,failT="";
const rows:any={contacts:[{name:"Bad Person",phones:["3605550199"],emails:[],review_status:"excluded"}],
 tasks:[{id:1,title:"Renew license",contact_name:""},{id:2,title:"Ring Mandy Walker",contact_name:""}],follow_ups:[],
 feed_events:[{kind:"text",title:"360-555-0199",body:"SECRETTEXT"},{kind:"text",title:"Dan Whitlock",body:"Survey Wednesday"}],
 calls:[{contact_name:"Bad Person",summary:"SECRETCALL",transcript:"SECRETCALL"},{contact_name:"Dan Whitlock",summary:"ok",transcript:"a".repeat(30000)+" closing on the 23rd "+"b".repeat(30000)}],
 messages:[{role:"assistant",content:"A2"},{role:"user",content:"Q2"},{role:"assistant",content:"A1"}]};
globalThis.fetch=(async(i:any,o:any={})=>{const r=i instanceof Request?i:new Request(i,o),u=new URL(r.url),t=u.pathname.split("/").pop()!;
 const J=(b:any,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json"}});
 if(u.host==="api.anthropic.com"){sent.push(await r.json());const c=claude.shift();return c.err?J({e:1},529):J(c)}
 urls.push(decodeURIComponent(u.search)); if(t==="is_owner")return J(owner); if(t===failT)return J({message:"down"},500);
 if(r.method==="POST"){const b=await r.json();posts.push([t,b]);return J(Array.isArray(b)?null:{id:"n1",...b},201)}
 if(r.method==="PATCH"){posts.push([t,await r.json(),u.search]);return J({id:1,title:"Renew license"})}
 let x=rows[t]; if(t==="contacts"&&u.search.includes("neq"))x=[{name:"Dan Whitlock"}]; return J(x)}) as any;
await import("../supabase/functions/murry-ask/index.ts");
const ask=async(b:any)=>{const r=await H(new Request("https://f/",{method:"POST",headers:{Authorization:"Bearer x"},body:JSON.stringify(b)}));return [r.status,await r.json()]};
const T=(text:string)=>({stop_reason:"end_turn",content:[{type:"text",text}]}),U=(name:string,input:any)=>({stop_reason:"tool_use",content:[{type:"tool_use",id:"t",name,input}]});
// answer + order of history + exclusions
claude=[T("Hi")]; let r=await ask({message:"Q3",conversation_id:"c1"}); assert.equal(r[0],200); assert.equal(r[1].saved,true);
assert.deepEqual(sent[0].messages.map((m:any)=>m.content),["Q2","A2","Q3"]);
assert(!/SECRET|Mandy|Bad Person/.test(JSON.stringify(sent[0]))); assert(/Survey Wednesday/.test(sent[0].system));
console.log(posts.map(p=>p[0]));
// add with only a title (failed in v5: nulls)
posts=[];claude=[U("add_task",{title:"Call the yard"}),T("Added.")];r=await ask({message:"remind me"});assert.deepEqual(r[1].actions,["Task added: Call the yard"]);
const p=posts.find(x=>x[0]==="tasks")[1];assert.equal(p.contact_name,"");assert.equal(p.notes,"");assert(p.external_key.startsWith("portal:"));
const m=posts.find(x=>x[0]==="messages")[1];assert(m[0].created_at<m[1].created_at);
// saved, then Claude fails: must not look like a failure
claude=[U("add_task",{title:"X"}),{err:1}];r=await ask({message:"x"});assert.equal(r[0],200);assert.equal(r[1].actions.length,1);
claude=[{err:1}];r=await ask({message:"x"});assert.equal(r[0],502);
// search: every word, cut around the hit, no excluded
sent=[];urls=[];claude=[U("search",{query:'Closing, "23rd"'}),T("23rd")];r=await ask({message:"closing?"});
const tr=JSON.stringify(sent[1].messages.at(-1));assert(/closing on the 23rd/.test(tr));assert(!/SECRET|Bad Person/.test(tr));assert(tr.length<20000);console.log(urls.find(u=>u.includes("transcript.ilike")));
// complete
claude=[U("complete",{table:"tasks",id:1}),T("ok")];r=await ask({message:"done"});assert.deepEqual(r[1].actions,["Marked done: Renew license"]);
// endless tools: last round forbids them
sent=[];claude=Array.from({length:6},()=>U("search",{query:"dan"}));r=await ask({message:"loop"});assert.equal(sent.length,6);assert.equal(sent[5].tool_choice.type,"none");assert(r[1].reply);
failT="tasks";r=await ask({message:"x"});assert.equal(r[0],502);assert(/Could not read/.test(r[1].error));failT="";
owner=false;r=await ask({message:"x"});assert.equal(r[0],403);
console.log("function ok");Deno.exit();
