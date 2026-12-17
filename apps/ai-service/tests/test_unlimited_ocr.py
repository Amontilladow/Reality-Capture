"""Unlimited OCR fallback tier: disabled by default, never raises, runs only after earlier engines find nothing."""
import json

import httpx
import numpy as np
import pytest
from app.config import Settings
from app.services import ocr_chain, unlimited_ocr
from app.services.drawing_vision import TextRun

GRAY = np.full((90, 300), 255, dtype=np.uint8)


def _enable(monkeypatch, handler, **extra):
    cfg = Settings(unlimited_ocr_base_url='http://gpu.test/v1', unlimited_ocr_api_key='k', **extra)
    monkeypatch.setattr(unlimited_ocr, '_settings', lambda: cfg)
    monkeypatch.setattr(unlimited_ocr, '_client', lambda: httpx.Client(transport=httpx.MockTransport(handler)))


def _reply(text):
    return lambda request: httpx.Response(200, json={'choices': [{'message': {'content': text}}]})


def test_disabled_by_default_and_sends_nothing(monkeypatch):
    calls = []
    monkeypatch.setattr(unlimited_ocr, '_settings', lambda: Settings(unlimited_ocr_base_url=''))
    monkeypatch.setattr(unlimited_ocr, '_client', lambda: calls.append(1))
    assert unlimited_ocr.is_configured() is False
    assert unlimited_ocr.unlimited_ocr_cropped_image(GRAY, 0, 0) == []
    assert unlimited_ocr.unlimited_whole_page_ocr(GRAY) == ('', 0.0)
    assert calls == []


def test_sends_an_openai_style_request_with_key_model_and_image(monkeypatch):
    seen = {}

    def handler(request: httpx.Request):
        seen['url'] = str(request.url)
        seen['auth'] = request.headers['authorization']
        seen['body'] = json.loads(request.content)
        return httpx.Response(200, json={'choices': [{'message': {'content': 'DWG-001'}}]})

    _enable(monkeypatch, handler)
    unlimited_ocr.unlimited_whole_page_ocr(GRAY)
    assert seen['url'] == 'http://gpu.test/v1/chat/completions'
    assert seen['auth'] == 'Bearer k'
    assert seen['body']['model'] == 'baidu/Unlimited-OCR-2'
    parts = seen['body']['messages'][0]['content']
    assert parts[0]['image_url']['url'].startswith('data:image/png;base64,')


def test_a_region_becomes_one_run_per_line_laid_out_down_the_crop(monkeypatch):
    _enable(monkeypatch, _reply('Drawing No: ABC-101\n\nRev: B\nTitle: Plan'))
    runs = unlimited_ocr.unlimited_ocr_cropped_image(GRAY, 10, 20)
    assert [r.text for r in runs] == ['Drawing No: ABC-101', 'Rev: B', 'Title: Plan']
    assert [r.top for r in runs] == [20, 50, 80]
    assert all(r.left == 10 and r.width == 300 and r.height == 30 and r.method == 'ocr' for r in runs)


@pytest.mark.parametrize('handler', [
    lambda request: httpx.Response(500, text='boom'),
    lambda request: httpx.Response(200, json={'unexpected': True}),
    lambda request: (_ for _ in ()).throw(httpx.ConnectTimeout('slow')),
])
def test_any_failure_means_no_result_not_an_error(monkeypatch, handler):
    _enable(monkeypatch, handler)
    assert unlimited_ocr.unlimited_ocr_cropped_image(GRAY, 0, 0) == []
    assert unlimited_ocr.unlimited_whole_page_ocr(GRAY) == ('', 0.0)


