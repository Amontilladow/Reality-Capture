"""Sentence embeddings for search and ingestion: all-MiniLM-L6-v2 on ONNX Runtime.

The same model and the same steps sentence-transformers used here before (truncate to
256 tokens, mean-pool the last hidden state over the attention mask, L2-normalize), so
vectors already stored in Qdrant stay comparable (tests/test_embeddings.py checks the
two against each other). It runs on ONNX Runtime instead of PyTorch because PyTorch and
sentence-transformers held about 260 MB of this 512 MB container from the first search
on (Dec 24: 143 MB before, 403 MB after), which left too little room for anything else;
ONNX Runtime is already here for the deep-OCR tier (indra-ocr).
"""
import asyncio
import logging
from functools import lru_cache
from typing import Any

import numpy as np

from app.config import settings

logger = logging.getLogger(__name__)

# sentence-transformers' max_seq_length for all-MiniLM-L6-v2 (its sentence_bert_config.json).
MAX_SEQ_LENGTH = 256
EMBEDDING_DIMENSIONS = 384
MODEL_FILES = ("onnx/model.onnx", "tokenizer.json")


def model_repo(name: str) -> str:
    """sentence-transformers' short model names live under its own Hugging Face organisation."""
    return name if "/" in name else f"sentence-transformers/{name}"


def _model_file(repo: str, filename: str) -> str:
    """The file from the local cache (the Dockerfile downloads it at build time), else downloaded."""
    from huggingface_hub import hf_hub_download, try_to_load_from_cache

    cached = try_to_load_from_cache(repo, filename)
    if isinstance(cached, str):
        return cached
    return hf_hub_download(repo, filename)


def _return_freed_memory() -> None:
    """Hands memory freed inside this process back to the system (glibc keeps it otherwise)."""
    try:
        import ctypes

        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except (OSError, AttributeError):
        pass


class OnnxSentenceEmbedder:
    def __init__(self, repo: str) -> None:
        import onnxruntime as ort
        from tokenizers import Tokenizer

        model_path, tokenizer_path = (_model_file(repo, f) for f in MODEL_FILES)
        self.tokenizer = Tokenizer.from_file(tokenizer_path)
        self.tokenizer.enable_truncation(MAX_SEQ_LENGTH)
        self.tokenizer.enable_padding()

        options = ort.SessionOptions()
        # The container has half a CPU; and without the arena, memory used by one batch is
        # given back instead of being kept for the next.
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        # Pre-packing keeps a second, re-laid-out copy of every weight matrix; this model is
        # small enough that the speed it buys is not worth that memory here.
        options.add_session_config_entry("session.disable_prepacking", "1")
        self.session = ort.InferenceSession(model_path, options, providers=["CPUExecutionProvider"])
        _return_freed_memory()  # the parsed model file is freed once the session holds the weights
        self.input_names = {i.name for i in self.session.get_inputs()}

    def encode(self, texts: list[str], batch_size: int = 32) -> np.ndarray:
        batches = [self._encode_batch(texts[i:i + batch_size]) for i in range(0, len(texts), batch_size)]
        if not batches:
            return np.zeros((0, EMBEDDING_DIMENSIONS), dtype=np.float32)
        return np.concatenate(batches)

    def _encode_batch(self, texts: list[str]) -> np.ndarray:
        encodings = self.tokenizer.encode_batch(texts)
        inputs: dict[str, Any] = {
            "input_ids": np.array([e.ids for e in encodings], dtype=np.int64),
            "attention_mask": np.array([e.attention_mask for e in encodings], dtype=np.int64),
            "token_type_ids": np.array([e.type_ids for e in encodings], dtype=np.int64),
        }
        hidden = self.session.run(None, {k: v for k, v in inputs.items() if k in self.input_names})[0]
        mask = inputs["attention_mask"][..., None].astype(np.float32)
        pooled = (hidden * mask).sum(axis=1) / np.clip(mask.sum(axis=1), 1e-9, None)
        norms = np.clip(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12, None)
        return np.asarray(pooled / norms, dtype=np.float32)


@lru_cache(maxsize=1)
def _get_model() -> OnnxSentenceEmbedder:
    logger.info("Loading embedding model: %s", settings.embedding_model)
    return OnnxSentenceEmbedder(model_repo(settings.embedding_model))


def embed(text: str) -> list:
    if not text or not text.strip():
        return [0.0] * EMBEDDING_DIMENSIONS
    return _get_model().encode([text])[0].tolist()


def embed_batch(texts: list) -> list:
    return _get_model().encode(list(texts), batch_size=32).tolist()


# Model inference is CPU-bound; async callers use these so it runs off the event loop.
async def aembed(text: str) -> list:
    return await asyncio.to_thread(embed, text)


async def aembed_batch(texts: list) -> list:
    return await asyncio.to_thread(embed_batch, texts)
