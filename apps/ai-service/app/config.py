from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    port: int = 8001
    database_url: str = "postgresql://postgres:postgres@localhost:5432/engineeringos"
    qdrant_url: str = "http://localhost:6333"
    qdrant_api_key: str = ""
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    ollama_url: str = "http://localhost:11434"
    omniroute_base_url: str = "http://localhost:20128/v1"
    omniroute_model: str = "auto/best-coding"
    # A third-party OpenAI-compatible gateway (e.g. a multi-model API
    # reseller): distinct from omniroute above, which is a local-only dev
    # tool never meant to run in production. Same shape as apps/api's own
    # CUSTOM_OPENAI_* config (provider.factory.ts) so one key/base URL pair
    # configures both AI subsystems identically.
    custom_openai_compatible_base_url: str = ""
    custom_openai_compatible_api_key: str = ""
    custom_openai_compatible_model: str = ""
    default_llm_provider: str = "anthropic"
    embedding_model: str = "all-MiniLM-L6-v2"
    s3_endpoint: str = "http://localhost:9000"
    s3_access_key_id: str = "minioadmin"
    s3_secret_access_key: str = "minioadmin"
    s3_bucket: str = "engineeringos"

    # Optional last-resort OCR engine: Baidu "Unlimited OCR 2" (baidu/Unlimited-OCR),
    # reached over an OpenAI-compatible /v1/chat/completions endpoint (its SGLang
    # server). It needs a CUDA GPU, so it can never run inside this container; it is
    # a separate service the operator hosts. Empty base URL = tier disabled, and
    # nothing is ever sent anywhere.
    unlimited_ocr_base_url: str = ""
    unlimited_ocr_api_key: str = ""
    unlimited_ocr_model: str = "baidu/Unlimited-OCR-2"
    unlimited_ocr_timeout_seconds: float = 120.0
    unlimited_ocr_max_edge_px: int = 2048
    unlimited_ocr_prompt: str = "Extract all text from this image exactly as written, one line per row, in reading order. Output the text only."

    # Shared secret that apps/api must present (via the X-Internal-Service-Secret
    # header) on every request. This service has no auth of its own otherwise and
    # trusts whatever company_id/project_id a caller supplies; network placement
    # (Render private service, docker-compose internal network) was the only prior
    # boundary, and the repo's own docker-compose.prod.yml showed that isn't
    # reliable. Left empty by default so the service fails closed (rejects every
    # request) until an operator explicitly sets it, rather than silently running
    # unauthenticated.
    internal_service_secret: str = ""

    # GIS Preparation (routers/gis_prep.py): the engine's own interpreter and
    # the limits that keep one drawing from exhausting this container.
    gis_prep_python: str = "/opt/m4adm/bin/python"
    gis_prep_memory_limit_mb: int = 270           # real memory (RSS) of the engine process (the service itself uses ~210 of 512 MB)
    gis_prep_address_space_limit_mb: int = 1536   # loose backstop only, see routers/gis_prep.py
    # The pipeline's own safety-net check (gis_prep.py streams the upload to
    # disk and rejects it here before ever invoking the engine subprocess).
    # Must match apps/api's GIS_PREP_MAX_UPLOAD_MB (packages/types/src/gis-
    # prep.types.ts), the single source of truth this mirrors by hand -- a
    # Python service can't import a TS constant. 8, not 30: see that
    # constant's own comment, and docs/GIS_30MB_CAPACITY_VALIDATION.md, for
    # the benchmark evidence 30 MB is not safe on this 512 MB container.
    gis_prep_max_upload_mb: int = 8
    gis_prep_timeout_s: int = 840

    # Magical converter (routers/convert.py): Filee's command-line converter
    # (MIT, github.com/KnifeLemon/Filee), built into /opt/filee by the
    # Dockerfile. Same guard rails as GIS Preparation: one file at a time, a
    # real-memory (RSS) cap, a .NET heap cap and a time limit, so a heavy file
    # fails with a clear message instead of restarting this 512 MB container.
    # Must match apps/api's CONVERT_MAX_UPLOAD_MB (packages/types/src/convert.types.ts).
    convert_cli: str = "/opt/filee/filee-cli"
    convert_max_upload_mb: int = 20
    convert_memory_limit_mb: int = 270
    convert_gc_heap_mb: int = 192
    convert_timeout_s: int = 180

    # PDF Forge (routers/pdf_tools.py): Paperbat's command-line program (MIT,
    # github.com/TargetZero1/paperbat), built into /opt/paperbat by the Dockerfile.
    # Shares the converter's one-at-a-time slot and has the same kind of real-memory
    # (RSS) cap and time limit. Must match apps/api's PDF_FORGE_MAX_UPLOAD_MB
    # (packages/types/src/convert.types.ts): the limit is for all files of one run together.
    pdf_tools_cli: str = "/opt/paperbat/paperbat"
    pdf_tools_max_upload_mb: int = 25
    pdf_tools_memory_limit_mb: int = 270
    pdf_tools_timeout_s: int = 150

    # Drawing extraction (routers/drawing_extraction.py): each page is read in its own
    # short-lived process (services/drawing_extraction_runner.py) whose memory allowance
    # is the container limit less this margin less what everything else uses at the
    # time. The container size is read from the cgroup; this value is used only when it
    # cannot be read.
    drawing_extraction_container_memory_mb: int = 512
    drawing_extraction_memory_margin_mb: int = 48
    # Other jobs (GIS preparation, converter) using at least this much when a read is
    # stopped make it a 503 "busy, try again" (apps/api retries) rather than "too big".
    drawing_extraction_busy_threshold_mb: int = 50
    # The PDF is streamed to a temporary file, never held in memory; this only bounds the disk used.
    drawing_extraction_max_pdf_mb: int = 300
    # Just under apps/api's own timeouts (30 s normal, 90 s deep OCR), so a read nobody is
    # waiting for any more is stopped instead of holding the one reading slot.
    drawing_extraction_timeout_s: int = 28
    drawing_extraction_deep_timeout_s: int = 88

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

settings = Settings()
