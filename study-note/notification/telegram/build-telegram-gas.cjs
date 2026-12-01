'use strict';
// Independent signed Telegram web-app/trigger candidate. Never installs/deploys automatically.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const files=['../study-notification-core.js','../study-notification-service.js','../study-notification-plan-reader.js','../study-notification-gas-store.gs','../study-notification-runtime.gs','../study-notification-relay.js','../study-notification-relay-gas.gs','study-notification-telegram.js','study-notification-telegram-gas.gs','study-notification-telegram.entry.gs'];
function build(out){
 if(fs.existsSync(out))throw Error('new output directory required');
 const code=files.map(f=>'// FILE: '+f+'\n'+fs.readFileSync(path.join(__dirname,f),'utf8').replace(/\r\n/g,'\n')).join('\n;\n');
 const manifest={timeZone:'Asia/Seoul',exceptionLogging:'NONE',runtimeVersion:'V8',oauthScopes:['https://www.googleapis.com/auth/spreadsheets','https://www.googleapis.com/auth/script.external_request'],webapp:{executeAs:'USER_DEPLOYING',access:'ANYONE_ANONYMOUS'}};
 fs.mkdirSync(out,{recursive:false});fs.writeFileSync(path.join(out,'Code.gs'),code);fs.writeFileSync(path.join(out,'appsscript.json'),JSON.stringify(manifest,null,2)+'\n');
 return {sha256:sha(code),files:files.length};
}
if(require.main===module){if(process.argv.length!==3)throw Error('usage: node build-telegram-gas.cjs <new directory>');console.log(JSON.stringify(build(process.argv[2])));}
module.exports={build,files};
