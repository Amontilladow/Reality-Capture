import zipfile

from app.services.document_text_worker import read_text


def test_word_file_keeps_table_rows_on_one_line(tmp_path):
    path = tmp_path / "rfi"
    xml = ("<w:document><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Subject</w:t></w:r></w:p></w:tc>"
           "<w:tc><w:p><w:r><w:t>Slab &amp; edge</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>")
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("word/document.xml", xml)
    result = read_text(str(path), False)
    assert result["ocr_used"] is False
    assert result["text"].splitlines()[0].rstrip() == "Subject\tSlab & edge"


def _pdf(objects: list[str]) -> bytes:
    """A minimal PDF from its object bodies (object 1 is the catalogue)."""
    out, offsets = b"%PDF-1.7\n", []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
    return out + f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()


def _stream(content: str, extra: str = "") -> str:
    return f"<< {extra} /Length {len(content)} >>\nstream\n{content}\nendstream"


def test_text_typed_on_top_of_a_pdf_is_read(tmp_path):
    """A consultant's reply is often a FreeText comment box over the form, not part of the page."""
    font = "/Resources << /Font << /F1 5 0 R >> >>"
    path = tmp_path / "rfi.pdf"
    path.write_bytes(_pdf([
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] {font} /Contents 4 0 R /Annots [6 0 R] >>",
        _stream("BT /F1 12 Tf 40 700 Td (REQUEST FOR INFORMATION on the lift pit walls) Tj ET"),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        "<< /Type /Annot /Subtype /FreeText /F 4 /Rect [40 400 340 430] /AP << /N 7 0 R >> >>",
        _stream("BT /F1 12 Tf 2 10 Td (The proposal is accepted in principle) Tj ET",
                f"/Type /XObject /Subtype /Form /BBox [0 0 300 30] {font}"),
    ]))
    assert "accepted in principle" in read_text(str(path), False)["text"]
