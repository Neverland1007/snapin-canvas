export const artifactExtensionPattern=/^[a-z0-9][a-z0-9_+-]{0,23}$/;
const storedFile=/^[a-f0-9]{64}\.[a-z0-9][a-z0-9_+\-]{0,23}$/;

export function artifactFilename(url){
  if(typeof url!=='string'||!url.startsWith('/artifacts/'))return null;
  const name=url.slice('/artifacts/'.length);
  return storedFile.test(name)?name:null;
}

export function fileExtension(name=''){
  const dot=name.lastIndexOf('.');
  const ext=dot>0?name.slice(dot+1).toLowerCase():'';
  return artifactExtensionPattern.test(ext)?ext:'file';
}

const rasterPattern=/\.(?:png|jpe?g|webp|gif)$/i;
export function isNativeImage(file){
  return rasterPattern.test(file.name)||/^image\/(?:png|jpeg|webp|gif)$/.test(file.type);
}

const images=new Map(Object.entries({
  svg:'image/svg+xml',avif:'image/avif',bmp:'image/bmp',ico:'image/x-icon',
  heic:'image/heic',heif:'image/heif',tif:'image/tiff',tiff:'image/tiff',
  png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif'
}));
const videos=new Map(Object.entries({
  mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm',ogv:'video/ogg'
}));
const audio=new Map(Object.entries({
  mp3:'audio/mpeg',wav:'audio/wav',flac:'audio/flac',m4a:'audio/mp4',m4b:'audio/mp4',
  aac:'audio/aac',ogg:'audio/ogg',oga:'audio/ogg',opus:'audio/ogg',weba:'audio/webm',
  aif:'audio/aiff',aiff:'audio/aiff'
}));
const text=new Set('md markdown txt csv tsv json jsonl ndjson yaml yml toml ini log xml html htm css scss js jsx mjs cjs ts tsx py rb sh zsh bash swift java kt go rs c h cpp hpp cs sql r tex ics'.split(' '));

export function filePreviewKind(ext){
  if(['pdf','key','ppt','pptx','pps','ppsx','odp'].includes(ext))return 'document';
  if(images.has(ext))return 'image';
  if(videos.has(ext))return 'video';
  if(audio.has(ext))return 'audio';
  if(text.has(ext))return 'text';
  return null;
}

export function artifactContentType(ext,preview){
  if(ext==='svg'&&!preview)return null;
  return images.get(ext)||videos.get(ext)||audio.get(ext)||(text.has(ext)?'text/plain; charset=utf-8':null);
}

export function filePreviewURL(file){
  return file.ext==='svg'?file.url+'?preview=1':file.url;
}
