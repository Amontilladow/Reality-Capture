"""Command-line entry point for one drawing-page read, run as its own process.

    python -m app.services.drawing_extraction_worker <pdf path> <page> <deep_ocr 0|1>

Prints the result as JSON on stdout and exits 0. A file that cannot be read exits
EXIT_REJECTED with the reason on stderr; running out of memory exits EXIT_TOO_BIG. See
drawing_page_extraction.py for why this runs outside the web service, and
drawing_extraction_runner.py for how it is started and watched.
"""
from __future__ import annotations

import json
import logging
import sys
import warnings

EXIT_REJECTED = 2
EXIT_TOO_BIG = 3


def main(argv: list[str]) -> int:
    logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
    warnings.simplefilter("ignore")
    if len(argv) != 3:
        print("usage: drawing_extraction_worker <pdf path> <page> <deep_ocr 0|1>", file=sys.stderr)
        return 64
    pdf_path, page, deep_ocr = argv[0], int(argv[1]), argv[2] == "1"

    from app.services.drawing_page_extraction import ExtractionRejected, extract_page
    try:
        result = extract_page(pdf_path, page, deep_ocr)
    except ExtractionRejected as err:
        print(str(err), file=sys.stderr)
        return EXIT_REJECTED
    except MemoryError:
        print("out of memory", file=sys.stderr)
        return EXIT_TOO_BIG
    json.dump(result, sys.stdout, separators=(",", ":"))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
