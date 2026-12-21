// Worker side of dxf-viewer's loading pipeline: parsing and scene preparation
// run here so a large drawing never blocks the page.
import { DxfViewer } from 'dxf-viewer';

DxfViewer.SetupWorker();
