# Third-party notices

M4OS includes or runs the following third-party software. Each component remains under its own licence.

## Filee

The Toolbox's Magical converter runs Filee's command-line converter on the M4OS AI service
(`apps/ai-service`, built from https://github.com/KnifeLemon/Filee at commit
47c7a5e3d13c0064b1a3a8dbad0e11707c159ed4). The built image also keeps Filee's own `LICENSE` and
`THIRD-PARTY-NOTICES.md` next to the program, in `/opt/filee`, covering the libraries Filee itself uses.

```
MIT License

Copyright (c) 2026 Myeonggu Kim (KnifeLemon) and Filee contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Paperbat

The Toolbox's Peditor runs Paperbat's command-line PDF program on the M4OS AI service
(`apps/ai-service`, built from https://github.com/TargetZero1/paperbat at the v1.1.5 release commit
f9dc84555bd5e42023c58d9ef81aa074711f2bbf). The built image keeps Paperbat's own `LICENSE` next to the
program, in `/opt/paperbat`. The Rust libraries it is built from are all under permissive licences
(MIT, Apache-2.0, BSD, Zlib, ISC, Unicode-3.0 and similar), checked against its locked dependency list
on 26 Dec 2026.

```
MIT License

Copyright (c) 2026 Vijay Brara (TargetZero1) and Paperbat Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Magic UI

The soft light that follows the pointer over clickable cards (`apps/web/src/lib/card-spotlight.ts` and
`.panel-interactive` in `apps/web/src/index.css`) is adapted from Magic UI's MagicCard
(https://github.com/magicuidesign/magicui).

```
MIT License

Copyright (c) Magic UI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Space Grotesk and JetBrains Mono

Self-hosted fonts for the Nexus pages, under the SIL Open Font License 1.1. Licence texts:
`apps/web/src/assets/fonts/OFL-SpaceGrotesk.txt` and `OFL-JetBrainsMono.txt`.

## M4OS Scan (in the browser)

- **Scanic** (MIT, https://github.com/marquaye/scanic): page edge detection, straightening and the corner editor.
- **DocCornerNet weights** in **scanic-ml** (MIT, https://github.com/marquaye/scanic; architecture from
  https://github.com/mapo80/DocCornerNet-CoordClass): finds the page in the camera view and in photos. The build
  copies the model to `/scan-model/`.
- **Tesseract.js** and **tesseract.js-core** (Apache-2.0, https://github.com/naptha/tesseract.js): text reading,
  with the **Tesseract** engine (Apache-2.0).
- **English and Arabic language data** (Apache-2.0, https://github.com/tesseract-ocr/tessdata_best), packaged as
  `@tesseract.js-data/eng` and `@tesseract.js-data/ara`. The build copies the engine and data to `/ocr/`.
- **Glyphless font** from Tesseract's PDF output (Apache-2.0), embedded in searchable PDFs
  (`apps/web/src/lib/scanner/pdf.ts`).

The Apache License 2.0 is at https://www.apache.org/licenses/LICENSE-2.0.
