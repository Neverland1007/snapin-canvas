"""Install the pinned local masked inpainting model; no project images are sent."""
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from expansion_mask import MODEL

URL='https://huggingface.co/Carve/LaMa-ONNX/resolve/c3c0c9e/lama_fp32.onnx'
SHA='1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6'

def digest(path):
    h=sha256()
    with path.open('rb') as f:
        for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
    return h.hexdigest()

if __name__=='__main__':
    MODEL.parent.mkdir(parents=True,exist_ok=True)
    if not MODEL.is_file() or digest(MODEL)!=SHA:
        with NamedTemporaryFile(dir=MODEL.parent,delete=False) as tmp:
            name=Path(tmp.name)
        try:
            with urlopen(URL,timeout=90) as response,name.open('wb') as file:
                for block in iter(lambda:response.read(1024*1024),b''):file.write(block)
            if digest(name)!=SHA:raise RuntimeError('模型校验失败，原文件未更改')
            name.replace(MODEL)
        finally:
            if name.exists():name.unlink()
    print('本机蒙版模型已校验：',MODEL)
