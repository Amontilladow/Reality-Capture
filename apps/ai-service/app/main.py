import hmac
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.knowledge.vector_store import init_collections
from app.llm.provider import LLMProviderError
from app.routers import convert, drawing_extraction, gis_prep, ingest, pdf_tools, reports, risk, search

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("Initialising Qdrant collections...")
    await init_collections()
    logger.info("AI Service ready")
    yield


app = FastAPI(
    title="M4OS AI Service",
    description="Knowledge layer and RAG pipeline for the Reality Capture Module",
    version="1.1.0",
    lifespan=lifespan,
)



# A failed LLM call answers 502 with the provider's own reason, not a bare
# 500, so apps/api can say "AI credit has run out" instead of "not available".
@app.exception_handler(LLMProviderError)
async def llm_provider_error_handler(_request, exc: LLMProviderError):
    return JSONResponse(status_code=502, content={"detail": str(exc)[:500]})


app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# This service has no identity/tenant checks of its own; every router trusts
# whatever company_id/project_id a caller supplies. The only thing standing
# between that and cross-tenant data access used to be network placement
# (Render private service, docker-compose internal network), and an audit
# found a real path where that placement wasn't actually enforced
# (docker-compose.prod.yml published this service's port to the host).
# This dependency makes apps/api (the only legitimate caller) prove its
# identity with a shared secret on every request, independent of network
# topology. An unset secret fails closed; every request is rejected --
# rather than silently running unauthenticated.
async def require_service_auth(x_internal_service_secret: str = Header(default="")) -> None:
    expected = settings.internal_service_secret
    if not expected or not hmac.compare_digest(x_internal_service_secret, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="unauthorized")


_auth = [Depends(require_service_auth)]

app.include_router(search.router,           prefix="/search",           tags=["search"],        dependencies=_auth)
app.include_router(reports.router,          prefix="/report",           tags=["reports"],        dependencies=_auth)
app.include_router(ingest.router,           prefix="/ingest",           tags=["ingestion"],      dependencies=_auth)
app.include_router(risk.router,             prefix="/risk",             tags=["risk"],           dependencies=_auth)
app.include_router(drawing_extraction.router, prefix="/drawings",        tags=["drawings"],       dependencies=_auth)
app.include_router(gis_prep.router,         prefix="/gis-prep",         tags=["gis-prep"],       dependencies=_auth)
app.include_router(convert.router,          prefix="/convert",          tags=["convert"],        dependencies=_auth)
app.include_router(pdf_tools.router,        prefix="/pdf",              tags=["pdf"],            dependencies=_auth)


@app.get("/health")
async def health():
    return {"status": "ok", "service": "ai-service", "version": "1.1.0"}
