"""Register an outpaint to its source, then check the visible joins."""
import cv2
import numpy as np
from PIL import Image


class AlignmentError(ValueError):
    def __init__(self,message,guide=None,sides=None):
        super().__init__(message)
        self.guide=guide
        self.sides=sides


def rgb_preview(image, size):
    return np.asarray(image.convert("RGB").resize(size, Image.Resampling.LANCZOS))


def check_aspect(generated_size, target_size):
    """Reject frames whose aspect would need substantial nonuniform scaling."""
    gw, gh = generated_size
    tw, th = target_size
    factor = (gw * th) / (gh * tw)
    if max(factor, 1 / factor) > 1.08:
        raise AlignmentError(
            f"底图画幅偏差过大（模型 {gw} × {gh}，目标 {tw} × {th}）。"
            "请重试并保持目标比例。"
        )


def check_edge_structure(source, alpha, raw, transform, placement, pending):
    """Compare strong edges before applying optical flow or deforming the exterior."""
    from expansion_mask import landmarks
    h, w = alpha.shape
    x, y = placement
    gh, gw = raw.shape[:2]
    sides = [('左', x), ('右', gw-x-w), ('上', y), ('下', gh-y-h)]
    inside = {'左': source[:, ::-1], '右': source,
              '上': source[::-1].transpose(1, 0, 2), '下': source.transpose(1, 0, 2)}
    masks = {'左': alpha[:, ::-1], '右': alpha, '上': alpha[::-1].T, '下': alpha.T}
    failed = []
    gray = cv2.cvtColor(raw, cv2.COLOR_RGB2GRAY)
    for side, room in sides:
        if room < 28 or (pending and side not in pending):
            continue
        edge = inside[side]
        band = min(150, edge.shape[1])
        if band < 48:
            continue
        lines = landmarks(edge[:, -band:], band - .5)
        reach = min(54, room)
        along, outward = np.mgrid[0:edge.shape[0], 0:reach].astype(np.float32)
        normal, tangent = {
            '左': (-1 - outward, along), '右': (w + outward, along),
            '上': (along, -1 - outward), '下': (along, h + outward)
        }[side]
        mx = transform[0, 0] * normal + transform[0, 1] * tangent + transform[0, 2]
        my = transform[1, 0] * normal + transform[1, 1] * tangent + transform[1, 2]
        outer = cv2.remap(gray, np.float32(mx), np.float32(my), cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
        broken = 0
        for crossing, slope, contrast, length in lines:
            at = int(round(crossing))
            if length < 48 or abs(contrast) < 27 or masks[side][at-4:at+5, -5:].min() < 245:
                continue
            cols = np.arange(4, min(reach, 39))
            rows = np.rint(crossing + slope * (cols + .5)).astype(int)
            ok = (rows >= 17) & (rows < len(along)-17)
            rows, cols = rows[ok], cols[ok]
            if cols.size < 18:
                continue
            offsets = np.arange(-14, 15)
            y = rows + offsets[:, None]
            profile = np.sign(contrast) * (outer[y+2, cols] - outer[y-2, cols])
            scores = np.median(profile, axis=1)
            best = int(np.argmax(scores))
            near = float(scores[10:19].max())
            # Require evidence of a displaced edge. Low contrast alone can
            # be a real shadow or a line leaving the frame.
            displaced = abs(offsets[best]) >= 7 and scores[best] >= max(13, abs(contrast)*.28)
            if displaced and near < scores[best] * .55:
                broken += 1
                if broken >= 2 or length >= 70 and scores[best] >= 29:
                    failed.append(side)
                    break
    if failed:
        raise AlignmentError('、'.join(failed)+'侧的轮廓和原图错位。请重试并沿原来的位置和角度接续边缘。')


def match_exterior_tone(out, source, left, top):
    """Correct residual exposure on the generated side at final preview resolution."""
    h,w=source.shape[:2]
    for side in ('左','右','上','下'):
        if side=='左':inner,outer=source,out[top:top+h,:left][:,::-1]
        elif side=='右':inner,outer=source[:,::-1],out[top:top+h,left+w:]
        elif side=='上':inner,outer=source.transpose(1,0,2),out[:top,left:left+w][::-1].transpose(1,0,2)
        else:inner,outer=source[::-1].transpose(1,0,2),out[top+h:,left:left+w].transpose(1,0,2)
        if min(inner.shape[1],outer.shape[1])<3:continue
        delta=np.median(inner[:,:3,:3],axis=1)-np.median(outer[:,:3,:3],axis=1)
        delta*=inner[:,:3,3].min(1)[:,None]/255
        delta=cv2.GaussianBlur(np.float32(delta[:,None]),(1,0),2.5)
        depth=min(outer.shape[1],max(6,min(75,len(outer)//15)))
        correction=np.clip(delta,-54,54)*(1-np.arange(depth,dtype=np.float32)[None,:,None]/depth)**2
        outer[:,:depth,:3]=np.clip(outer[:,:depth,:3]+correction,0,255)


def visible_breaks(source,alpha,full,x,y,threshold=52):
    """Check across the actual cut, including candidates with an exact center."""
    b,a=alpha.shape
    problems=[]
    for side,room in [('左',x),('右',full.shape[1]-x-a),('上',y),('下',full.shape[0]-y-b)]:
        if room<3:continue
        if side=='左':inner,outer,opaque=source,full[y:y+b,:x][:,::-1],alpha
        elif side=='右':inner,outer,opaque=source[:,::-1],full[y:y+b,x+a:],alpha[:,::-1]
        elif side=='上':inner,outer,opaque=source.transpose(1,0,2),full[:y,x:x+a][::-1].transpose(1,0,2),alpha.T
        else:inner,outer,opaque=source[::-1].transpose(1,0,2),full[y+b:,x:x+a].transpose(1,0,2),alpha[::-1].T
        if inner.shape[1]<3:continue
        inside,outside=inner[:,:3].astype(np.float32),outer[:,:3].astype(np.float32)
        jump=np.abs(inside[:,0]-outside[:,0]).mean(1)
        texture=(np.abs(inside[:,0]-inside[:,2])+np.abs(outside[:,0]-outside[:,2])).mean(1)*.5
        bad=(jump>threshold)&(jump>texture*1.8+10)&(opaque[:,0]>245)
        window=max(10,len(bad)//18)
        scores=[bad[i:i+window].mean() for i in range(0,len(bad)-window+1,window)]
        if sum(s>.48 for s in scores)>=2 or any(s>.85 for s in scores):problems.append(side)
    return problems


def registration(source, generated, mask, expected):
    detector = cv2.SIFT_create(nfeatures=3500)
    a, da = detector.detectAndCompute(source, mask)
    b, db = detector.detectAndCompute(generated, None)
    if da is not None and db is not None and len(db) >= 2:
        pairs = cv2.BFMatcher().knnMatch(da, db, k=2)
        good = [m for m, n in pairs if m.distance < .74*n.distance]
        if len(good) >= 7:
            pts = np.float32([a[m.queryIdx].pt for m in good])
            dest = np.float32([b[m.trainIdx].pt for m in good])
            transform, kept = cv2.estimateAffine2D(pts, dest, ransacReprojThreshold=3)
            if transform is not None:
                inliers = pts[kept.ravel().astype(bool)]
                scales=np.linalg.svd(transform[:,:2],compute_uv=False)
                if (len(inliers) >= 7 and np.all(np.ptp(inliers, axis=0) > np.array(source.shape[::-1])*.2)
                        and .35<min(scales) and max(scales)<2.8 and np.linalg.det(transform[:,:2])>0
                        and max(abs(transform[0,1]),abs(transform[1,0]))<.25):
                    return transform
    # Flat scenes have few landmarks. Accept the requested box only if the
    # entire opaque overlap actually agrees with the generator.
    x, y = expected
    overlap = generated[y:y+source.shape[0], x:x+source.shape[1]]
    delta = cv2.absdiff(source, overlap)[mask > 0]
    if len(delta) and np.percentile(delta, 90) < 14:
        return np.float32([[1, 0, x], [0, 1, y]])
    raise AlignmentError("缺少能定位原图的共同细节，请按参考构图重新扩图。")




def align(original, generated, spec, previous=None, repairable=None):
    tw, th, sw, sh = [spec[k] for k in ("width", "height", "sourceWidth", "sourceHeight")]
    if min(tw, th, sw, sh) < 1 or not (0 <= spec["x"] <= tw-sw and 0 <= spec["y"] <= th-sh):
        raise ValueError("扩图坐标无效")
    check_aspect(generated.size, (tw, th))
    pending=set(spec.get('repairSides') or ()) if previous is not None else set()
    if previous is not None and (not pending or pending-{'左','右','上','下'}):
        raise ValueError('修复范围无效')
    # An already pixel-aligned render needs no registration or resampling.
    # Compare its source rectangle before independent thumbnail rounding.
    exact=False
    if previous is None and generated.size==(tw,th):
        ox,oy=spec["x"],spec["y"]
        check_size=tuple(max(1,round(n*min(1,512/max(sw,sh)))) for n in (sw,sh))
        expected=np.asarray(original.convert("RGBA").resize(check_size,Image.Resampling.LANCZOS))
        actual=rgb_preview(generated.crop((ox,oy,ox+sw,oy+sh)),check_size)
        visible=expected[:,:,3]>250
        # Compare the real outside with the retained edge, even when another
        # tool has already pasted a pixel-identical rectangle into its result.
        g=min(1,1024/max(tw,th))
        gw,gh=max(1,round(tw*g)),max(1,round(th*g))
        gx,gy=round(ox*gw/tw),round(oy*gh/th)
        ew=max(1,round((ox+sw)*gw/tw)-gx); eh=max(1,round((oy+sh)*gh/th)-gy)
        edge=np.asarray(original.convert('RGBA').resize((ew,eh),Image.Resampling.LANCZOS))
        exact=visible.any() and cv2.absdiff(expected[:,:,:3].copy(),actual)[visible].max()<=2
        solid=generated.mode=='RGB' or generated.convert('RGBA').getchannel('A').getextrema()==(255,255)
        if exact and solid and not visible_breaks(edge[:,:,:3],edge[:,:,3],rgb_preview(generated,(gw,gh)),gx,gy,18):
            check_edge_structure(edge[:,:,:3],edge[:,:,3],rgb_preview(generated,(gw,gh)),
                                 np.float32([[1,0,gx],[0,1,gy]]),(gx,gy),pending)
            backdrop=generated.convert('RGBA')
            backdrop.thumbnail((2048,2048),Image.Resampling.LANCZOS)
            return backdrop
    scale = min(1, 1024/max(tw, th))
    w, h = max(1, round(tw*scale)), max(1, round(th*scale))
    x, y = min(w-1,round(spec["x"]*w/tw)), min(h-1,round(spec["y"]*h/th))
    a = max(1, round((spec["x"]+sw)*w/tw)-x)
    b = max(1, round((spec["y"]+sh)*h/th)-y)
    source = rgb_preview(original, (a,b))
    alpha = np.asarray(original.getchannel("A").resize((a,b))) if "A" in original.getbands() else np.full((b,a),255,np.uint8)
    raw = rgb_preview(generated,(w,h))
    gray = lambda img: cv2.cvtColor(img,cv2.COLOR_RGB2GRAY)
    transform = registration(gray(source),gray(raw),np.uint8(alpha>230)*255,(x,y))
    check_edge_structure(source,alpha,raw,transform,(x,y),pending)
    xx, yy = np.meshgrid(np.arange(w,dtype=np.float32)-x,np.arange(h,dtype=np.float32)-y)
    mx = np.float32(transform[0,0]*xx+transform[0,1]*yy+transform[0,2])
    my = np.float32(transform[1,0]*xx+transform[1,1]*yy+transform[1,2])
    # Refine the residual displacement inside the known overlap, then extend
    # it from each boundary into the new pixels while anchoring outer edges.
    crop = np.s_[y:y+b,x:x+a]
    warped = cv2.remap(raw,mx[crop],my[crop],cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
    reference = np.where((alpha>230)[:,:,None],source,warped).astype(np.uint8)
    if min(a,b)>=24:
        flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM).calc(gray(reference),gray(warped),None)
        flow = np.clip(cv2.GaussianBlur(flow,(0,0),3),-12,12)
        dx,dy = [np.pad(flow[:,:,i],((y,h-y-b),(x,w-x-a)),mode="edge") for i in (0,1)]
        mx += transform[0,0]*dx+transform[0,1]*dy
        my += transform[1,0]*dx+transform[1,1]*dy
    sides = [('左',x,mx[crop][:,0]),('右',w-x-a,w-1-mx[crop][:,-1]),
             ('上',y,my[crop][0]),('下',h-y-b,h-1-my[crop][-1])]
    for side,room,available in sides:
        if pending and side not in pending:continue
        if room>4 and np.percentile(available,10)<max(1,room*.16):
            raise AlignmentError(side+"侧生成内容没有覆盖目标外框，请扩大该侧生成范围。")
    for field,extent,start,length in [(mx,w,x,a),(my,h,y,b)]:
        # Use the fitted join as the fixed endpoint, the raw outermost pixel
        # as the other. Interpolate the outside instead of stretching the source.
        if field is mx:
            if start: field[:,:start]=np.linspace(0,1,start+1,dtype=np.float32)[:-1][None,:]*field[:,start,None]
            room=extent-start-length
            if room: field[:,start+length:]=field[:,start+length-1,None]+(extent-1-field[:,start+length-1,None])*np.linspace(0,1,room+1,dtype=np.float32)[None,1:]
        else:
            if start: field[:start]=np.linspace(0,1,start+1,dtype=np.float32)[:-1,None]*field[start]
            room=extent-start-length
            if room: field[start+length:]=field[start+length-1]+(extent-1-field[start+length-1])*np.linspace(0,1,room+1,dtype=np.float32)[1:,None]
    band=max(2,min(12,min(a,b)//8))
    slices=[np.s_[:,:band],np.s_[:,-band:],np.s_[:band,:],np.s_[-band:,:]]
    full=cv2.remap(raw,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
    aligned=full[crop]
    diff=np.mean(cv2.absdiff(reference,aligned),axis=2)
    failures=[]
    discontinuous=visible_breaks(source,alpha,full,x,y,18 if exact else 52)
    for (side,room,_),sl in zip(sides,slices):
        if not room or pending and side not in pending: continue
        # Test short segments independently so one broken sleeve or building
        # cannot disappear into a long, well-matched stretch of sky.
        strip,visible=diff[sl],alpha[sl]>230
        if side in ('上','下'): strip,visible=strip.T,visible.T
        bad=0; tested=0
        for i in range(0,len(strip),max(6,len(strip)//20)):
            d=strip[i:i+max(6,len(strip)//20)][visible[i:i+max(6,len(strip)//20)]]
            if d.size<band*3:continue
            tested+=1
            bad+=np.median(d)>34 and np.percentile(d,80)>50
        if side in discontinuous or tested and bad>=max(2,tested*.2): failures.append(side)
    # Low-frequency exposure correction only on generated pixels just outside
    # a verified join. Never feather source text or linework.
    residual=(reference.astype(np.float32)-aligned)*(alpha[:,:,None]>230)
    smooth=cv2.GaussianBlur(residual,(0,0),3)
    residual=np.pad(np.clip(smooth,-32,32),((y,h-y-b),(x,w-x-a),(0,0)),mode='edge')
    dist=np.hypot(np.maximum(np.maximum(-xx,xx-a+1),0),np.maximum(np.maximum(-yy,yy-b+1),0))
    residual*=np.maximum(0,1-dist/max(6,min(32,min(a,b)*.08)))[:,:,None]**2
    residual[crop]=0
    pw,ph=[max(1,round(n*min(1,2048/max(tw,th)))) for n in (tw,th)]
    # Upsample displacement rather than quantized pixel coordinates.
    def field_at_output(field,axis,raw_len):
        grid=(xx+x) if axis==0 else (yy+y)
        extent=w if axis==0 else h
        offset=cv2.resize(field-grid,(pw,ph),interpolation=cv2.INTER_LINEAR)
        base=(np.arange(pw,dtype=np.float32)[None,:]+.5)*w/pw if axis==0 else (np.arange(ph,dtype=np.float32)[:,None]+.5)*h/ph
        return np.float32((base+offset)*raw_len/extent-.5)
    raw_image=np.asarray(generated.convert('RGBA'))
    out=cv2.remap(raw_image,field_at_output(mx,0,generated.width),field_at_output(my,1,generated.height),
                  cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
    out[:,:,:3]=np.clip(out[:,:,:3]+cv2.resize(residual,(pw,ph)),0,255).astype(np.uint8)
    left,top=round(spec['x']*pw/tw),round(spec['y']*ph/th)
    right,bottom=round((spec['x']+sw)*pw/tw),round((spec['y']+sh)*ph/th)
    scaled_source=original.convert('RGBA').resize((max(1,right-left),max(1,bottom-top)),Image.Resampling.LANCZOS)
    if right>left and bottom>top:match_exterior_tone(out,np.asarray(scaled_source),left,top)
    result=Image.fromarray(out)
    if previous is not None:
        if previous.size!=(pw,ph):raise ValueError('修复参考尺寸不匹配')
        locked=previous.convert('RGBA')
        # Only reuse earlier exterior pixels. The full-resolution source
        # (including its alpha) is composited exactly once by the exporter.
        locked.paste((0,0,0,0),(left,top,right,bottom))
        result.alpha_composite(locked)
    painted_alpha=np.asarray(result.getchannel('A'))
    areas={'左':(0,0,left,ph),'右':(right,0,pw,ph),'上':(0,0,pw,top),'下':(0,bottom,pw,ph)}
    if repairable is not None:
        repairable.extend(failures)
        failures=[]
    for side,(l,t,r,b) in areas.items():
        region=painted_alpha[t:b,l:r]
        if region.size and (region<32).mean()>.08 and side not in failures:failures.append(side)
    if right>left and bottom>top:
        missing=np.asarray(scaled_source.getchannel('A'))<16
        if missing.any() and (painted_alpha[top:bottom,left:right][missing]<32).mean()>.1:
            raise AlignmentError('原图的透明区域仍未填满，请保留目标画幅并补齐透明处。')
    if failures:
        result.alpha_composite(scaled_source,(left,top))
        for side,box in areas.items():
            if side in failures:result.paste((0,0,0,0),box)
        raise AlignmentError('、'.join(failures)+'侧的边缘内容不吻合，请重新生成这些区域。',result,failures)
    return result


def content_box(image, replace_margins):
    """Find visible content. Neutral opaque edge paper is opt-in."""
    box=image.getchannel("A").getbbox() if "A" in image.getbands() else (0,0,*image.size)
    if not box:
        raise AlignmentError("原图完全透明，无法定位需要延续的内容。")
    if not replace_margins:
        return box
    # Inspect narrow edge samples at native resolution along the trim axis.
    # Limit the other axis so this costs O(width + height), even for large PNGs.
    left,top,right,bottom=box
    def trim(horizontal):
        w,h=right-left,bottom-top
        size=(w,min(192,h)) if horizontal else (min(192,w),h)
        pix=np.asarray(image.resize(size,Image.Resampling.NEAREST,box=box).convert("RGBA"))
        if not horizontal: pix=pix.transpose((1,0,2))
        c=pix[:,:,:3]; visible=pix[:,:,3]>=230
        white=(c.min(2)>=218)&(np.ptp(c,axis=2)<=14)
        neutral=((white&visible).sum(0)>=visible.sum(0)*.98)&(visible.mean(0)>.6)
        def depth(v,cols):
            stops=np.flatnonzero(~v)
            n=int(stops[0]) if len(stops) else 0
            if not 2<=n<=len(v)*.14:return 0
            # One anti-aliased transition pixel is common on exported frames.
            edge,inside,paper=[np.median(cols[:,i].astype(np.float32),axis=0) for i in (n,n+1,n-1)]
            delta=paper-inside
            return n+int(np.linalg.norm(edge-inside)>8 and np.dot(edge-inside,delta)>.08*np.dot(delta,delta))
        return depth(neutral,c),depth(neutral[::-1],c[:,::-1])
    l,r=trim(True); t,b=trim(False)
    return left+l,top+t,right-r,bottom-b


def clear_margin_corners(image):
    """Remove paper connected to the outside of rounded corners after a trim."""
    im=image if image.mode=="RGBA" else image.convert("RGBA")
    w,h=im.size
    a,b=max(1,min(512,w//10)),max(1,min(512,h//10))
    for x,y,cx,cy in ((0,0,0,0),(w-a,0,a-1,0),(0,h-b,0,b-1),(w-a,h-b,a-1,b-1)):
        p=np.array(im.crop((x,y,x+a,y+b)))
        c=p[:,:,:3]
        neutral=np.uint8((c.min(2)>212)&(np.ptp(c,axis=2)<22)&(p[:,:,3]>0))
        if not neutral[cy,cx]:continue
        cv2.floodFill(neutral,None,(cx,cy),2)
        p[neutral==2,3]=0
        im.paste(Image.fromarray(p),(x,y))
    return im
