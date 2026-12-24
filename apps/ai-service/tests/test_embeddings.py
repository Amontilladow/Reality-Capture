"""The ONNX embeddings (app/knowledge/embeddings.py).

The pooling and normalisation are checked against a fake model everywhere. The real
model needs a download from Hugging Face: on CI it must work (and the vectors are
compared with the sentence-transformers + PyTorch pipeline this replaced, installed only
by requirements-dev.txt); on a machine without access those tests are skipped.
"""
from __future__ import annotations

import os
import subprocess
import sys
import warnings

import numpy as np
import pytest

from app.knowledge import embeddings
from app.knowledge.embeddings import EMBEDDING_DIMENSIONS, OnnxSentenceEmbedder, model_repo

ON_CI = os.environ.get("CI") == "true"
SENTENCES = [
    "Sleeve clash between the chilled water pipe and the level 3 beam.",
    "Rebar shop drawing for the raft foundation, revision C.",
    "short",
    "تأخير في تسليم المخططات المعتمدة",  # Arabic text is tokenized as well
    "word " * 400,  # longer than the 256-token limit: truncated the same way
]


class FakeEncoding:
    def __init__(self, ids, mask):
        self.ids, self.attention_mask, self.type_ids = ids, mask, [0] * len(ids)


class FakeTokenizer:
    def encode_batch(self, texts):
        return [FakeEncoding([1, 2, 0], [1, 1, 0]) for _ in texts]


class FakeSession:
    def __init__(self, hidden):
        self.hidden = hidden
        self.fed: dict = {}

    def run(self, _outputs, feeds):
        self.fed = feeds
        return [np.repeat(self.hidden[None], len(feeds["input_ids"]), axis=0)]


def fake_embedder(hidden: np.ndarray, input_names=("input_ids", "attention_mask")) -> OnnxSentenceEmbedder:
    embedder = OnnxSentenceEmbedder.__new__(OnnxSentenceEmbedder)
    embedder.tokenizer = FakeTokenizer()  # type: ignore[assignment]
    embedder.session = FakeSession(hidden)  # type: ignore[assignment]
    embedder.input_names = set(input_names)
    return embedder


def test_mean_pools_over_real_tokens_only_and_normalizes():
    hidden = np.array([[3.0, 0.0], [1.0, 0.0], [100.0, 100.0]], dtype=np.float32)  # the 3rd token is padding
    [vector] = fake_embedder(hidden).encode(["anything"])
    assert vector == pytest.approx([1.0, 0.0])  # mean of the first two rows, unit length


def test_feeds_only_the_inputs_the_model_declares():
    embedder = fake_embedder(np.ones((3, 2), dtype=np.float32))
    embedder.encode(["a"])
    assert set(embedder.session.fed) == {"input_ids", "attention_mask"}  # type: ignore[attr-defined]


def test_batches_and_an_empty_list():
    embedder = fake_embedder(np.ones((3, 2), dtype=np.float32))
    assert embedder.encode(["a"] * 70, batch_size=32).shape == (70, 2)
    assert embedder.encode([]).shape == (0, EMBEDDING_DIMENSIONS)


def test_blank_text_is_a_zero_vector_without_loading_the_model(monkeypatch):
    monkeypatch.setattr(embeddings, "_get_model", lambda: pytest.fail("the model was loaded"))
    assert embeddings.embed("   ") == [0.0] * EMBEDDING_DIMENSIONS


def test_short_model_names_resolve_to_sentence_transformers_repo():
    assert model_repo("all-MiniLM-L6-v2") == "sentence-transformers/all-MiniLM-L6-v2"
    assert model_repo("org/model") == "org/model"


@pytest.fixture(scope="module")
def real_embedder() -> OnnxSentenceEmbedder:
    try:
        return OnnxSentenceEmbedder(model_repo("all-MiniLM-L6-v2"))
    except Exception as err:
        if ON_CI:
            raise
        pytest.skip(f"the embedding model could not be downloaded here: {err}")


def test_real_model_gives_unit_vectors_of_the_stored_size(real_embedder):
    vectors = real_embedder.encode(SENTENCES)
    assert vectors.shape == (len(SENTENCES), EMBEDDING_DIMENSIONS)
    assert np.linalg.norm(vectors, axis=1) == pytest.approx(np.ones(len(SENTENCES)), abs=1e-5)


def test_real_model_matches_the_sentence_transformers_vectors_already_stored(real_embedder):
    sentence_transformers = pytest.importorskip("sentence_transformers")
    reference = sentence_transformers.SentenceTransformer("all-MiniLM-L6-v2").encode(SENTENCES, normalize_embeddings=True)
    ours = real_embedder.encode(SENTENCES)
    cosine = np.sum(ours * reference, axis=1)
    assert cosine.min() > 0.9999, cosine


def _rss_of_fresh_process(code: str) -> int:
    """VmRSS in MB of a fresh Python process that runs `code`, so this suite's own imports do not count."""
    code += "\nprint([int(l.split()[1]) // 1024 for l in open('/proc/self/status') if l.startswith('VmRSS')][0])\n"
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True,
                         cwd=os.path.dirname(os.path.dirname(__file__)))
    return int(out.stdout.strip().splitlines()[-1])


ONNX_PROCESS = (
    "from app.knowledge.embeddings import OnnxSentenceEmbedder, model_repo\n"
    "e = OnnxSentenceEmbedder(model_repo('all-MiniLM-L6-v2')); e.encode(['warm up'] * 32)"
)
TORCH_PROCESS = (
    "from sentence_transformers import SentenceTransformer\n"
    "m = SentenceTransformer('all-MiniLM-L6-v2'); m.encode(['warm up'] * 32, normalize_embeddings=True)"
)


def test_real_model_needs_far_less_memory_than_the_pytorch_pipeline_it_replaced(real_embedder):
    onnx_mb = _rss_of_fresh_process(ONNX_PROCESS)
    try:
        import sentence_transformers  # noqa: F401
    except ImportError:
        assert onnx_mb < 260, f"embedding model process uses {onnx_mb} MB"
        return
    torch_mb = _rss_of_fresh_process(TORCH_PROCESS)
    # Shown in the run's warnings summary, so the measured figures are on record.
    warnings.warn(f"embedding model memory: ONNX Runtime {onnx_mb} MB, PyTorch + sentence-transformers {torch_mb} MB")
    assert onnx_mb < torch_mb - 100, f"ONNX Runtime {onnx_mb} MB vs PyTorch + sentence-transformers {torch_mb} MB"
