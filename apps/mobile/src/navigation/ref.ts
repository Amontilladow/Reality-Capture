import { createNavigationContainerRef } from '@react-navigation/native';

// Shared so code outside a screen (a tapped push) can navigate.
export const navigationRef = createNavigationContainerRef();
