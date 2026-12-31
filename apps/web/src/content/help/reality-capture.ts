import type { HelpArticle } from './types';

// "Reality capture" sidebar group: BIM models, BuildLens captures,
// BuildLens timeline. Verified against BimModelsPage, BimViewerPage,
// BimModelUploadModal, CapturesPage, BuildLensPage and the running app at
// commit 76602ba. The BIM upload and viewer steps were run end to end with a
// sample IFC model. The BuildLens captures and timeline articles cover what
// the pages themselves state; deeper workflows are not documented here until
// each step has been run.

export const realityCaptureArticles: HelpArticle[] = [
  {
    slug: 'uploading-a-bim-model',
    category: 'reality-capture',
    title: 'Uploading an IFC model',
    summary: 'Add an IFC model to the project and wait for it to be processed.',
    difficulty: 'intermediate',
    videoChapter: 'advanced',
    keywords: ['bim', 'ifc', 'upload model', 'processing', 'ready'],
    whatItDoes: 'Uploading an IFC file creates a BIM model in the project. A background service converts it for viewing; when finished the model shows "Ready" and the number of elements.',
    requiredPermissions: 'Uploading a model needs the manage_project_records permission. Anyone on the project can view models.',
    prerequisites: ['An .ifc file. Only the IFC format is accepted for upload. Other BIM formats such as RVT or NWD are not processed.'],
    screenshots: [{ file: 'bim-list.jpg', alt: 'BIM Models list showing a Ready model', caption: 'Project > Reality capture > BIM models after the upload has been processed.' }],
    steps: [
      'Open the project and select "Reality Capture" (shown as "Site capture" on some accounts), then the BIM Models tab.',
      'Select "Upload IFC model".',
      'Drop the .ifc file in the dialog (or select it to browse). The file is listed as "queued".',
      'Select "Upload".',
      'Wait for processing. The model card changes to "Ready" and shows its element count, with "Open viewer" and "Delete" actions.',
    ],
    commonMistakes: ['Uploading a Revit (.rvt) or Navisworks (.nwd) file. Export an IFC from your authoring tool first.'],
    troubleshootingSteps: [{ problem: 'The model does not reach "Ready".', fix: 'Wait a few minutes for large files. If it still has not finished, ask your administrator to check the IFC processing service.' }],
    relatedSlugs: ['using-the-bim-viewer'],
  },
  {
    slug: 'using-the-bim-viewer',
    category: 'reality-capture',
    title: 'Using the BIM viewer',
    summary: 'Open a model, move around it, find an element and read its details.',
    difficulty: 'intermediate',
    videoChapter: 'advanced',
    keywords: ['bim viewer', 'spatial tree', 'all elements', 'fit to model', 'search elements', 'progress overlay'],
    whatItDoes: 'The viewer shows the model in 3D with a left panel (Spatial tree, All elements, Progress), a search box, "Fit to model", "Show progress overlay" and a light/dark toggle. Selecting an element shows its details in the right panel.',
    screenshots: [{ file: 'bim-viewer.jpg', alt: 'The BIM viewer showing a house model and the Spatial tree', caption: 'The viewer with the Spatial tree open.' }],
    steps: [
      'On the BIM models page, select "Open viewer" on a Ready model.',
      'Move around the model with the mouse. Select "Fit to model" to bring the whole model back into view.',
      'Use the "Spatial tree" tab to browse Site, Building and Building storey, or the "All elements" tab for a flat list.',
      'Type in "Search elements…" to find an element by name.',
      'Select an element in the 3D view or in the list. Its details appear on the right.',
      'Select "Back to models" to leave.',
    ],
    commonMistakes: ['Expecting thin pipes and conduits to look perfect. Very thin elements can render flat; this is a known limitation of the viewer library.'],
    troubleshootingSteps: [{ problem: 'The viewer stays black or shows "Failed to fetch".', fix: 'Reload the page and check your internet connection. The viewer loads part of its 3D engine from the internet, so it needs a connection that allows it.' }],
    relatedSlugs: ['uploading-a-bim-model'],
  },
  {
    slug: 'buildlens-captures-overview',
    category: 'reality-capture',
    title: 'BuildLens captures: pinning camera locations on a plan',
    summary: 'Upload a floor plan, pin camera locations and attach photos, video or 360° images.',
    difficulty: 'intermediate',
    keywords: ['buildlens captures', 'camera location', '360', 'photo', 'video', 'plan pins'],
    whatItDoes: 'The Captures page is the plan-and-pin tool. You upload a floor plan PDF, open it, choose "Assign camera location" to drop a camera point, and then attach photos, video or 360° images to that pin.',
    steps: [
      'Open the project and select "Reality Capture" (shown as "Site capture" on some accounts), then the Captures tab. If you see "Library" and "Camera map", choose "Camera map".',
      'Select "Upload plan" and add the floor plan PDF.',
      'Open the plan and select "Assign camera location" to place a camera point.',
      'Open the pin and attach photos, video or 360° images.',
    ],
    relatedSlugs: ['buildlens-timeline-overview'],
  },
  {
    slug: 'buildlens-timeline-overview',
    category: 'reality-capture',
    title: 'BuildLens timeline: seeing a location change over time',
    summary: 'Play back the captures of one camera location from oldest to newest.',
    difficulty: 'beginner',
    keywords: ['buildlens timeline', 'time lapse', 'progress over time', 'compare captures'],
    whatItDoes: 'The BuildLens timeline groups captures by camera location so you can see how a location evolves. A location appears only after a 360° photo, photo or video has been uploaded to it.',
    steps: [
      'Open the project and select "Reality Capture" (shown as "Site capture" on some accounts), then the Timeline tab.',
      'Select "+ Pin a camera location" if the location does not exist yet, or open a location that already has captures.',
      'Upload a 360° photo, photo or video to a location to build its timeline.',
    ],
    relatedSlugs: ['buildlens-captures-overview'],
  },
];
