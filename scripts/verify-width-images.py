import sys
from pathlib import Path
from PIL import Image

width = int(sys.argv[1])
images = [Image.open(Path('.tools/results') / name).convert('RGB') for name in
          ('width-before-restart.png', 'width-after-restart.png')]
boundaries = []
for image in images:
    y = image.height * 2 // 3
    # The four-pixel resize grip is the only vertical separator at this height.
    candidates = [x for x in range(image.width // 3, image.width - 4)
                  if all(image.getpixel((x + offset, y)) == (30, 30, 30) for offset in range(4))
                  and image.getpixel((x - 1, y)) != (30, 30, 30)]
    expected = image.width - width
    assert candidates, 'work-panel resize grip not found'
    boundary = min(candidates, key=lambda x: abs(x - expected))
    assert abs(boundary - expected) <= 5, (boundary, expected, candidates)
    boundaries.append(boundary)
assert boundaries[0] == boundaries[1], boundaries
print(f'PASS: work-panel grip restored at x={boundaries[1]} for saved width {width}')
