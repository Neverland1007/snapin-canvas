export function projectCover(board){
  const removed=board.removedNodes||{};
  for(let i=board.lanes.length-1;i>=0;i--){
    const {nodes}=board.lanes[i];
    for(let j=nodes.length-1;j>=0;j--){
      const n=nodes[j];
      if(Object.hasOwn(removed,n.id))continue;
      const url=n.assets?.[0]?.previewUrl||n.assets?.[0]?.url;
      if(typeof url==='string'&&/^(?:assets\/|\/(?:media|uploads|asset)\/)/.test(url))return url;
    }
  }
  return '';
}
