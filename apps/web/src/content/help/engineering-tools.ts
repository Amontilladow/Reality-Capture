import type { HelpArticle } from './types';

// "Engineering tools" > GIS preparation. Verified against GisPrepPage.tsx,
// modules/gis-prep and apps/adm-gis-prep, and by running a job in the
// application with a synthetic DXF (a deliberately faulty file, status
// "Blocked", 22 errors / 1 warning / 4 decisions).

export const engineeringToolsArticles: HelpArticle[] = [
  {
    slug: 'understanding-gis-preparation',
    category: 'engineering-tools',
    title: 'Understanding GIS preparation',
    summary: 'Prepare DXF drawings for ADM / DRM GIS submission and run preliminary checks. Results are provisional.',
    difficulty: 'intermediate',
    videoChapter: 'advanced',
    keywords: ['gis', 'adm', 'drm', 'bdms', 'dxf', 'sdd', 'qc report'],
    whatItDoes:
      'GIS preparation takes a DXF drawing and either converts an architectural floor plan into a draft DRM BDMS submission, or checks an existing GIS drawing. It produces a package containing a QC report.',
    whenToUse: 'Before you submit a drawing to ADM or DRM, to find problems early.',
    requiredPermissions: 'Any project member can open the page.',
    prerequisites: ['A DXF file of up to 8 MB (the page accepts DXF; DWG must be saved as DXF first).', 'The zone name, sector, plot, building, floor and contractor details for the submission.'],
    screenshots: [{ file: 'gis-job.jpg', alt: 'GIS preparation page with a Blocked job in the jobs table', caption: 'A completed job listed in the jobs table with its Blocked status.' }],
    howToTrackProgress:
      'Every result carries a clear notice: "PROVISIONAL: NOT ADM-VALIDATED". The checks are preliminary only. Acceptance is decided by the official ADM/DRM QC tool and review. The original drawing is stored unchanged; every change and open decision is listed in the job report.',
    commonMistakes: ['Treating a clean result as an approval. It is not: only the official ADM/DRM QC decides.', 'Guessing the coordinate system. Leave it as "Unknown (do not guess)" unless you know it.'],
    relatedSlugs: ['running-a-gis-check'],
  },
  {
    slug: 'running-a-gis-check',
    category: 'engineering-tools',
    title: 'Running a GIS check on a DXF drawing',
    summary: 'Upload a DXF, choose the profile, run the job and read the QC report.',
    difficulty: 'intermediate',
    videoChapter: 'advanced',
    keywords: ['gis job', 'prepare for gis', 'blocked', 'strict mode', 'control points', 'qc report', 'download package'],
    whatItDoes: 'A job checks one DXF against a profile ("DRM BDMS 4.1 building floor" or "ADM SDD planning v1.18.2") and lists errors, warnings and open decisions.',
    screenshots: [{ file: 'gis-detail.jpg', alt: 'A GIS job report with the QC summary in official QC terms', caption: 'The job report: tool status, downloadable package and the summary in official QC terms.' }],
    steps: [
      'Open the project, expand "Engineering tools" and select "GIS preparation".',
      'Under "New job", choose "Check an existing GIS drawing" (or "Convert architectural floor plan → DRM BDMS draft" for a floor plan).',
      'Drop the DXF file. The page confirms "DXF detected."',
      'Choose the profile and fill in Zone name, Sector, Plot, Building, Floor and Contractor.',
      'Leave "Source coordinate system" on "Unknown (do not guess)" unless you know it. Tick "I confirm the coordinate system" and "Units confirmed (metres)" only if they are true. Use "Strict mode" if any warning or open decision should block the job.',
      'Select "Prepare for GIS". The job appears in the table with a status.',
      'Select the job to open its report. Read "Tool status", then the "Summary in official QC terms", and select "Download full package (.zip)" to get the QC report and the processed files.',
    ],
    afterSubmission: 'The report lists each problem against its feature class, for example "Unclosed Polygon Found" on Plot. Fix the source drawing and run the job again.',
    commonMistakes: ['Ticking the confirmation boxes without checking the drawing units.', 'Submitting to ADM/DRM on the basis of this report alone.'],
    troubleshootingSteps: [
      { problem: 'The job is "Blocked".', likelyCause: 'The drawing has errors, or strict mode is on and a warning or open decision exists.', fix: 'Open the report, fix the listed errors in the CAD drawing, save as DXF and run the job again.' },
      { problem: 'The file is refused.', fix: 'The limit is 8 MB as DXF. Purge unused layers and blocks, then save again.' },
    ],
    relatedSlugs: ['understanding-gis-preparation'],
  },
];
