'use strict';
// Windows checkout and repository LF sources must build identical GAS bytes.
// Exact live host patching intentionally does not normalize the live source.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const builder=require('./build-notification-gas.cjs'),root=__dirname;
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pe-notification-line-endings-'));
try{
 const buildDirs=['LF','CRLF'].map(label=>{
  const dest=path.join(tmp,label);fs.mkdirSync(dest);
  for(const f of ['build-notification-gas.cjs',...new Set([...builder.dedicated,...builder.bridge])]){
   const text=fs.readFileSync(path.join(root,f),'utf8').replace(/\r\n/g,'\n');
   fs.writeFileSync(path.join(dest,f),label==='CRLF'?text.replace(/\n/g,'\r\n'):text);
  }
  return require(path.join(dest,'build-notification-gas.cjs')).build(path.join(dest,'out'));
 });
 assert.deepEqual(buildDirs[0],buildDirs[1]);
 assert.equal(buildDirs[0].dedicatedSha256,sha(builder.combine(builder.dedicated)));
 assert.equal(buildDirs[0].bridgeSha256,sha(builder.combine(builder.bridge)));
 assert.equal(builder.combine(builder.dedicated).includes('\r\n'),false);
 assert.equal(builder.combine(builder.bridge).includes('\r\n'),false);
 console.log('PASS: deterministic GAS builds from LF and CRLF checkouts; committed module bytes preserved');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
