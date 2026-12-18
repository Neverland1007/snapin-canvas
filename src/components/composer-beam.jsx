import React from 'react';
import {createRoot} from 'react-dom/client';
import {VoiceBeam,getAudioContext} from 'voice-glow';
import {BorderBeam} from 'border-beam';
import {createUltraLight} from './composer-light.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function mountBeam(host, props, frame) {
  const root = createRoot(host);
  const light = frame && createUltraLight(frame.querySelector('#ultraLight'),frame.querySelector('#prompt'));
  function renderBeam() {
    const ultra = frame?.hasAttribute('data-ultra');
    light?.update(ultra && !frame.hidden, reducedMotion.matches);
    if(frame?.hidden || ultra || reducedMotion.matches)return root.render(null);
    const radius = parseFloat(getComputedStyle(host).borderTopLeftRadius);
    root.render(<BorderBeam {...props} theme="dark" borderRadius={radius} staticColors colorVariant="mono" />);
  }

  const observer = frame && new MutationObserver(renderBeam);
  observer?.observe(frame, {attributeFilter: ['hidden', 'data-ultra']});
  reducedMotion.addEventListener('change', renderBeam);
  renderBeam();
  return () => {
    observer?.disconnect();
    light?.dispose();
    reducedMotion.removeEventListener('change', renderBeam);
    root.unmount();
  };
}

export function mountComposerBeam(host, {frame} = {}) {
  return mountBeam(host, {className:'composer-beam-surface', size:'pulse-inner', strength:0.9, glowSize:1.6}, frame);
}

export function mountProgressBeam(host) {
  return mountBeam(host, {className:'progress-beam-surface', size:'md', strength:0.9, glowSize:1.5});
}

const frame = document.querySelector('#composerFrame');
mountComposerBeam(frame.querySelector('.composer-beam'), {frame});


// Capture PCM independently of MediaRecorder so the final recording remains intact.
const voicePreviewProcessor=`
  class VoicePreview extends AudioWorkletProcessor {
    buffer=new Float32Array(4096);
    offset=0;
    process(inputs){
      const channel=inputs[0]?.[0];
      if(!channel)return true;
      for(const sample of channel){
        this.buffer[this.offset++]=sample;
        if(this.offset===this.buffer.length){
          this.port.postMessage(this.buffer,[this.buffer.buffer]);
          this.buffer=new Float32Array(4096);
          this.offset=0;
        }
      }
      return true;
    }
  }
  registerProcessor('canvas-voice-preview',VoicePreview);
`;
let voicePreviewModule;
async function toVoicePCM(buffer){
  const offline=new OfflineAudioContext(1,Math.ceil(buffer.duration*16000),16000);
  const source=offline.createBufferSource();
  source.buffer=buffer;source.connect(offline.destination);source.start();
  const mono=(await offline.startRendering()).getChannelData(0);
  return Int16Array.from(mono,v=>Math.round(Math.max(-1,Math.min(1,v))*32767));
}

