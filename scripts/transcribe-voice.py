"""Transcribe mono 16 kHz signed PCM from stdin with the local Whisper model."""
import sys

import numpy as np
from opencc import OpenCC
from pywhispercpp.model import Model

samples = np.frombuffer(sys.stdin.buffer.read(), dtype="<i2").astype(np.float32) / 32768
if samples.size >= 1600 and np.max(np.abs(samples)) > 0.001:
    model = Model(sys.argv[1], language="zh", n_threads=4, print_progress=False,
                  print_realtime=False, print_timestamps=False)
    parts = model.transcribe(samples, initial_prompt="这是一段简体中文口述，可能提到画布、节点、对话和图片。")
    print(OpenCC("t2s").convert("".join(part.text for part in parts)).strip())
