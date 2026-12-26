# ---- Stage 1: LibreDWG's dwg2dxf, built from a pinned commit (libredwg-tools is not packaged for this Debian
# release). JSON import is switched off (it needs a bundled library the commit fetch does not include) and the
# result is one static program, so it runs in the final image unchanged. Tested on this exact commit against
# AutoCAD's own DXF of the same drawing (apps/adm-gis-prep tests/test_reference_drm.py). A failed build leaves /out
# empty and the image still builds.
FROM python:3.12-slim AS dwgbuild
ARG LIBREDWG_COMMIT=b2a8b7ff1dcc6558acea290d54c90e0c3236e219
RUN mkdir -p /out \
    && ( apt-get update \
         && apt-get install -y --no-install-recommends git cmake build-essential ca-certificates \
         && git init -q /src \
         && git -C /src remote add origin https://github.com/LibreDWG/libredwg \
         && git -C /src fetch -q --depth 1 origin "$LIBREDWG_COMMIT" \
         && git -C /src checkout -q FETCH_HEAD \
         && cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DLIBREDWG_DISABLE_JSON=ON -DBUILD_SHARED_LIBS=OFF \
                  -DENABLE_LTO=OFF -DDISABLE_WERROR=ON \
         && cmake --build /build --target dwg2dxf -j2 \
         && cp /build/dwg2dxf /out/dwg2dxf ) \
    || echo "WARNING: dwg2dxf could not be built; DWG input stays disabled"