export function mountVoiceInput({button,prompt,form,status,notify,transcribe}){
  const root=createRoot(document.getElementById('voiceGlow'));
  const preview=document.getElementById('voicePreview');
  let current=null;
  async function startPreview(s,audio){
    if(!audio.audioWorklet)return;
    if(!voicePreviewModule){
      const url=URL.createObjectURL(new Blob([voicePreviewProcessor],{type:'text/javascript'}));
      voicePreviewModule=audio.audioWorklet.addModule(url)
        .catch(error=>{voicePreviewModule=null;throw error;})
        .finally(()=>URL.revokeObjectURL(url));
    }
    await voicePreviewModule;
    if(current!==s||s.recorder.state!=='recording')return;
    const tap=new AudioWorkletNode(audio,'canvas-voice-preview',{numberOfOutputs:0});
    const input=audio.createMediaStreamSource(s.stream);
    s.stopPreview=()=>{
      tap.port.close();input.disconnect();
      preview.hidden=true;preview.textContent='';
    };
    let chunks=[],length=0,busy=false;
    tap.port.onmessage=async({data})=>{
      if(current!==s||s.recorder.state!=='recording')return;
      chunks.push(data);length+=data.length;
      if(length<audio.sampleRate*3) return;
      if(busy&&length<audio.sampleRate*6)return;
      if(busy){length-=chunks.shift().length;return;}
      const buffer=audio.createBuffer(1,length,audio.sampleRate);
      let offset=0,voiced=false;
      for(const chunk of chunks){
        buffer.copyToChannel(chunk,0,offset);offset+=chunk.length;
        voiced||=chunk.some(sample=>Math.abs(sample)>.012);
      }
      chunks=[];length=0;
      if(!voiced)return;
      busy=true;
      try{
        const pcm=await toVoicePCM(buffer);
        if(current!==s||s.recorder.state!=='recording')return;
        const text=await transcribe(pcm);
        if(text&&current===s&&s.recorder.state==='recording'){
          preview.textContent=text;preview.hidden=false;
        }
      }catch{
        // Final transcription continues if the live preview is unavailable.
      }finally{busy=false;}
    };
    input.connect(tap);
  }
  function show(session,label,processing=false){
    status.textContent=label;
    button.setAttribute('aria-pressed',String(Boolean(session)));
    button.title=button.ariaLabel=session?'停止语音输入':'语音输入';
    root.render(session?.stream&&!reducedMotion.matches?
      <VoiceBeam type="default" look="glow" theme="dark" colorVariant="colorful" stream={session.stream}
        processing={processing} style={{height:'100%',borderRadius:'inherit'}}/>:null);
  }
  function finish(s){
    if(current!==s)return;
    current=null;
    clearTimeout(s.timeout);
    s.stopPreview?.();
    s.stream?.getTracks().forEach(t=>t.stop());
    show(null,'');
  }
  function cancel(){
    if(!current)return;
    const s=current;finish(s);
    if(s.recorder?.state==='recording')s.recorder.stop();
  }
  function stop(){
    const s=current;
    if(!s)return;
    if(!s.recorder){cancel();return;}
    if(s.recorder.state==='recording')s.recorder.stop();
  }
  button.onclick=async()=>{
    if(current){stop();return;}
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
      notify('当前浏览器无法录音，请检查麦克风权限。');return;
    }
    const s={};current=s;show(s,'连接麦克风…');
    try{
      const audio=getAudioContext();
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(current!==s){stream.getTracks().forEach(t=>t.stop());return;}
      s.stream=stream;
      const recorder=s.recorder=new MediaRecorder(stream),chunks=[];
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      recorder.onerror=()=>{if(current===s){cancel();notify('录音中断，请检查麦克风。');}};
      recorder.onstop=async()=>{
        stream.getTracks().forEach(t=>t.stop());clearTimeout(s.timeout);
        if(current!==s)return;
        s.stopPreview?.();s.stopPreview=null;
        show(s,'本机转写中…',true);
        try{
          const blob=new Blob(chunks,{type:recorder.mimeType});
          const decoded=await audio.decodeAudioData(await blob.arrayBuffer());
          const pcm=await toVoicePCM(decoded);
          if(current!==s)return;
          const text=await transcribe(pcm);
          if(current!==s||form.hidden)return;
          if(!text){notify('没有识别到语音，请再试一次。');return;}
          const start=prompt.selectionStart,end=prompt.selectionEnd;
          prompt.setRangeText(text,start,end,'end');prompt.dispatchEvent(new Event('input',{bubbles:true}));
          prompt.focus({preventScroll:true});
        }catch(e){if(current===s)notify(e.message||'录音转写失败，请重试。');}
        finally{finish(s);}
      };
      recorder.start();show(s,'正在听…');
      startPreview(s,audio).catch(()=>{});
      s.timeout=setTimeout(stop,180000);
    }catch(error){
      if(current!==s)return;
      cancel();notify(error.name==='NotAllowedError'?'请允许画布使用麦克风。':'无法开启语音输入，请检查麦克风和浏览器权限。');
    }
  };
  new MutationObserver(()=>{if(form.hidden)cancel();}).observe(form,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('pagehide',cancel);
  function finishInput(){
    if(!current)return false;
    stop();return true;
  }
  finishInput.cancel=cancel;
  return finishInput;
}
