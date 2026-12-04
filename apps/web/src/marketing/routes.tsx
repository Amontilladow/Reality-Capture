import type { ComponentType } from 'react';
import PublicLandingPage from '../pages/PublicLandingPage';
import ProductPage from '../pages/marketing/ProductPage';
import DrawingManagementPage from '../pages/marketing/DrawingManagementPage';
import BimCoordinationPage from '../pages/marketing/BimCoordinationPage';
import ConstructionProjectManagementPage from '../pages/marketing/ConstructionProjectManagementPage';
import ResourcesPage from '../pages/marketing/ResourcesPage';
import EngineeringOperationsPlatformArticle from '../pages/marketing/EngineeringOperationsPlatformArticle';
import RealityCapturePage from '../pages/marketing/RealityCapturePage';
import AboutPage from '../pages/marketing/AboutPage';

// Maps each registry path to its React component. Used by the build-time
// prerenderer and (for /product, /about) by App.tsx.
export const MARKETING_COMPONENTS: Record<string, ComponentType> = {
  '/': PublicLandingPage,
  '/product': ProductPage,
  '/product/reality-capture': RealityCapturePage,
  '/resources': ResourcesPage,
  '/resources/what-is-an-engineering-operations-platform': EngineeringOperationsPlatformArticle,
  '/product/drawing-management': DrawingManagementPage,
  '/product/bim-coordination': BimCoordinationPage,
  '/product/construction-project-management': ConstructionProjectManagementPage,
  '/about': AboutPage,
};
