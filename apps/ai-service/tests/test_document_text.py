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


def test_text_typed_on_top_of_a_pdf_is_read(tmp_path):
    """A consultant's reply is often a FreeText comment box over the form, not part of the page."""
    import pikepdf

    path = tmp_path / "rfi.pdf"
    pdf = pikepdf.new()
    pdf.add_blank_page(page_size=(600, 800))
    font = pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica)
    page = pdf.pages[0]
    page.obj.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=font))
    page.obj.Contents = pdf.make_stream(b"BT /F1 12 Tf 40 700 Td (REQUEST FOR INFORMATION on the lift pit walls) Tj ET")
    appearance = pdf.make_stream(b"BT /F1 12 Tf 2 10 Td (The proposal is accepted in principle) Tj ET")
    appearance.Type, appearance.Subtype = pikepdf.Name.XObject, pikepdf.Name.Form
    appearance.BBox = [0, 0, 300, 30]
    appearance.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=font))
    note = pikepdf.Dictionary(
        Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.FreeText, Rect=[40, 400, 340, 430], F=4,
        Contents="The proposal is accepted in principle", AP=pikepdf.Dictionary(N=appearance),
    )
    page.obj.Annots = pikepdf.Array([pdf.make_indirect(note)])
    pdf.save(path)

    assert "accepted in principle" in read_text(str(path), False)["text"]
