"""Turn a synthetic sequence into a y4m video for the browser test (fake camera).

Usage: python make_video.py SEQUENCE_DIR OUT.y4m [REPEATS]
"""
import json, sys, subprocess, cv2, numpy as np
seq = sys.argv[1]; out = sys.argv[2]; reps = int(sys.argv[3]) if len(sys.argv) > 3 else 14
meta = json.load(open(seq + "/sequence.json"))
w, h = meta["width"], meta["height"]
p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", "10", "-i", "-", "-pix_fmt", "yuv420p", out], stdin=subprocess.PIPE)
prev = None
for f in meta["frames"]:
    img = cv2.imread(seq + "/" + f["file"])
    if prev is not None:
        # a couple of in-between frames: motion (blend) like a dart flying in
        for a in (0.5,):
            p.stdin.write(cv2.addWeighted(prev, 1 - a, img, a, 0).tobytes())
    for _ in range(reps):
        p.stdin.write(img.tobytes())
    prev = img
# hold the last frame a while
for _ in range(reps * 3):
    p.stdin.write(prev.tobytes())
p.stdin.close(); p.wait()
print("frames written", meta["frames"].__len__())
