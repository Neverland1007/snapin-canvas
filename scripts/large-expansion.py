"""Read image previews and write a PNG in horizontal strips."""
import json
import io
import math
import os
import struct
import sys
import zlib
from PIL import Image, ImageCms, ImageOps

Image.MAX_IMAGE_PIXELS = 160_000_000
os.umask(0o077)


def chunk(stream, kind, data):
    stream.write(struct.pack(">I", len(data)) + kind)
    stream.write(data)
    stream.write(struct.pack(">I", zlib.crc32(data, zlib.crc32(kind))))


def preview(image, dest):
    rotated = image.getexif().get(274) in (5, 6, 7, 8)
    width, height = image.size[::-1] if rotated else image.size
    if max(width, height) > 2048:
        image.draft("RGB", (2048, 2048))
        image.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
        ImageOps.exif_transpose(image).convert("RGBA").save(dest)
    return dict(width=width, height=height, preview=os.path.exists(dest))


def whole_image(image, dest, thumb, spec):
    """Keep the model image at native resolution, with optional outer cropping."""
    tw,th,x,y,sw,sh,aw,ah=[spec[k] for k in (
        'width','height','x','y','sourceWidth','sourceHeight','aspectWidth','aspectHeight')]
    if not all(type(n) is int and 0<=n<=1_000_000 for n in (tw,th,x,y,sw,sh,aw,ah)) or not (
            min(tw,th,sw,sh,aw,ah)>0 and x+sw<=tw and y+sh<=th):
        raise ValueError('扩图画幅无效')
    orientation=image.getexif().get(274,1)
    w,h=image.size[::-1] if orientation in (5,6,7,8) else image.size
    cropped=False
    if w*ah!=h*aw:
        d=math.gcd(aw,ah)
        unit_w,unit_h=aw//d,ah//d
        count=min(w//unit_w,h//unit_h)
        dw,dh=w-count*unit_w,h-count*unit_h

        def trim(total,before,after,length):
            # Only trim a near match, and use part of the planned exterior
            # as a margin in case the model shifted the framed content.
            low=max(0,total-math.floor(after*length/2))
            high=min(total,math.floor(before*length/2))
            return min(high,max(low,total//2)) if low<=high else None

        if count and dw<=w*.02 and dh<=h*.02:
            left=trim(dw,x/tw,(tw-x-sw)/tw,w)
            top=trim(dh,y/th,(th-y-sh)/th,h)
            if left is not None and top is not None:
                image=ImageOps.exif_transpose(image).crop((left,top,left+w-dw,top+h-dh))
                image.convert('RGBA' if 'A' in image.getbands() else 'RGB').save(dest)
                cropped=True
    native_w,native_h=w,h
    if cropped:w,h=image.size
    has_preview=max(w,h)>2048
    if has_preview:preview(image,thumb)
    return dict(width=w,height=h,nativeWidth=native_w,nativeHeight=native_h,cropped=cropped,
                ratioMismatch=abs(w*ah-h*aw)>max(aw,ah),preview=has_preview)


def compose(original, background, dest, spec, pieces=()):
    width, height, x, y, w, h = [spec[k] for k in ("width", "height", "x", "y", "sourceWidth", "sourceHeight")]
    if any(type(n) is not int for n in (width, height, x, y, w, h)) or not (
        0 < width * height <= 160_000_000 and max(width, height) <= 32768 and
        0 < w <= width and 0 < h <= height and 0 <= x <= width-w and 0 <= y <= height-h
    ):
        raise ValueError("扩图尺寸或原图位置无效")
    if original.getexif().get(274, 1) != 1:
        original = ImageOps.exif_transpose(original)
    if original.size != (spec["originalWidth"], spec["originalHeight"]):
        raise ValueError("原图尺寸已经变化")
    if max(background.size) > 2048:
        raise ValueError("扩图预览尺寸无效")
    background = background.convert("RGBA")
    profile = original.info.get("icc_profile") if original.mode in ("RGB", "RGBA") else None
    if profile:
        background = ImageCms.profileToProfile(background, ImageCms.createProfile("sRGB"),
            ImageCms.ImageCmsProfile(io.BytesIO(profile)), outputMode="RGBA")
        pieces=[(box,ImageCms.profileToProfile(im,ImageCms.createProfile("sRGB"),
                 ImageCms.ImageCmsProfile(io.BytesIO(profile)),outputMode="RGBA"),side) for box,im,side in pieces]
    compressor = zlib.compressobj(3)
    with open(dest, "wb") as stream:
        stream.write(b"\x89PNG\r\n\x1a\n")
        chunk(stream, b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        if profile:
            chunk(stream, b"iCCP", b"Source\0\0" + zlib.compress(profile))
        for top in range(0, height, 96):
            bottom = min(top + 96, height)
            strip = background.resize((width, bottom-top), Image.Resampling.BICUBIC,
                box=(0, top*background.height/height, background.width, bottom*background.height/height))
            for (l,t,r,b),im,_ in pieces:
                lo=max(t,top);hi=min(bottom,b)
                if hi<=lo:continue
                section=im.resize((r-l,hi-lo),Image.Resampling.BICUBIC,box=(0,(lo-t)*im.height/(b-t),im.width,(hi-t)*im.height/(b-t)))
                strip.paste(section,(l,lo-top))
            first, last = max(top, y), min(bottom, y+h)
            if first < last:
                if original.size == (w, h):
                    region = original.crop((0, first-y, w, last-y)).convert("RGBA")
                else:
                    region = original.resize((w, last-first), Image.Resampling.LANCZOS, box=(
                        0, (first-y)*original.height/h, original.width, (last-y)*original.height/h)).convert("RGBA")
                strip.alpha_composite(region, (x, first-top))
            raw = strip.tobytes()
            stride = width*4
            data = compressor.compress(b"".join(b"\0"+raw[i:i+stride] for i in range(0, len(raw), stride)))
            if data:
                chunk(stream, b"IDAT", data)
        chunk(stream, b"IDAT", compressor.flush())
        chunk(stream, b"IEND", b"")


def finish(original, raw, dest, thumb, spec, previous=None):
    from expansion_alignment import align, content_box, clear_margin_corners
    if original.getexif().get(274, 1) != 1:
        original = ImageOps.exif_transpose(original)
    w,h=original.size
    if (spec.get("originalWidth",w),spec.get("originalHeight",h))!=(w,h):
        raise ValueError("原图尺寸已经变化")
    tw,th,x,y,sw,sh=[spec[k] for k in ("width","height","x","y","sourceWidth","sourceHeight")]
    if not all(type(i) is int for i in (tw,th,x,y,sw,sh)) or not (
        1<=tw<=32768 and 1<=th<=32768 and tw*th<=160_000_000 and
        1<=sw<=tw and 1<=sh<=th and 0<=x<=tw-sw and 0<=y<=th-sh):
        raise ValueError("扩图坐标无效")
    if raw.width*raw.height>32_000_000 or max(raw.size)>16384:
        raise ValueError("生成底图过大")
    if original.mode not in ("RGB","RGBA"):
        original=original.convert("RGBA")
    bare=content_box(original,False)
    l,t,r,b=content_box(original,True) if spec.get("replaceMargins") is True else bare
    if (l,t,r,b)!=(0,0,w,h): original=original.crop((l,t,r,b))
    if (l,t,r,b)!=bare: original=clear_margin_corners(original)
    a,c=round(l*sw/w),round(t*sh/h)
    spec=dict(spec,x=x+a,y=y+c,sourceWidth=max(1,round(r*sw/w)-a),sourceHeight=max(1,round(b*sh/h)-c),
              originalWidth=r-l,originalHeight=b-t)
    proxy=original.resize(tuple(max(1,round(n*min(1,2048/max(original.size)))) for n in original.size),Image.Resampling.LANCZOS)
    profile=original.info.get("icc_profile")
    if profile:
        proxy=ImageCms.profileToProfile(proxy,ImageCms.ImageCmsProfile(io.BytesIO(profile)),ImageCms.createProfile("sRGB"),outputMode="RGBA")
    from expansion_mask import patches
    repairable=[]
    background=align(proxy,raw,spec,previous,repairable)
    failed=[]
    pieces=patches(original,background,spec,spec.get("repairSides") if previous is not None else None,raw,failed)
    failed+=sorted(set(repairable)-{side for _,_,side in pieces}-set(failed))
    if not failed:compose(original,background,dest,spec,pieces)
    if max(tw,th)>2048 or failed:
        from expansion_alignment import AlignmentError
        pw,ph=background.size
        for (l,t,r,b),piece,_ in pieces:
            a,c=round(l*pw/tw),round(t*ph/th)
            size=(round(r*pw/tw)-a,round(b*ph/th)-c)
            if min(size)>0:background.paste(piece.resize(size,Image.Resampling.LANCZOS),(a,c))
        left,top=round(spec["x"]*pw/tw),round(spec["y"]*ph/th)
        size=(max(1,round((spec["x"]+spec["sourceWidth"])*pw/tw)-left),
              max(1,round((spec["y"]+spec["sourceHeight"])*ph/th)-top))
        background.alpha_composite(proxy.convert("RGBA").resize(size,Image.Resampling.LANCZOS),(left,top))
        background.info.pop("icc_profile",None)
        if failed:
            for side,box in {'左':(0,0,left,ph),'右':(left+size[0],0,pw,ph),'上':(0,0,pw,top),'下':(0,top+size[1],pw,ph)}.items():
                if side in failed:background.paste((0,0,0,0),box)
            raise AlignmentError('、'.join(failed)+'侧的纹理或直线未接好，请重试该侧。',background,failed)
        background.save(thumb)
    return {"preview":max(tw,th)>2048}


try:
    action, source, dest = sys.argv[1:4]
    with Image.open(source) as original:
        if original.width * original.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError("原图超过本机处理上限（1.6 亿像素）")
        if action == "preview":
            print(json.dumps(preview(original, dest)))
        elif action == "upscale":
            from local_upscale import upscale
            with upscale(original, dest, int(sys.argv[4])) as result:
                print(json.dumps(preview(result, sys.argv[5])))
        elif action == "whole":
            print(json.dumps(whole_image(original, dest, sys.argv[4], json.loads(sys.argv[5]))))
        elif action == "compose":
            with Image.open(sys.argv[4]) as background:
                compose(original, background, dest, json.loads(sys.argv[5]))
        elif action == "finish":
            from expansion_alignment import AlignmentError
            with Image.open(sys.argv[4]) as raw:
                try:
                    if len(sys.argv)>7:
                        with Image.open(sys.argv[7]) as previous:
                            result=finish(original,raw,dest,sys.argv[6],json.loads(sys.argv[5]),previous)
                    else:
                        result=finish(original,raw,dest,sys.argv[6],json.loads(sys.argv[5]))
                except AlignmentError as error:
                    result={"issue":str(error)}
                    if error.guide is not None:
                        error.guide.save(sys.argv[6])
                        result["repairGuide"]=True
                        result["sides"]=error.sides
                print(json.dumps(result))
except Exception as error:
    sys.exit(str(error))
