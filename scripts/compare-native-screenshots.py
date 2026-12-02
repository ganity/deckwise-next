"""Compare the copied React source with the NSH test window; no source writes."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
results = root / '.tools/results'
for source, native, name in [('home', 'home', 'home'), ('settings-general', 'settings', 'settings'), ('skills', 'skills', 'skills')]:
    left = Image.open(results / 'renderer' / f'{source}.png').convert('RGB')
    left = left.crop((0, 40, left.width, left.height))  # Remove the preview-only toolbar.
    right = Image.open(results / f'parity-native-{native}-dark.png').convert('RGB')
    canvas = Image.new('RGB', (left.width + right.width, max(left.height, right.height) + 40), '#333333')
    canvas.paste(left, (0, 40))
    canvas.paste(right, (left.width, 40))
    draw = ImageDraw.Draw(canvas)
    draw.text((16, 12), 'DeckWise source (copied React page, isolated fixtures)', fill='white')
    draw.text((left.width + 16, 12), 'DeckWise Next (native NSH GTK, isolated fixtures)', fill='white')
    canvas.save(results / f'parity-compare-{name}.png')
    print(f'Created parity-compare-{name}.png')
