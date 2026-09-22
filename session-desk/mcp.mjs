import {createInterface} from 'node:readline';
import {mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DeskStore} from './store.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const db=process.env.SESSION_DESK_DB || resolve(root,'data/desk.sqlite');
mkdirSync(dirname(db),{recursive:true});
const store=new DeskStore(db,process.env.SESSION_DESK_WORKSPACE || resolve(root,'..'));
const schema=properties=>({type:'object',properties,additionalProperties:false});
const workFields={title:{type:'string'},description:{type:'string'},files:{type:'array',items:{type:'string'}},project:{type:'string'},priority:{type:'string',enum:['high','normal','low']},checklist:{type:'array',items:{type:'object',properties:{id:{type:'string'},text:{type:'string'},done:{type:'boolean'}},required:['id','text','done'],additionalProperties:false}},sessionUrl:{type:'string'}};
const tools=[
  {name:'work_list',description:'List persistent project work, lanes, reservations and recent events. This does not report live AI execution.',inputSchema:schema({})},
  {name:'work_resume',description:'Read a work checkpoint and next actions to resume in this session.',inputSchema:{...schema({id:{type:'string'}}),required:['id']}},
  {name:'work_create',description:'Create queued work. Does not start an AI session.',inputSchema:{...schema(workFields),required:['title']}},
  {name:'work_update',description:'Update task/checklist/checkpoint with optimistic revision check. Start/pause only change management assignments, never control an external AI session.',inputSchema:{...schema({...workFields,id:{type:'string'},expectedRevision:{type:'integer'},status:{type:'string',enum:['pending','running','blocked','review','done']},checkpoint:{type:'string'},nextAction:{type:'string'},action:{type:'string',enum:['handoff','heartbeat','start','pause','archive','restore']}}),required:['id','expectedRevision']}},
  {name:'work_get',description:'Read one task and its complete individual history.',inputSchema:{...schema({id:{type:'string'}}),required:['id']}},
  {name:'work_dispatch',description:'Assign queued work to free lanes, skipping file conflicts. Does not run AI or commands.',inputSchema:schema({})}
];
const write=x=>process.stdout.write(JSON.stringify(x)+'\n');
const rl=createInterface({input:process.stdin,crlfDelay:Infinity});
rl.on('line',line=>{
  let m;
  try{m=JSON.parse(line);}catch{write({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}});return;}
  if(!m || typeof m!=='object' || Array.isArray(m) || m.jsonrpc!=='2.0' || typeof m.method!=='string'){
    write({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid Request'}});return;
  }
  if(m.id===undefined)return;
  try{
    let result;
    if(m.method==='initialize') result={protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'session-desk',version:'0.2.1-prototype.1'}};
    else if(m.method==='ping') result={};
    else if(m.method==='tools/list') result={tools};
    else if(m.method==='tools/call'){
      const a=m.params?.arguments === undefined ? {} : m.params.arguments;let data;
      try{
        const definition=tools.find(t=>t.name===m.params?.name);
        if(!definition) throw new Error('Unknown tool');
        if(!a || typeof a!=='object' || Array.isArray(a)) throw new Error('Tool arguments must be an object');
        for(const key of Object.keys(a)) if(!Object.hasOwn(definition.inputSchema.properties,key)) throw new Error(`Unknown argument: ${key}`);
        for(const key of definition.inputSchema.required || []) if(!Object.hasOwn(a,key)) throw new Error(`Required argument: ${key}`);
        switch(m.params?.name){
          case 'work_list':data=store.snapshot();break;
          case 'work_resume':data=store.resume(a.id);break;
          case 'work_get':data=store.getWork(a.id);break;
          case 'work_create':data=store.createWork(a);break;
          case 'work_update':{const {id,...p}=a;data=store.updateWork(id,p);break;}
          case 'work_dispatch':data=store.dispatch();break;
          default:throw new Error('Unknown tool');
        }
        result={content:[{type:'text',text:JSON.stringify(data)}]};
      }catch(e){result={isError:true,content:[{type:'text',text:e.message}]};}
    }else{write({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Method not found'}});return;}
    write({jsonrpc:'2.0',id:m.id,result});
  }catch(e){write({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:e.message}});}
});
rl.on('close',()=>store.close());
