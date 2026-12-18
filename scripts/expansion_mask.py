"""Repaint the generated side of an outpaint with native source context and binary masks."""
import os
from pathlib import Path
import cv2
import numpy as np
from PIL import Image

MODEL=Path.home()/'Library/Application Support/ProjectCanvas/models/lama_fp32.onnx'
_session=None


def model():
    global _session
    if _session is None:
        import onnxruntime as ort
        file=Path(os.environ.get('BOARD_LAMA_MODEL',MODEL))
        if not file.is_file():
            raise RuntimeError('缺少本机蒙版补画模型，请先运行 python3 scripts/install-expansion-model.py')
        opt=ort.SessionOptions()
        opt.intra_op_num_threads=4
        opt.inter_op_num_threads=1
        _session=ort.InferenceSession(str(file),sess_options=opt,providers=['CPUExecutionProvider'])
    return _session


def oriented(im,side):
    if side in ('上','下'):im=im.transpose(Image.Transpose.TRANSPOSE)
    return im.transpose(Image.Transpose.FLIP_LEFT_RIGHT) if side in ('左','上') else im


def undo(im,side):
    if side in ('左','上'):im=im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    return im.transpose(Image.Transpose.TRANSPOSE) if side in ('上','下') else im


def landmarks(strip,at):
    # Lines crossing the join, with the signed contrast used to disambiguate
    # light and dark floor boundaries. Work on the 150 nearest native pixels.
    h,w=strip.shape[:2]; gray=cv2.cvtColor(strip,cv2.COLOR_RGB2GRAY)
    ls=cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD).detect(gray)[0]
    if ls is None:return []
    out=[]
    for x1,y1,x2,y2 in ls.reshape(-1,4):
        dx=x2-x1
        if abs(dx)<35 or min(abs(at-x1),abs(at-x2))>24:continue
        m=(y2-y1)/dx
        if abs(m)>2.4:continue
        y=y1+(at-x1)*m
        if not 8<y<h-8:continue
        k=int(np.clip((x1+x2)/2,0,w-1));j=int(np.clip(y1+(k-x1)*m,5,h-6))
        contrast=float(gray[j+2:j+5,k].mean()-gray[j-4:j-1,k].mean())
        if abs(contrast)<14:continue
        out.append((float(y),float(m),contrast,abs(float(dx))))
    kept=[]
    for line in sorted(out,key=lambda v:-v[3]):
        if all(abs(line[0]-s[0])>7 for s in kept):kept.append(line)
    return sorted(kept)


def highpass(im):
    f=im.astype(np.float32)
    return f-cv2.GaussianBlur(f,(0,0),1.5)


