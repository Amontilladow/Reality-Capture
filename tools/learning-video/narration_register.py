"""Task video: Register a drawing in the Site Drawing Hub."""
TITLE = 'How to register a drawing'
SUBTITLE = 'Site Drawing Hub · task video'
CLOSING = ('Read the full tutorial', 'Help and training > Site Drawing Hub > Registering a single drawing')
CHAPTERS = [
    ('register', 'Register a drawing', [
        ('In this video you will register a new drawing in the Site Drawing Hub. It takes about one minute.', 'projects_page'),
        ('Open the project.', 'open_project'),
        ('Go to Site drawings, and select Register a drawing, at the top right.', 'reg_open'),
        ('Drop the drawing PDF into the window. The file uploads straight away, and the system tries to read the title block. If it cannot, you will see a message, and you fill in the fields yourself.', 'reg_drop'),
        ('Always check the three required fields: the drawing number, the revision, and the title. Drawing numbers must be unique in a project.', 'reg_fields'),
        ('Then complete the optional fields, such as discipline, building, floor, and issue date.', 'reg_optional'),
        ('New drawings start as Under Review. Do not choose an approved status unless you hold the approval.', 'reg_status'),
        ('Select Register drawing. The drawing appears in the register, and it is not valid for site use until it is approved.', 'reg_submit'),
    ]),
    ('closing', 'Closing', [
        ('For the full steps, mistakes to avoid, and troubleshooting, open the tutorial in Help and training.', 'closing_card'),
    ]),
]
CAPTIONS = {
    'open_project': 'Open the project',
    'reg_open': 'Site drawings > Register a drawing',
    'reg_drop': 'Drop the PDF: the file uploads at once',
    'reg_fields': 'Check number, revision and title',
    'reg_optional': 'Optional: discipline, level, issue date',
    'reg_status': 'Start as Under Review',
    'reg_submit': 'Register drawing',
}