def test_large_images_are_shrunk_before_sending(monkeypatch):
    seen = {}
    _enable(monkeypatch, lambda request: (seen.update(body=json.loads(request.content)), httpx.Response(200, json={'choices': [{'message': {'content': 'x'}}]}))[1], unlimited_ocr_max_edge_px=500)
    unlimited_ocr.unlimited_whole_page_ocr(np.full((3000, 4000), 255, dtype=np.uint8))
    import base64
    import io

    from PIL import Image
    url = seen['body']['messages'][0]['content'][0]['image_url']['url']
    img = Image.open(io.BytesIO(base64.b64decode(url.split(',', 1)[1])))
    assert max(img.size) == 500


def _indra(runs=None, boom=False):
    def fn(*a):
        if boom:
            raise RuntimeError('indra down')
        return runs or []
    return fn


def test_chain_uses_the_next_engine_only_when_the_earlier_one_found_nothing_or_failed(monkeypatch):
    run = TextRun(text='A', left=0, top=0, width=1, height=1, conf=90, method='ocr')
    monkeypatch.setattr(ocr_chain, 'is_configured', lambda: True)
    monkeypatch.setattr(ocr_chain, 'unlimited_ocr_cropped_image', lambda *a: [TextRun(text='U', left=0, top=0, width=1, height=1, conf=50, method='ocr')])

    monkeypatch.setattr(ocr_chain, 'indra_ocr_cropped_image', _indra([run]))
    assert ocr_chain.deep_ocr_cropped_image(GRAY, 0, 0)[0].text == 'A'          # earlier engine worked: later one not used
    monkeypatch.setattr(ocr_chain, 'indra_ocr_cropped_image', _indra([]))
    assert ocr_chain.deep_ocr_cropped_image(GRAY, 0, 0)[0].text == 'U'          # earlier engine read nothing
    monkeypatch.setattr(ocr_chain, 'indra_ocr_cropped_image', _indra(boom=True))
    assert ocr_chain.deep_ocr_cropped_image(GRAY, 0, 0)[0].text == 'U'          # earlier engine crashed


def test_chain_without_the_tier_configured_behaves_exactly_as_before(monkeypatch):
    monkeypatch.setattr(ocr_chain, 'is_configured', lambda: False)
    monkeypatch.setattr(ocr_chain, 'unlimited_ocr_cropped_image', lambda *a: pytest.fail('must not be called'))
    monkeypatch.setattr(ocr_chain, 'unlimited_whole_page_ocr', lambda *a: pytest.fail('must not be called'))
    monkeypatch.setattr(ocr_chain, 'indra_ocr_cropped_image', _indra([]))
    monkeypatch.setattr(ocr_chain, 'indra_whole_page_ocr', lambda g: ('', 0.0))
    assert ocr_chain.deep_ocr_cropped_image(GRAY, 0, 0) == []
    assert ocr_chain.deep_whole_page_ocr(GRAY) == ('', 0.0)


def test_whole_page_chain_falls_through_too(monkeypatch):
    monkeypatch.setattr(ocr_chain, 'is_configured', lambda: True)
    monkeypatch.setattr(ocr_chain, 'indra_whole_page_ocr', lambda g: ('', 0.0))
    monkeypatch.setattr(ocr_chain, 'unlimited_whole_page_ocr', lambda g: ('PAGE TEXT', 50.0))
    assert ocr_chain.deep_whole_page_ocr(GRAY) == ('PAGE TEXT', 50.0)


def test_whole_page_confidence_uses_the_0_to_1_scale_of_the_whole_page_contract(monkeypatch):
    # Indra and Tesseract whole-page results are 0-1; text runs stay 0-100.
    _enable(monkeypatch, lambda request: httpx.Response(200, json={'choices': [{'message': {'content': 'NOTE 1'}}]}))
    text, conf = unlimited_ocr.unlimited_whole_page_ocr(GRAY)
    assert text == 'NOTE 1'
    assert 0.0 <= conf <= 1.0
    runs = unlimited_ocr.unlimited_ocr_cropped_image(GRAY, 0, 0)
    assert all(r.conf == 50.0 for r in runs)
