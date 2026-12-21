"""Check declared interior or hole regions of a Photoshop isolation PNG (Pillow)."""
import argparse
from pathlib import Path

from PIL import Image


def region(value):
    try:
        left, top, right, bottom, low, high = map(int, value.split(","))
    except ValueError:
        raise argparse.ArgumentTypeError("expected left,top,right,bottom,minAlpha,maxAlpha")
    if not (0 <= left < right and 0 <= top < bottom and 0 <= low <= high <= 255):
        raise argparse.ArgumentTypeError("invalid region or alpha range")
    return (left, top, right, bottom), (low, high)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("png", type=Path)
    parser.add_argument("--expect", type=region, action="append", required=True)
    args = parser.parse_args()
    try:
        with Image.open(args.png) as image:
            if image.format != "PNG" or (
                "A" not in image.getbands() and "transparency" not in image.info
            ):
                parser.error("export a PNG with transparency from the isolated component")
            alpha = image.convert("RGBA").getchannel("A")
    except OSError as error:
        parser.error(str(error))
    passed = True
    for box, (low, high) in args.expect:
        if box[2] > alpha.width or box[3] > alpha.height:
            parser.error(f"{box} exceeds the {alpha.width} x {alpha.height} canvas")
        minimum, maximum = alpha.crop(box).getextrema()
        ok = low <= minimum and maximum <= high
        print(f"{'PASS' if ok else 'FAIL'} {box}: alpha {minimum}..{maximum}, expected {low}..{high}")
        passed = passed and ok
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
