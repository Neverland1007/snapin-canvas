import assert from 'node:assert/strict';
import test from 'node:test';
import {directPinterestVideo,pinterestPlayback} from '../src/integrations/pinterest-browser.mjs';

test('resolves a Story Pin MP4 from its own Relay record',()=>{
  const url='https://v1.pinimg.com/videos/iht/720p/story.mp4';
  const payload={data:{v3GetPinQueryv2:{data:{
    entityId:'12345',
    videos:null,
    storyPinData:{pages:[{blocks:[{videoDataV2:{videoList720P:{v720P:{url}}}}]}]}
  }}}};
  const html='<script data-relay-completed-request="true">window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("query",'+JSON.stringify(payload)+');</script>';
  assert.equal(directPinterestVideo(html,'12345'),url);
  assert.equal(directPinterestVideo(html,'54321'),'');
});

test('checks the matching progressive rendition when a Pin publishes only HLS',async t=>{
  const videoId='eca41e'+'0'.repeat(26);
  const cdn='https://v1.pinimg.com/videos/iht/';
  const hls=cdn+'hls/ec/a4/1e/'+videoId+'.m3u8';
  const mp4=cdn+'expMp4/ec/a4/1e/'+videoId+'_720w.mp4';
  for(const [id,available] of [['100501',true],['100502',false]]){
    const page='https://www.pinterest.com/pin/'+id+'/';
    const state={initialReduxState:{pins:{[id]:{id,videos:{video_list:{V_HLS:{url:hls}}}}}}};
    const fetch=t.mock.method(globalThis,'fetch',async(url,options)=>{
      if(url===page)return new Response('<script id="__PWS_INITIAL_PROPS__">'+JSON.stringify(state)+'</script>');
      assert.equal(url,mp4);assert.equal(options.method,'HEAD');
      return new Response(null,{status:available?200:404,headers:{'Content-Type':available?'video/mp4':'text/html'}});
    });
    try{
      assert.deepEqual(await pinterestPlayback(page),{url:available?mp4:''});
      assert.equal(fetch.mock.callCount(),2);
    }finally{fetch.mock.restore();}
  }
});
