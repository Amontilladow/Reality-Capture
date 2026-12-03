"""Task video: Import a drawing package and review the queue."""
TITLE = 'How to import a drawing package'
SUBTITLE = 'Site Drawing Hub · task video'
CLOSING = ('Read the full tutorials', 'Help and training > Site Drawing Hub')
CHAPTERS = [
    ('import', 'Import a drawing package', [
        ('This video shows how to load many drawings at once, using a package from your document system.', 'projects_page'),
        ('Open the project.', 'open_project'),
        ('Go to Site drawings and select Import package.', 'imp_open'),
        ('Choose the source system, then drop the ZIP, RAR, or PDF file. Packages up to five hundred megabytes are accepted.', 'imp_drop'),
        ('Select Start import. The system matches every drawing against the existing register.', 'imp_start'),
        ('The batch shows how many PDFs were found, how many are new, how many are new revisions, and how many were skipped as duplicates.', 'imp_batch'),
        ('Drawings the system is not sure about wait in the Review Queue. Nothing is approved automatically.', 'imp_queue'),
        ('For each one, check the drawing number, the title, and the revision against the title block. Then write your review notes, which are required.', 'imp_fill'),
        ('Select Confirm. The drawing leaves the queue, and joins the register as Under Review.', 'imp_confirm'),
    ]),
    ('closing', 'Closing', [
        ('Duplicates are skipped, and superseded revisions stay in the history. See the Site Drawing Hub tutorials in Help and training for more.', 'closing_card'),
    ]),
]
CAPTIONS = {
    'open_project': 'Open the project',
    'imp_open': 'Site drawings > Import package',
    'imp_drop': 'Source system, then drop the package',
    'imp_start': 'Start import',
    'imp_batch': 'New, revisions and duplicates are counted',
    'imp_queue': 'Review Queue: nothing is auto-approved',
    'imp_fill': 'Check number, title, revision; add notes',
    'imp_confirm': 'Confirm: the drawing joins the register',
}
