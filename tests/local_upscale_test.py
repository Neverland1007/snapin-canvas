"""Offline checks for the local upscaler. No GPU or installed models needed."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageChops

from local_upscale import upscale


def nearest(args):
    if str(args[0]).endswith("upscayl-bin"):
        src, out, factor = args[args.index("-i")+1], args[-1], 4
    else:
        src, out, factor = args[3], args[-1], 0.5
    with Image.open(src) as tile:
        tile.resize(tuple(int(i*factor) for i in tile.size), Image.Resampling.NEAREST).save(out)


class LocalUpscaleTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.out = Path(folder.name)/"export.png"
        for name, options in (("signal.signal", {}), ("pathlib.Path.is_file", {"return_value": True}),
                              ("local_upscale.run_command", {"side_effect": nearest})):
            mock = patch(name, **options)
            mock.start()
            self.addCleanup(mock.stop)

    def test_reject_unsupported_dimensions_and_scale(self):
        for size, factor in [((1, 1), 3), ((1, 8193), 4), ((4000, 2600), 4)]:
            with self.assertRaises(ValueError):
                upscale(Image.new("L", size), self.out, factor)
        self.assertFalse(self.out.exists())

    def test_two_scales_keep_alpha_and_orientation(self):
        image = Image.new("RGBA", (73, 31), (210, 32, 17, 0))
        image.paste((40, 6, 30, 255), (0, 0, 20, 31))
        image.getexif()[274] = 6
        for scale in [2, 4]:
            result = upscale(image, self.out, scale)
            self.assertEqual(result.size, (31*scale, 73*scale))
            self.assertEqual(result.getpixel((10, 10)), (40, 6, 30, 255))
            self.assertEqual(result.getpixel((10, 65*scale))[3], 0)

    def test_large_tile_boundaries(self):
        image = Image.new("RGB", (4129, 15))
        for edge in [2048,4096]:
            image.paste((20,50,210),(edge-2,0,edge+3,15))
        result = upscale(image, self.out, 2)
        expected = image.resize(result.size, Image.Resampling.NEAREST)
        self.assertIsNone(ImageChops.difference(result, expected).getbbox())


if __name__ == "__main__":
    unittest.main()