# ---- Stage 1b: Filee's command-line converter (MIT, https://github.com/KnifeLemon/Filee) for the Toolbox's
# Magical converter (app/routers/convert.py), built from a pinned commit as a self-contained Linux program, so the
# final image needs no .NET. Tested on this exact commit (Filee 2.7.0) against PDF, DWG/DXF, picture, Word, Excel and
# CSV files, without the optional engines (LibreOffice, FFmpeg, Pandoc), which this image does not have. Its LICENSE
# and THIRD-PARTY-NOTICES.md go next to it, as the MIT licence asks. A failed build leaves /out empty, the image still
# builds and the converter reports itself as not installed.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS fileebuild
ARG FILEE_COMMIT=47c7a5e3d13c0064b1a3a8dbad0e11707c159ed4
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
RUN mkdir -p /out \
    && ( git init -q /src \
         && git -C /src remote add origin https://github.com/KnifeLemon/Filee \
         && git -C /src fetch -q --depth 1 origin "$FILEE_COMMIT" \
         && git -C /src checkout -q FETCH_HEAD \
         && dotnet publish /src/src/Filee.Cli/Filee.Cli.csproj -c Release -r linux-x64 --self-contained true \
                -p:PublishReadyToRun=false -o /out/filee \
         && rm -f /out/filee/*.pdb /out/filee/*.xml \
         && cp /src/LICENSE /src/THIRD-PARTY-NOTICES.md /out/filee/ \
         && /out/filee/filee-cli version ) \
    || { echo "WARNING: Filee could not be built; the Magical converter stays off"; rm -rf /out/filee; }

# ---- Stage 1c: Paperbat's command-line PDF program (MIT, https://github.com/TargetZero1/paperbat) for the Toolbox's
# PDF Forge (app/routers/pdf_tools.py), built from the v1.1.5 release commit. Pure Rust (no C PDF libraries, no
# network access), so the final image needs nothing else. Thin LTO keeps the build to a few minutes; the program is
# the same. Its LICENSE goes next to it, as the MIT licence asks. A failed build leaves /out empty, the image still
# builds and PDF Forge reports itself as not installed. Tested in .github/workflows/pdf-forge.yml.
FROM rust:1.100-slim-trixie AS paperbatbuild
ARG PAPERBAT_COMMIT=f9dc84555bd5e42023c58d9ef81aa074711f2bbf
ENV CARGO_PROFILE_RELEASE_LTO=thin CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 CARGO_NET_RETRY=5
RUN mkdir -p /out \
    && ( apt-get update \
         && apt-get install -y --no-install-recommends git ca-certificates \
         && git init -q /src \
         && git -C /src remote add origin https://github.com/TargetZero1/paperbat \
         && git -C /src fetch -q --depth 1 origin "$PAPERBAT_COMMIT" \
         && git -C /src checkout -q FETCH_HEAD \
         && cd /src && cargo build --release --locked -p paperbat-cli \
         && mkdir -p /out/paperbat \
         && cp /src/target/release/paperbat /src/LICENSE /out/paperbat/ \
         && /out/paperbat/paperbat --version ) \
    || { echo "WARNING: Paperbat could not be built; PDF Forge stays off"; rm -rf /out/paperbat; }

# ---- Stage 2: the service
FROM python:3.12-slim
WORKDIR /app
# tesseract-ocr backs the Drawing Intelligence Engine's targeted-OCR step
# (app/services/drawing_vision.py) -- poppler-utils was removed here:
# pypdfium2 now does PDF rasterization itself (Apache-2.0/BSD, replacing
# pdf2image's poppler subprocess entirely), so nothing in this service
# shells out to poppler any more.
# fontconfig and the Noto/DejaVu fonts let the Magical converter (Filee, below) draw text in drawings, PDFs and
# documents, Arabic included; its PDF/picture libraries load fontconfig and FreeType from the system.
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng \
        fontconfig fonts-dejavu-core fonts-noto-core && rm -rf /var/lib/apt/lists/*
# This container gets 0.5 CPU on Render's starter plan; ONNX Runtime/tokenizers
# default to intra-op thread counts sized off the host's full core count,
# which they can't see is cgroup-limited here, each thread carries its own
# BLAS workspace, so left unbounded this wastes both memory and CPU time
# to context-switching between threads it was never going to get to run.
ENV OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    TOKENIZERS_PARALLELISM=false
# Build context is the repository root (render.yaml dockerContext "."), so
# the GIS Preparation engine (apps/adm-gis-prep) can be installed alongside.
COPY apps/ai-service/requirements.txt .
# DWG reader for GIS Preparation: LibreDWG's dwg2dxf, built in the stage above. Optional on purpose: if that stage could
# not build it, /out is empty, DXF input keeps working and a DWG upload is blocked with a clear message.
# M4ADM_DWG_MEMORY_MB caps the converter's resident memory (this service shares 512 MB with everything else).
COPY --from=dwgbuild /out/ /usr/local/bin/
# Measured on the M19B drawings: dwg2dxf needs ~25x the DWG size (6 MB DWG: 146 MB), and loading a DXF needs ~100 MB plus
# ~9 MB per MB of file. The service itself uses ~210 of the 512 MB, so: converter at most 150 MB (the OS refuses more),
# and a DXF larger than 18 MB (about a 3 MB DWG) is refused with a clear message instead of killing the service.
ENV M4ADM_DWG_MEMORY_MB=150 \
    M4ADM_MAX_DXF_MB=18
RUN pip install --no-cache-dir -r requirements.txt
# Search embedding model (app/knowledge/embeddings.py): its ONNX export and tokenizer, downloaded at build time so
# the first search never waits on a live Hugging Face fetch.
RUN python -c "from huggingface_hub import hf_hub_download as get; [get('sentence-transformers/all-MiniLM-L6-v2', f) for f in ('onnx/model.onnx', 'tokenizer.json')]"
# Pre-downloads the deep-OCR fallback tier's model weights (drawing_vision.py's
# indra_ocr_cropped_image/indra_whole_page_ocr) at build time, in the exact
# math=False configuration _load_indra() actually requests at runtime --
# so the first real deep-OCR request in production never blocks on a live
# Hugging Face fetch. This does NOT change this tier's runtime memory cost:
# _load_indra() still only loads the model into the drawing reader process's own memory
# lazily, on the first request that actually needs it (see that function's
# own comment on why) -- it only avoids paying for the download twice (once
# here, again at runtime) and removes a network dependency from the request
# path. Indra is loaded only this once, here, to populate its cache; the
# service itself never imports it at startup.
RUN python -c "import indra_ocr; indra_ocr.load(math=False)"
# GIS Preparation engine in its OWN virtualenv: its pinned dependencies
# (pydantic, numpy, shapely, pyproj, ezdxf) must not change this service's.
# routers/gis_prep.py runs it as a separate, memory-capped process.
COPY apps/adm-gis-prep/requirements.txt /opt/m4adm-src/requirements.txt
RUN python -m venv /opt/m4adm && /opt/m4adm/bin/pip install --no-cache-dir -r /opt/m4adm-src/requirements.txt
COPY apps/adm-gis-prep/pyproject.toml apps/adm-gis-prep/README.md /opt/m4adm-src/
COPY apps/adm-gis-prep/rules /opt/m4adm-src/rules
COPY apps/adm-gis-prep/src /opt/m4adm-src/src
RUN /opt/m4adm/bin/pip install --no-cache-dir --no-deps /opt/m4adm-src
ENV M4ADM_RULES_DIR=/opt/m4adm-src/rules
# Magical converter: /opt/filee/filee-cli (app/config.py convert_cli). Optional on purpose, like dwg2dxf.
COPY --from=fileebuild /out/ /opt/
# PDF Forge: /opt/paperbat/paperbat (app/config.py pdf_tools_cli). Optional on purpose, like the converter.
COPY --from=paperbatbuild /out/ /opt/
COPY apps/ai-service/ .
EXPOSE 8001
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
