"""Narration script for the Reality Capture walkthrough video.

Each scene is a chapter. Each step is (sentence, action_name). The sentence is
spoken while the named action runs in the recorded application, so what the
viewer hears is what they see. Terminology matches the current UI labels.
Edit the sentences here; the build script regenerates audio and subtitles.
"""

TITLE = 'Welcome to Reality Capture'
SUBTITLE = 'Product walkthrough for new M4 engineers'

CHAPTERS = [
    ('intro', 'Introduction', [
        ('Reality Capture connects site capture, drawings, BIM models and quality records in one auditable workflow.', 'projects_page'),
        ('Everything you do is recorded against a project, a drawing or a location, so the team can always see what happened, when, and who did it.', 'highlight_project_card'),
        ('This video uses a synthetic demonstration project, so no real client information is shown.', 'none'),
        ("Let's open the project.", 'open_project'),
    ]),
    ('navigation', 'Dashboard and navigation', [
        ('This is the project overview. The left sidebar is your main navigation, grouped by the kind of work you do.', 'hl_sidebar'),
        ('Under Project you will find Site drawings, Floor plans, Issues, QA/QC, RFIs and Snagging.', 'hl_project_group'),
        ('Reporting and insights holds the Progress report, Reports, Risk and the project Calendar.', 'expand_reporting'),
        ('Reality capture holds BIM models and BuildLens, and Engineering tools holds GIS preparation.', 'expand_capture_tools'),
        ('At the top of the sidebar, your name, company role and project role show what you are allowed to do. Menus and buttons that your role does not permit are hidden or disabled.', 'hl_profile'),
        ('On the overview, the quick actions let you upload a drawing or raise an issue, and the tiles summarise drawings, open items and document compliance.', 'hl_overview'),
    ]),
    ('drawings', 'Site drawings', [
        ('Open Site drawings. This is the controlled drawing register for the project.', 'open_site_drawings'),
        ('The overview tiles show how many drawings are current and authorized, how many are under review, and how many need attention.', 'hl_tiles'),
        ('Search by drawing number or title, and filter by discipline, building, level, subcontractor or status.', 'search_slab'),
        ('Only Approved and Approved for Construction drawings are valid for site use. A warning triangle means the drawing is still under review, so do not build from it.', 'hl_warning_row'),
        ('Select a drawing to open it.', 'open_drawing'),
        ('The window shows the current revision and its status. You can open the PDF, change the status, or add a revision.', 'hl_drawing_status'),
        ('When a new revision arrives, choose Add revision, drop the new PDF, enter the revision letter, and save.', 'add_revision'),
        ('The previous revision is marked Superseded and stays in the revision history for the audit trail.', 'show_history'),
        ('To load many drawings at once, use Import package. Upload a ZIP, RAR or PDF, and the system matches each drawing to the register. Nothing is approved automatically.', 'show_import'),
        ('Export to Excel downloads the register exactly as you have filtered it.', 'hl_export'),
    ]),
    ('records', 'Issues, RFIs and QA/QC', [
        ('Issues record problems found on site, such as defects, clashes and safety observations. Each issue has an owner, a priority and a deadline.', 'open_issues'),
        ('RFIs record questions to the design team and track the answer to closure.', 'open_rfis'),
        ('QA/QC holds four quality records. Non-Conformance Reports and Site Observation Reports are raised by the QA/QC team. Work and Material Inspection Requests are raised by the construction team.', 'open_qaqc'),
        ('Each record is answered by the other party, then confirmed or sent back by QA/QC, so every close-out is a two-step, auditable decision.', 'hl_qaqc_cards'),
    ]),
    ('advanced', 'Models, GIS and reports', [
        ('Under Reality capture, BIM models lists the IFC models uploaded to the project. A model is ready when it shows its element count.', 'open_bim'),
        ('Open the viewer to explore the model in three dimensions. Use the spatial tree to browse the building, and the search box to find an element.', 'open_viewer'),
        ('BuildLens captures lets you pin camera locations on a plan, and the BuildLens timeline shows how a location changes over time.', 'open_buildlens'),
        ('Under Engineering tools, GIS preparation checks DXF drawings before an ADM or DRM submission.', 'open_gis'),
        ('Every result is marked provisional. Acceptance is decided only by the official ADM or DRM quality control.', 'hl_gis_banner'),
        ('Open a finished job to see its tool status and the summary in official QC terms, and download the full package.', 'open_gis_job'),
        ('Reports shows the key figures for the project and can be exported to Excel or PDF.', 'open_reports'),
    ]),
    ('help', 'Getting help', [
        ('When you need help, open Help and training at the bottom of the sidebar.', 'open_help'),
        ('The Learning Center has this video, a recommended learning path for new engineers, and tutorials for every module.', 'hl_learning_center'),
        ('Search by feature, module, task or keyword. Each tutorial shows its level, its reading time, and whether a video covers it.', 'search_tutorials'),
        ('Open a tutorial for step-by-step instructions, screenshots, a practical example, common mistakes and troubleshooting.', 'open_tutorial'),
        ('Mark tutorials complete as you go, and use Previous and Next to move through a topic.', 'hl_tutorial_footer'),
    ]),
    ('closing', 'Closing', [
        ('That is the tour. Open Help and training in Reality Capture to follow the learning path, and watch this video again whenever you need it.', 'closing_card'),
    ]),
]


# Short on-screen captions (shown while the matching action runs). Keyed by action name.
CAPTIONS = {
    'open_project': 'Open the project',
    'hl_sidebar': 'The sidebar is grouped by type of work',
    'hl_project_group': 'Project: drawings, issues, QA/QC, RFIs',
    'expand_reporting': 'Reporting and insights',
    'expand_capture_tools': 'Reality capture and Engineering tools',
    'hl_profile': 'Your role controls what you can do',
    'hl_overview': 'Overview: quick actions and key figures',
    'open_site_drawings': 'Site drawings: the controlled register',
    'hl_tiles': 'Check current, under-review and flagged drawings',
    'search_slab': 'Search and filter the register',
    'hl_warning_row': 'Warning triangle = not valid for site use',
    'open_drawing': 'Open a drawing',
    'hl_drawing_status': 'Current revision and status',
    'add_revision': 'Add revision: drop PDF, enter letter, save',
    'show_history': 'Previous revisions are kept as Superseded',
    'show_import': 'Import package: ZIP, RAR or PDF',
    'hl_export': 'Export to Excel respects your filters',
    'open_issues': 'Issues: defects, clashes, safety items',
    'open_rfis': 'RFIs: questions to the design team',
    'open_qaqc': 'QA/QC: NCR, SOR, WIR, MIR',
    'hl_qaqc_cards': 'Raised by one party, confirmed by QA/QC',
    'open_bim': 'BIM models: IFC files',
    'open_viewer': 'The 3D viewer: tree and element search',
    'open_buildlens': 'BuildLens captures and timeline',
    'open_gis': 'GIS preparation',
    'hl_gis_banner': 'Provisional: not an ADM or DRM approval',
    'open_gis_job': 'Job report and full package',
    'open_reports': 'Reports: export to Excel or PDF',
    'open_help': 'Help and training',
    'hl_learning_center': 'Learning Center: video and learning path',
    'search_tutorials': 'Search every tutorial',
    'open_tutorial': 'Steps, screenshots, example, mistakes',
    'hl_tutorial_footer': 'Mark complete, then Previous / Next',
}
