import ctypes
import os
import subprocess
import sys
import time

image = '.tools/results/scene-native-quiz.png'
previous = os.stat(image).st_mtime_ns if os.path.exists(image) else 0
child = subprocess.Popen(['node', 'scripts/nsh.mjs', 'test', 'NativeScenePreviewLive.test.tsx', '--target', 'linux'])
try:
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline and child.poll() is None:
        if os.path.exists(image) and os.stat(image).st_mtime_ns > previous:
            break
        time.sleep(0.1)
    else:
        raise RuntimeError('quiz screenshot was not produced')
    x11 = ctypes.CDLL('libX11.so.6')
    xtest = ctypes.CDLL('libXtst.so.6')
    x11.XOpenDisplay.restype = ctypes.c_void_p
    display = x11.XOpenDisplay(None)
    if not display:
        raise RuntimeError('cannot connect to test display')
    for name in ('XTestFakeMotionEvent', 'XTestFakeButtonEvent'):
        getattr(xtest, name).argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong] if name.endswith('MotionEvent') else [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
    x11.XFlush.argtypes = [ctypes.c_void_p]
    xtest.XTestFakeMotionEvent(display, -1, 600, 550, 0)
    xtest.XTestFakeButtonEvent(display, 1, 1, 0)
    xtest.XTestFakeButtonEvent(display, 1, 0, 0)
    x11.XFlush(display)
    sys.exit(child.wait())
finally:
    if child.poll() is None:
        child.terminate()
