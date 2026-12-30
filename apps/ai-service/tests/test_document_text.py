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
