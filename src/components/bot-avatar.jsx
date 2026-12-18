import React from 'react';
import {createRoot} from 'react-dom/client';
import {BotAvatar} from 'bot-avatars';
import {mountCoachAvatar} from '../coach/coach-avatar.js';
export {coachPortrait} from '../coach/coach-avatar.js';
export {mountComposerBeam, mountProgressBeam, mountVoiceInput} from './composer-beam.jsx';

export function mountTaskAvatar(host,{coach=false}={}){
  if(coach)return mountCoachAvatar(host);
  const root=createRoot(host.querySelector('.bot-stage'));
  let last='';
  return {
    update(type,state,paused){
      const key=[type,state,paused].join('/');
      if(key===last)return;
      last=key;host.dataset.type=type;
      root.render(<BotAvatar type={type} face="eyes" shading="fabric" theme="dark"
        size={36} state={state} paused={paused} jumpHeight={12} jumpEvery={12}/>);
    },
    remove(){root.unmount();}
  };
}
