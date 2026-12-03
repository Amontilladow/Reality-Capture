"""Task video: Run a GIS check on a DXF drawing."""
TITLE = 'How to run a GIS check'
SUBTITLE = 'Engineering tools · task video'
CLOSING = ('Read the full tutorials', 'Help and training > Engineering Tools (GIS)')
CHAPTERS = [
    ('gis', 'Run a GIS check', [
        ('This video shows how to run a preliminary GIS check on a DXF drawing.', 'projects_page'),
        ('Open the project.', 'open_project'),
        ('Open Engineering tools, then GIS preparation. Every result here is provisional. Choose Check an existing GIS drawing.', 'gis_mode'),
        ('Drop the DXF file. The page confirms when the file is detected.', 'gis_drop'),
        ('Fill in the zone, sector, plot, building, floor, and contractor, so the report can be traced to the right drawing.', 'gis_fields'),
        ('Leave the coordinate system on Unknown unless you know it. Tick the confirmations only if they are true. Strict mode makes any warning block the job.', 'gis_checks'),
        ('Select Prepare for GIS. The job appears in the table with its status.', 'gis_submit'),
        ('Open the job to read its report. Start with the tool status, then the summary in official QC terms.', 'gis_job'),
        ('Download the full package for the QC report and the processed files. Acceptance is decided only by the official ADM or DRM quality control.', 'gis_package'),
    ]),
    ('closing', 'Closing', [
        ('For the full steps and troubleshooting, open the GIS tutorials in Help and training.', 'closing_card'),
    ]),
]
CAPTIONS = {
    'open_project': 'Open the project',
    'gis_mode': 'Engineering tools > GIS preparation',
    'gis_drop': 'Drop the DXF file',
    'gis_fields': 'Zone, sector, plot, building, floor, contractor',
    'gis_checks': 'Do not guess the coordinate system',
    'gis_submit': 'Prepare for GIS',
    'gis_job': 'Read Tool status, then the QC summary',
    'gis_package': 'Download the full package (.zip)',
}
