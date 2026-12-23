import React from 'react';
import {createRoot} from 'react-dom/client';
import {BotAvatar} from 'bot-avatars';
import {mountCoachAvatar} from '../coach/coach-avatar.js';
export {coachPortrait} from '../coach/coach-avatar.js';
export {mountComposerBeam, mountProgressBeam, mountVoiceInput} from './composer-beam.jsx';

export function mountTaskAvatar(host,{coach=false}={}){
  if(coach)return mountCoachAvatar(host);
  const stage=host.querySelector('.bot-stage');
  const root=createRoot(stage);
  // Keep the poster fade local. A :has([style]) selector invalidates styles
  // across the board on every coordinate change and avatar animation frame.
  const ready=new MutationObserver(()=>{
    host.classList.toggle('avatar-ready',Boolean(stage.querySelector('canvas[style*="opacity: 1"]')));
  });
  ready.observe(stage,{subtree:true,childList:true,attributeFilter:['style']});
  let last='';
  return {
    update(type,state,paused){
      const key=[type,state,paused].join('/');
      if(key===last)return;
      last=key;host.dataset.type=type;
      root.render(<BotAvatar type={type} face="eyes" shading="fabric" theme="dark"
        size={36} state={state} paused={paused} jumpHeight={12} jumpEvery={12}/>);
    },
    remove(){ready.disconnect();host.classList.remove('avatar-ready');root.unmount();}
  };
}
