import type { ComponentType } from 'react';
import PublicLandingPage from '../pages/PublicLandingPage';
import ProductPage from './pages/ProductPage';
import DrawingManagementPage from './pages/DrawingManagementPage';
import BimCoordinationPage from './pages/BimCoordinationPage';
import ConstructionProjectManagementPage from './pages/ConstructionProjectManagementPage';
import ResourcesPage from './pages/ResourcesPage';
import EngineeringOperationsPlatformArticle from './pages/EngineeringOperationsPlatformArticle';
import RealityCapturePage from './pages/RealityCapturePage';
import AboutPage from './pages/AboutPage';
import StatusPage from './pages/StatusPage';
import DemoPage from './pages/DemoPage';
import DevelopersPage from './pages/DevelopersPage';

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
  '/demo': DemoPage,
  '/developers': DevelopersPage,
  '/status': StatusPage,
  '/about': AboutPage,
};
