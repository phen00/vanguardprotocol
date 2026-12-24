// CI only: start the real app, wait for the live game, press Play and check it is running before a release goes out
const { app, BrowserWindow } = require('electron'); const fs = require('fs'); require('./main.js');
setTimeout(async () => {
  const w = BrowserWindow.getAllWindows()[0]; if (!w) { console.log('SMOKE no window'); app.exit(1); return; }
  const r = await w.webContents.executeJavaScript(`(async()=>{const v=(document.body.innerText.match(/Version [0-9.]+/)||[])[0];const c=document.createElement('canvas').getContext('webgl');let relay='';try{relay=await new Promise(k=>{const s=new WebSocket('wss://'+window.KESSA_SERVER+'/');s.onopen=()=>k('open');s.onerror=()=>k('answered, no room asked for');setTimeout(()=>k('timeout'),8000)});}catch(e){relay=String(e);}return {url:location.href,version:v,webgl:!!c,play:!!document.getElementById('playBtn'),server:window.KESSA_SERVER,relay,node:typeof require};})()`);
  console.log('SMOKE ' + JSON.stringify(r)); fs.writeFileSync('smoke.png', (await w.webContents.capturePage()).toPNG());
  app.exit(r.play && r.webgl && r.node === 'undefined' ? 0 : 1);
}, 30000);
