import type { ComponentType } from 'react';
import PublicLandingPage from '../pages/PublicLandingPage';
import ProductPage from '../pages/marketing/ProductPage';
import RealityCapturePage from '../pages/marketing/RealityCapturePage';
import AboutPage from '../pages/marketing/AboutPage';

// Maps each registry path to its React component. Used by the build-time
// prerenderer and (for /product, /about) by App.tsx.
export const MARKETING_COMPONENTS: Record<string, ComponentType> = {
  '/': PublicLandingPage,
  '/product': ProductPage,
  '/product/reality-capture': RealityCapturePage,
  '/about': AboutPage,
};
