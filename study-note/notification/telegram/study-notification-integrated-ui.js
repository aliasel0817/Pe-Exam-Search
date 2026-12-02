/* No credentials, storage or network on load. Explicit authenticated host only. */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.StudyNotificationIntegratedUI=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 function mountTelegram(container,transport,core,panel,options={}){
  const t={snapshot:transport.telegramSnapshot,save:transport.telegramSave,preview:transport.telegramPreview,history:transport.telegramHistory,
   begin:transport.telegramBegin,finish:transport.telegramFinish,test:data=>transport.telegramTest({...data,confirm:true})};
  return panel.mount(container,t,(typeof core.telegramSchedule==='function'?core.telegramSchedule():core),{channel:'telegram',confirmDiscard:options.confirmDiscard,confirmTest:options.confirmTest});
 }
 return Object.freeze({mountTelegram});
});
