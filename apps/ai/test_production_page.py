import json
from pathlib import Path
import unittest

from render_notes import PAGES, production_page


def rule_count(image, left, right):
    """Horizontal lines that cross the whole span, counted as one per group of neighbouring rows."""
    gray = image.convert("L")
    dark = [all(gray.getpixel((x, y)) < 120 for x in range(left, right, 7)) for y in range(gray.height)]
    return sum(now and not before for before, now in zip([False, *dark], dark))


class SyntheticPage(unittest.TestCase):
    def test_page_has_the_printed_frame(self):
        image = production_page(PAGES["page_2300"])
        self.assertEqual(image.size, (1240, 1860))
        # Top border, header, then six sections.
        self.assertEqual(rule_count(image, 190, 590), 8)


if __name__ == "__main__":
    unittest.main()
