/**
 * One Engine on this PC: npm run local, then http://localhost:5173
 * The database login is only in apps/server/.env.local (never in Git):
 *   DATABASE_URL=...            METADRIVE_DB_CA_CERT=... (when the database needs it)
 *   METADRIVE_LOCAL_SSH_HOST=user@server   METADRIVE_LOCAL_SSH_KEY=path   (a database only the server itself can reach)
 *   METADRIVE_LOCAL_ORIGIN=https://unesolutions.co.uk
 * The server starts in local mode (server.ts, isLocalMode): it leaves the upkeep to the live server.
 */
import {spawn,spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const file=process.env.METADRIVE_LOCAL_FILE??root+'apps/server/.env.local';
if(!existsSync(file)){console.error('Missing private file: '+file);process.exit(1);}
process.loadEnvFile(file);
if(!process.env.DATABASE_URL){console.error('DATABASE_URL is empty in '+file);process.exit(1);}
const apiPort=process.env.PORT??'10000',webPort=process.env.METADRIVE_LOCAL_WEB_PORT??'5173';
const env={...process.env,METADRIVE_LOCAL:'true',PORT:apiPort,METADRIVE_DB_POOL_MAX:process.env.METADRIVE_DB_POOL_MAX??'5',
 METADRIVE_LOCAL_ORIGIN:process.env.METADRIVE_LOCAL_ORIGIN??'https://unesolutions.co.uk',
 METADRIVE_API_PROXY_TARGET:'http://127.0.0.1:'+apiPort};
// The database answers only on its own server, on a socket that trusts its own program user: each
// connection goes through SSH as that user. Nothing is set up or left behind on the server.
const lines=new Set();
if(process.env.METADRIVE_LOCAL_SSH_HOST){
 const address=new URL(env.DATABASE_URL),socket=address.searchParams.get('host')??'',user=decodeURIComponent(address.username),
  file=socket+'/.s.PGSQL.'+(address.port||'5432');
 if(!/^\/[\w./-]+$/.test(socket)||!/^\w+$/.test(user)){console.error('DATABASE_URL has no socket on the server');process.exit(1);}
 const door=createServer(client=>{
  const line=spawn('ssh',['-T','-i',process.env.METADRIVE_LOCAL_SSH_KEY??'','-o','BatchMode=yes','-o','ServerAliveInterval=30',
   process.env.METADRIVE_LOCAL_SSH_HOST,'sudo -n -u '+user+' nc -U '+file],{stdio:['pipe','pipe','inherit']});
  lines.add(line);
  const end=()=>{lines.delete(line);line.kill();client.destroy();};
  for(const part of [client,line.stdin,line.stdout,line])part.on('error',end);
  client.on('close',end);line.on('exit',end);
  client.pipe(line.stdin);line.stdout.pipe(client);
 });
 await new Promise(done=>door.listen(0,'127.0.0.1',done));
 process.on('exit',()=>{for(const line of lines)line.kill();});
 address.searchParams.delete('host');address.hostname='127.0.0.1';address.port=String(door.address().port);
 env.DATABASE_URL=address.toString();
}
// The pages never see the database login.
const webEnv={...env};
for(const name of ['DATABASE_URL','METADRIVE_DB_CA_CERT','METADRIVE_CREDENTIAL_KEYS'])delete webEnv[name];
for(const script of ['build-sandbox.mjs','build-component-library.mjs']){
 const built=spawnSync(process.execPath,[script],{cwd:root+'apps/web',env:webEnv,stdio:['ignore','ignore','inherit']});
 if(built.status!==0){console.error('Could not build '+script);process.exit(1);}
}
const run=(folder,args,own)=>spawn(process.execPath,args,{cwd:root+folder,env:own,stdio:'inherit'});
const parts=[run('apps/server',['--import','tsx','src/system-support/entrypoint.ts'],env),
 run('apps/web',[root+'node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',webPort,'--strictPort'],webEnv)];
let stopping=false;
const stop=code=>{if(stopping)return;stopping=true;for(const part of parts)part.kill();process.exit(code);};
for(const part of parts)part.on('exit',code=>stop(code??0));
process.on('SIGINT',()=>stop(0));process.on('SIGTERM',()=>stop(0));
