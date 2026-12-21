const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Monorepo setup per Expo's docs (https://docs.expo.dev/guides/monorepos/):
// watch the whole workspace so changes to @engineeringos/types are picked up,
// and search both the app's own node_modules and the workspace root's so
// pnpm-hoisted transitive deps (like @babel/runtime) resolve correctly.
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
config.resolver.unstable_enableSymlinks = true;

// Single React instance. A package that does not declare `react` (expo-font, expo-sqlite, ...) would otherwise be
// resolved by Metro's hierarchical lookup to whatever copy the package manager hoisted (here pnpm's .pnpm/node_modules
// holds react 18.3.1 for the web app), giving the bundle a second React whose hook dispatcher is never set
// ("Cannot read property 'useState' of null"). Resolve react and its subpaths from this app's own copy, always.
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'react' || moduleName.startsWith('react/')) {
    return (defaultResolveRequest ?? context.resolveRequest)(
      { ...context, originModulePath: path.join(projectRoot, 'package.json') },
      moduleName,
      platform,
    );
  }
  return (defaultResolveRequest ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
