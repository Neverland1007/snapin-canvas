"""Offline Real-ESRGAN inference using the installed Upscayl bundle."""
import signal
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageOps


def run_command(args):
    with subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as child:
        try:
            if child.wait() != 0:
                raise RuntimeError("本机放大失败，请检查 Upscayl 或缩小图片后重试。")
        finally:
            if child.poll() is None:
                child.kill()


def cancel(*_):
    raise SystemExit(1)


def upscale(image, dest, scale):
    if scale not in (2, 4):
        raise ValueError("请选择 2× 或 4×")
    if getattr(image, "is_animated", False):
        raise ValueError("高清放大仅支持静态图片，请先导出单帧。")
    if max(image.size)*scale > 32768 or image.width*image.height*scale**2 > 160_000_000:
        raise ValueError("放大后超过 1.6 亿像素或单边 32768 px，请降低倍率或先裁剪。")
    resources = Path("/Applications/Upscayl.app/Contents/Resources")
    binary, models = resources/"bin/upscayl-bin", resources/"models"
    model = "realesrgan-x4plus"
    if not binary.is_file() or not all((models/(model+ext)).is_file() for ext in (".bin", ".param")):
        raise RuntimeError("未找到本机 Upscayl 或 Real-ESRGAN x4plus 模型，请检查安装。")

    signal.signal(signal.SIGTERM, cancel)
    source = ImageOps.exif_transpose(image)
    alpha = None
    if "A" in source.getbands() or "transparency" in source.info:
        channel = source.convert("RGBA").getchannel("A")
        if channel.getextrema()[0] < 255:
            alpha = channel
    w, h = source.size
    size = w*scale, h*scale
    result = Image.new("RGB", size)
    # Bound the 4x intermediate on larger originals. Discard the halo outside
    # each tile so its outer padding never lands on an internal boundary.
    span = max(w,h) if w*h <= 5_000_000 and max(w,h) <= 4096 else 2048
    with tempfile.TemporaryDirectory(prefix="canvas-upscale-") as folder:
        src, raw, half = [Path(folder)/name for name in ("in.png","out.png","half.png")]
        for y in range(0,h,span):
            for x in range(0,w,span):
                l,t,r,b = max(0,x-48),max(0,y-48),min(w,x+span+48),min(h,y+span+48)
                tile = source.crop((l,t,r,b)).convert("RGB")
                tile.save(src, compress_level=1)
                raw.unlink(missing_ok=True)
                run_command([binary, "-m", models, "-n", model, "-s", "4", "-t", "256",
                             "-i", src, "-o", raw])
                output = raw
                if scale == 2:
                    half.unlink(missing_ok=True)
                    run_command(["/usr/bin/sips","--resampleWidth",str(2*(r-l)),raw,"--out",half])
                    output = half
                with Image.open(output) as block:
                    if block.size != ((r-l)*scale,(b-t)*scale):
                        raise RuntimeError("放大尺寸不匹配，请检查本机 Upscayl 版本。")
                    box = (x-l,y-t,min(w,x+span)-l,min(h,y+span)-t)
                    result.paste(block.crop(tuple(i*scale for i in box)),(x*scale,y*scale))
    if alpha is not None:
        result.putalpha(alpha.resize(size,Image.Resampling.BICUBIC))
    if source.mode in ("RGB","RGBA"):
        result.info["icc_profile"] = source.info.get("icc_profile")
    result.save(dest,compress_level=3)
    return result