def paint_side(inner,outer,planar=False):
    h,w=outer.shape[:2]
    if h<32 or w<4 or inner.shape[1]<16:return outer
    band=min(160,inner.shape[1])
    lines=landmarks(inner[:,-band:],band)
    # Tiles use native pixels along the join. Both source and distant scene
    # are visible. Only the exterior band is mutable, even if the network
    # outputs a slightly different copy of the protected pixels.
    edge=192
    strip=cv2.copyMakeBorder(inner,0,0,max(0,edge-inner.shape[1]),0,cv2.BORDER_REFLECT_101)[:,-edge:]
    far=cv2.copyMakeBorder(outer,0,0,0,max(0,512-edge-w),cv2.BORDER_REFLECT_101)[:,:512-edge]
    scene=np.concatenate((strip,far),axis=1)
    depth=min(w,64 if planar else 96)
    mask=np.zeros((h,512),np.float32);mask[:,edge:edge+depth]=1
    # Pin rays through reliable long straight edges. Their colors are sampled
    # just inside the source along that same line, never from another object.
    for y,slope,contrast,length in lines:
        for x in range(min(depth,70,round(length*.6))):
            y0=round(y+slope*x)
            k=1+min(x//3,8); j=round(y-slope*k)
            if 4<=y0<h-4 and 4<=j<h-4:
                scene[y0-3:y0+4,edge+x]=strip[j-3:j+4,-k]
                mask[y0-3:y0+4,edge+x]=0
    pad=80
    scene=cv2.copyMakeBorder(scene,pad,pad+512,0,0,cv2.BORDER_REFLECT_101)
    mask=cv2.copyMakeBorder(mask,pad,pad+512,0,0,cv2.BORDER_REFLECT_101)
    acc=np.zeros((h,depth,3),np.float32);norm=np.zeros((h,1,1),np.float32)
    for start in range(0,h,352):
        tile=scene[start:start+512];mm=mask[start:start+512]
        out=model().run(None,{'image':np.ascontiguousarray(tile.transpose(2,0,1)[None],dtype=np.float32)/255.,
                              'mask':np.ascontiguousarray(mm[None,None])})[0][0].transpose(1,2,0)
        new=np.where(mm[:,:,None]>0,out,tile)[:,edge:edge+depth]
        lo=max(0,start-pad);hi=min(h,start+512-pad)
        iy=np.arange(lo,hi)-start+pad
        weights=np.minimum(1,np.minimum((iy+1)/80,(512-iy)/80)).astype(np.float32)[:,None,None]
        acc[lo:hi]+=new[iy]*weights;norm[lo:hi]+=weights
    paint=acc/np.maximum(norm,1e-6)
    # LaMa can change the mean color inside its mask. Retain the generated
    # large-scale lighting, with source color as a boundary condition.
    src_tone=cv2.GaussianBlur(strip.astype(np.float32),(0,0),6)[:,-1:]
    coarse=cv2.GaussianBlur(outer.astype(np.float32),(0,0),8)[:,:depth]
    delta=cv2.GaussianBlur((src_tone-coarse[:,:1]),(1,0),4)
    target=coarse+delta*np.exp(-np.arange(depth)[None,:,None]/45.)
    low=cv2.GaussianBlur(paint,(0,0),7)
    if not planar:paint+=np.clip(target-low,-44,44)*.85
    # Impose the boundary value without attenuating detail inside the source.
    gap=cv2.GaussianBlur(strip[:,-2:].mean(1).astype(np.float32)[:,None]-paint[:,:2].mean(1)[:,None],(1,0),2.5)
    paint+=np.clip(gap,-75,75)*np.exp(-np.arange(depth)[None,:,None]/12.)
    # Match texture energy locally. Transfer only fine detail from nearby
    # source material, suppressing isolated strong contours (text, branches).
    detail=highpass(strip); near=detail[:,-48:]
    energy=cv2.GaussianBlur(np.abs(near).mean(axis=(1,2))[:,None],(1,0),8).ravel()
    current=cv2.GaussianBlur(np.abs(highpass(paint)).mean(axis=(1,2))[:,None],(1,0),8).ravel()
    gain=np.clip(1-current/np.maximum(energy,.5),0,1)
    yy=np.arange(h)[:,None];xx=np.arange(depth)[None,:]
    sample=detail[(yy+np.rint(2*np.sin(xx/17)).astype(int)).clip(0,h-1),-1-((xx+np.rint(7*np.sin(yy/51)).astype(int))%min(150,strip.shape[1]))]
    paint+=np.clip(sample,-2.8*energy[:,None,None],2.8*energy[:,None,None])*gain[:,None,None]
    taper=np.minimum(1,(depth-np.arange(depth))/min(24,depth)).astype(np.float32)[None,:,None] if w>depth else 1
    out=outer.copy()
    out[:,:depth]=np.clip(paint*taper+outer[:,:depth]*(1-taper),0,255)
    return out


def patches(source,background,spec,only=None,raw=None,check=None):
    tw,th,x,y,sw,sh=[spec[k] for k in ('width','height','x','y','sourceWidth','sourceHeight')]
    room={'左':x,'右':tw-x-sw,'上':y,'下':th-y-sh}
    pieces=[]
    for side,space in room.items():
        if space<4 or only and side not in only:continue
        vertical=side in ('左','右')
        span=sh if vertical else sw
        # Bound tile count for very large exports; composition still writes
        # the declared full resolution and retains the full original.
        scale=min(1.,6144/span)
        dep=min(space,max(1,round(640/scale))); inner=min(sw if vertical else sh,round(208/scale))
        if side=='左': ib=(0,0,inner,sh); ob=(x-dep,y,x,y+sh)
        elif side=='右':ib=(sw-inner,0,sw,sh);ob=(x+sw,y,x+sw+dep,y+sh)
        elif side=='上':ib=(0,0,sw,inner);ob=(x,y-dep,x+sw,y)
        else:ib=(0,sh-inner,sw,sh);ob=(x,y+sh,x+sw,y+sh+dep)
        def sample(im,box,dims):
            a,b,c,d=box; w,h=dims
            rect=tuple(min(lim,max(0,z)) for z,lim in zip((a*im.width/w,b*im.height/h,c*im.width/w,d*im.height/h),(im.width,im.height)*2))
            size=(max(1,round((c-a)*scale)),max(1,round((d-b)*scale)))
            return oriented(im.resize(size,Image.Resampling.LANCZOS,box=rect),side)
        source_strip=sample(source,ib,(sw,sh)).convert('RGBA')
        if source.info.get('icc_profile'):
            import io
            from PIL import ImageCms
            source_strip=ImageCms.profileToProfile(source_strip,ImageCms.ImageCmsProfile(io.BytesIO(source.info['icc_profile'])),
                                                   ImageCms.createProfile('sRGB'),outputMode='RGBA')
        outer=sample(background,ob,(tw,th)).convert('RGBA')
        if min(outer.size)<4 or np.asarray(source_strip)[:,-1,3].mean()<245:continue
        a=np.asarray(source_strip.convert('RGB'));b=np.asarray(outer.convert('RGB'))
        if np.ptp(a.reshape(-1,3),axis=0).max()<2 and np.max(np.abs(b.astype(np.int16)-a[0,0]))<2:continue
        planar=False;old=b
        if raw is not None and dep==space and a.shape[1]>=128 and b.shape[1]>=128 and plane_fit(landmarks(a[:,-160:],160),span*scale):
            context=tuple(val+(x if i%2==0 else y) for i,val in enumerate(ib))
            coarse=sample(raw,ob,(tw,th)).convert('RGB')
            known=sample(raw,context,(tw,th)).convert('RGB')
            facade=plane_extension(a,np.asarray(known),np.asarray(coarse))
            if facade is not None:b=facade;planar=True
        painted=paint_side(a,b,planar)
        if not planar:painted=material_detail(a,painted)
        painted=anchor_edge(a,painted)
        # Where an exterior band ends inside the export, match the unedited
        # background at its far edge and at the four-sided corner junctions.
        fade=np.ones(painted.shape[:2],np.float32)
        if dep<space:fade*=np.minimum(1,np.arange(painted.shape[1],0,-1)/32)[None,:]
        before,after=(y,th-y-sh) if vertical else (x,tw-x-sw)
        if before:fade*=np.minimum(1,np.arange(painted.shape[0])/24)[:,None]
        if after:fade*=np.minimum(1,np.arange(painted.shape[0]-1,-1,-1)/24)[:,None]
        painted=np.uint8(painted*fade[:,:,None]+old*(1-fade[:,:,None]))
        if check is not None:
            report=inspect_join(a,painted)
            if rejects(report,a.shape[0]):check.append(side)
        # Do not turn deliberately transparent areas into opaque black.
        overlay=Image.fromarray(painted);overlay.putalpha(outer.getchannel('A'))
        pieces.append((ob,undo(overlay,side),side))
    return pieces


def plane_fit(lines,span):
    # A family of long projected floor lines shares a vanishing point.
    # Their slope varies linearly with their intercept on the join.
    if len(lines)<4:return
    best=[];score=0.
    for i,(u,m,_,_) in enumerate(lines):
        for v,k,_,_ in lines[i+1:]:
            if v-u<min(150,.18*span) or abs(k-m)>.9:continue
            slope=(k-m)/(v-u);base=m-slope*u
            if abs(slope)>.004:continue
            group=[s for s in lines if abs(s[1]-(base+s[0]*slope))<.07]
            value=sum(min(row[3],130) for row in group)
            if len(group)>=4 and value>score:best=group;score=value
    if not best or np.ptp([l[0] for l in best])<span*.25:return
    k,c=np.polyfit([s[0] for s in best],[s[1] for s in best],1)
    return k,c,best


def plane_extension(inner,raw_context,raw_outer):
    h,w=raw_outer.shape[:2];band=min(inner.shape[1],160)
    a=plane_fit(landmarks(inner[:,-band:],band),h)
    b=plane_fit(landmarks(raw_outer[:,:min(165,w)],0),h)
    if not a or not b:return
    k,c,lines=a;rk,rc,_=b
    if abs((c+k*h/2)-(rc+rk*h/2))>.4:return
    # Rectify both edge strips into coordinates where floor lines run
    # horizontally, then match their ordered color and contrast profiles.
    def profile(strip,k,c):
        d=min(128,strip.shape[1]);u=np.arange(-d,0,dtype=np.float32)[None,:]
        v=np.arange(h,dtype=np.float32)[:,None]
        samples=cv2.remap(strip,np.broadcast_to(strip.shape[1]+u,(h,d)).copy(),
                          np.float32(v+(k*v+c)*u),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT_101)
        return np.float32(np.median(samples.reshape(h,4,d//4,3),axis=2))
    if min(inner.shape[1],raw_context.shape[1])<128:return
    pa,pb=profile(inner,k,c),profile(raw_context,rk,rc)
    # Dynamic time warping with bounded slope so one floor cannot collapse
    # onto a window or swap order with its neighbour.
    rad=min(h//4,260); offsets=np.arange(-rad,rad+1)
    rows=np.arange(0,h,2);back=np.zeros((len(rows),len(offsets)),np.int8);prev=None
    for i,v in enumerate(rows):
        iy=(v+offsets).clip(0,h-1)
        cost=np.abs(pb[iy]-pa[v]).mean((1,2))+abs(offsets)*.014
        cost[(v+offsets<0)|(v+offsets>=h)]=1e5
        if prev is None:prev=cost;continue
        opts=[]
        for jump in (-1,0,1,2):
            q=np.roll(prev,jump)+abs(jump)*1.1
            if jump>0:q[:jump]=1e6
            if jump<0:q[jump:]=1e6
            opts.append(q)
        back[i]=np.argmin(opts,axis=0)-1
        prev=cost+np.min(opts,axis=0)
    j=int(np.argmin(prev));path=np.zeros(len(rows))
    for i in range(len(rows)-1,-1,-1):
        path[i]=offsets[j];j-=int(back[i,j])
    # Extend beyond the image using the last reliable local slope.
    ds=cv2.GaussianBlur(path[:,None],(1,0),2).ravel()
    m=np.interp(np.arange(h),rows,rows+ds);v,u=np.indices((h,w),dtype=np.float32)
    intercept=(v-c*(u+.5))/(1+k*(u+.5)).clip(.3,3)
    # Pin each measured source line to a signed edge in the rectified raw
    # profile. A broad color match alone can slide from glass onto a sill.
    raw_profile=pb.mean((1,2))
    grad=np.gradient(cv2.GaussianBlur(raw_profile[:,None],(1,0),1.2).ravel())
    anchors=[]
    for v0,ms,contrast,_ in lines:
        v0=int(round(v0));estimate=m[v0]
        ids=np.arange(max(5,int(estimate)-36),min(h-5,int(estimate)+37))
        if anchors:ids=ids[ids>anchors[-1][1]+4]
        if not len(ids):continue
        score=np.sign(contrast)*grad[ids]-.055*np.abs(ids-estimate)
        j=int(ids[np.argmax(score)])
        if np.sign(contrast)*grad[j]<1.7:continue
        matched=[v for v in b[2] if abs(v[0]-j)<10 and v[2]*contrast>0]
        raw_slope=matched[0][1] if matched else rc+rk*j
        anchors.append((v0,j,ms,raw_slope))
    if len(anchors)>=3:
        xx=np.arange(w,dtype=np.float32); ys=np.arange(h,dtype=np.float32)
        field=np.empty((h,w),np.float32)
        for ix,u0 in enumerate(xx):
            aa=np.array([v+ms*u0 for v,_,ms,_ in anchors]);bb=np.array([j+mr*u0 for _,j,_,mr in anchors])
            if np.min(np.diff(aa))<1 or np.min(np.diff(bb))<1:break
            dense=m[np.clip(np.rint(intercept[:,ix]).astype(int),0,h-1)]
            dense+=np.maximum(intercept[:,ix]-h+1,0)*.9+np.minimum(intercept[:,ix],0)
            dense+= (rc+rk*dense)*(u0+.5)
            field[:,ix]=np.interp(ys,aa,bb)
            for jj in (0,-1):
                active=ys<aa[0] if jj==0 else ys>aa[-1]
                if not np.any(active):continue
                # Continue smoothly beyond the measured family of lines.
                dv=dense+bb[jj]-np.interp(aa[jj],ys,dense)
                field[active,ix]=dv[active] if 0<=aa[jj]<h else bb[jj]+(ys[active]-aa[jj])
        else:return cv2.remap(raw_outer,u,field,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT_101)
    dest=np.interp(intercept,np.arange(h),m)
    # At the bottom of the original there may be no corresponding example
    # of the next floor. Keep the observed perspective when extrapolating.
    slope=np.clip((m[-6]-m[-min(h,65)])/max(1,min(h,65)-6),.65,1.5)
    dest+=np.maximum(intercept-h+1,0)*slope+np.minimum(intercept,0)
    mapy=(dest+(rc+rk*dest)*(u+.5)).astype(np.float32)
    warped=cv2.remap(raw_outer,u,mapy,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT_101)
    return warped


def material_detail(inner,painted):
    """Match the spectrum of stationary material without copying objects.
    Medium-frequency structure stays in the scene. Only a clipped band of
    source grain is transferred, and the strength varies continuously."""
    h,w=painted.shape[:2]
    if min(h,w,inner.shape[1])<24:return painted
    f=painted.astype(np.float32);s=inner[:,-min(160,inner.shape[1]):].astype(np.float32)
    def blur(p,sigma):return cv2.GaussianBlur(p,(0,0),sigma)
    def smooth_rows(p,sigma=9):
        return cv2.GaussianBlur(p.astype(np.float32)[:,None],(1,0),sigma).reshape(h,-1)[:,None,:]
    # Robust estimates exclude dark cart parts, the tent and thin lines.
    color=smooth_rows(np.median(s[:,-48:],axis=1))
    spread=smooth_rows(np.median(abs(s-color).mean(2),axis=1))
    slow=blur(s,2.);mid=slow-blur(s,11.);hi=s-slow
    grain=smooth_rows(np.median(abs(hi).mean(2),axis=1))
    envelope=smooth_rows(np.median(abs(mid).mean(2),axis=1))
    fl=blur(f,2.);base=blur(f,11.);fm=fl-base;fh=f-fl
    amp=blur(abs(fm).mean(2),10)[:,:,None];hf=blur(abs(fh).mean(2),7)[:,:,None]
    # Fine grain from the source is useful only where its color/material
    # agrees with the scene. Fade towards the original render further out.
    difference=base-color;lum=difference.mean(2,keepdims=True)
    hue=np.max(abs(difference-lum),axis=2,keepdims=True)
    likelihood=np.exp(-np.square(hue/21.)-np.square(lum/52.))
    likelihood*=np.clip((30-spread)/15,0,1)
    # Protect strong generated silhouettes and specular edges.
    protect=np.clip(1-np.max(abs(f-base),axis=2,keepdims=True)/(42+2.5*spread),0,1)
    gate=likelihood*protect*np.exp(-np.arange(w)[None,:,None]/max(125,min(270,w*.65)))
    yy,xx=np.indices((h,w))
    xp=(-1-(xx+9*np.sin(yy/53)+11*np.sin(xx/41)).astype(int)%s.shape[1])
    yp=np.clip(yy+np.rint(4*np.sin(xx/29)).astype(int),0,h-1)
    sample=np.clip(hi[yp,xp],-3.8*(grain+1),3.8*(grain+1))
    medium_gain=np.clip((envelope*1.35+.8)/(amp+.8),.13,1.4)
    # Blend rather than summing two full-strength grains.
    high_gain=np.clip((grain*1.4+.6)/(hf+.6),.1,1.)
    native=base+fm*medium_gain+fh*high_gain*.4+sample*.85
    return np.uint8(np.clip(f+(native-f)*gate,0,255))


def inspect_join(inner,outer):
    """Measure native texture discontinuities and departures from straight rays."""
    h,w=outer.shape[:2]
    report={'texture':[],'lines':[]}
    if min(h,w,inner.shape[1])<16:return report
    a=highpass(inner[:,-24:]);b=highpass(outer[:,:24])
    for y in range(0,h-47,48):
        ea=float(np.abs(a[y:y+48]).mean());eb=float(np.abs(b[y:y+48]).mean())
        if max(ea,eb)>2.5 and min(ea,eb)+.5<(max(ea,eb)+.5)*.35:
            report['texture'].append(y)
    band=min(160,inner.shape[1]);ls=landmarks(inner[:,-band:],band);family=plane_fit(ls,h)
    if not family:return report
    gray=cv2.cvtColor(outer,cv2.COLOR_RGB2GRAY).astype(np.float32)
    for v,m,contrast,_ in family[2]:
        cols=np.arange(10,min(108,w-1),dtype=int)
        rows=np.rint(v+(cols+.5)*m).astype(int)
        ok=(rows>19)&(rows<h-20);cols=cols[ok];rows=rows[ok]
        if len(cols)<20:continue
        offsets=np.arange(-14,15)[:,None]
        profile=((gray[rows+offsets+3,cols]-gray[rows+offsets-3,cols])*np.sign(contrast)).mean(1)
        idx=profile.argmax();miss=abs(int(offsets[idx,0]))
        report['lines'].append((round(v),miss,round(float(profile[idx]),1),round(float(profile[12:17].max()),1)))
    return report


def rejects(report,height):
    texture=report['texture']
    coarse=len(texture)>=max(3,height//48*.18) or any(c-a==96 for a,c in zip(texture,texture[2:]))
    lines=report['lines']
    broken=sum(peak<4 or miss>6 and near<peak*.65 for _,miss,peak,near in lines)
    return coarse or bool(lines and broken>=max(2,len(lines)*.3))


def anchor_edge(source,exterior):
    """Continue boundary values at several spatial scales, on the exterior only."""
    h,w=exterior.shape[:2];f=exterior.astype(np.float32)
    # Use a shared, oriented neighborhood at the interface. Low frequencies
    # need a longer decay than grain; a one-pixel color correction leaves a
    # visible vertical band when the scene is viewed at a small size.
    left=source[:,-min(source.shape[1],120):].astype(np.float32)
    distance=np.arange(w,dtype=np.float32)[None,:,None]
    for sigma,length in ((24,105),(7,32),(2,7)):
        l=cv2.GaussianBlur(left,(0,0),sigma)[:,-1:]
        r=cv2.GaussianBlur(f,(0,0),sigma)[:,:1]
        f+=np.clip(l-r,-65,65)*np.exp(-distance/length)
    # Match the native contrast envelope, also at the edges of source noise.
    hi=highpass(f); ref=highpass(left)
    target=cv2.GaussianBlur(np.abs(ref[:,-16:]).mean((1,2))[:,None],(1,0),10).reshape(h,1,1)
    now=cv2.GaussianBlur(np.abs(hi).mean(2),(0,0),8)[:,:,None]
    gain=np.clip((target+.5)/(now+.5),.6,1.8)
    f+=hi*(gain-1)*np.exp(-distance/65)
    return np.uint8(np.clip(f,0,255))
