import atlasUrl from '../../assets/coach/banana-poses.webp';
import portraitUrl from '../../assets/coach/banana.webp';
import {bananaPose} from './banana-motion.mjs';

export const coachPortrait = portraitUrl;
function image(url) {
  const img = new Image();
  img.src = url;
  return img;
}
let portrait, atlas;
export function mountCoachAvatar(host) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  host.querySelector('.bot-stage').append(canvas);
  host.dataset.type = 'banana';
  portrait ??= image(portraitUrl);
  let timer, state, paused, start, lastFrame;
  function draw() {
    const pose = bananaPose(paused ? 0 : (performance.now() - start) / 1000, state === 'working');
    const {frame, y, tilt, scale} = pose;
    const useAtlas = !paused && atlas.naturalWidth && frame !== 0;
    const source = useAtlas ? atlas : portrait;
    if (source.naturalWidth && lastFrame !== frame) {
      ctx.clearRect(0, 0, 96, 96);
      if (useAtlas) ctx.drawImage(source, frame % 10 * 96, Math.floor(frame / 10) * 96, 96, 96, 0, 0, 96, 96);
      else ctx.drawImage(source, 0, 0, 96, 96);
      lastFrame = useAtlas ? frame : 0;
    }
    canvas.style.transform = paused ? '' :
      `translateY(${y}px) rotate(${tilt}deg) scale(${1 / Math.sqrt(scale)},${scale})`;
    if (!paused) timer = setTimeout(draw, 1000 / 30);
  }
  const ready = () => { if (paused) draw(); };
  portrait.addEventListener('load', ready, {once:true});
  return {
    update(type, next, pause) {
      if (state === next && paused === pause) return;
      clearTimeout(timer);
      state = host.dataset.state = next;
      paused = pause;
      if (!paused) atlas ??= image(atlasUrl);
      start = performance.now();
      draw();
    },
    remove() {
      clearTimeout(timer);
      portrait.removeEventListener('load', ready);
      canvas.remove();
    }
  };
}
