"""Task video: Raise and close a Non-Conformance Report."""
TITLE = 'How to raise and close an NCR'
SUBTITLE = 'QA/QC · task video'
CLOSING = ('Read the full tutorials', 'Help and training > QA/QC (NCR, SOR, WIR, MIR)')
CHAPTERS = [
    ('ncr', 'Raise and close an NCR', [
        ('This video shows the life of a Non-Conformance Report, from raising it to closing it.', 'projects_page'),
        ('Open the project.', 'open_project'),
        ('Go to QA/QC and select the NCR card. Non-Conformance Reports are raised by the QA/QC team.', 'ncr_open'),
        ('Select New NCR to open the form.', 'ncr_new'),
        ('Enter a clear subject and a description, choose the discipline and the priority, then add photos if you have them.', 'ncr_fill'),
        ('Select Create NCR. The record is created with the status Open.', 'ncr_create'),
        ('The responsible party opens the record and writes the response.', 'ncr_open_record'),
        ('They write what was done, and select Submit response.', 'ncr_respond'),
        ('The record now waits for QA/QC. QA/QC can confirm and close it, or reject it with a written reason, which reopens it for another response.', 'ncr_confirm_hl'),
        ('Here I wrote the response and the confirmation with the same test account, so the system refuses. The person who responds can never confirm their own response. A different QA/QC person must sign off, and then the record closes and shows who confirmed it, and when.', 'ncr_confirm'),
        ('Use Download PDF to save a formatted copy of the full record.', 'ncr_pdf'),
    ]),
    ('closing', 'Closing', [
        ('Work and Material Inspection Requests follow the same pattern, in the other direction. See the QA/QC tutorials in Help and training.', 'closing_card'),
    ]),
]
CAPTIONS = {
    'open_project': 'Open the project',
    'ncr_open': 'QA/QC > NCR',
    'ncr_new': 'New NCR',
    'ncr_fill': 'Subject, description, discipline, priority',
    'ncr_create': 'Create NCR: status Open',
    'ncr_open_record': 'Responder opens the record',
    'ncr_respond': 'Submit response',
    'ncr_confirm_hl': 'QA/QC: confirm, or reject with a reason',
    'ncr_confirm': 'A different person must confirm',
    'ncr_pdf': 'Download PDF',
}
