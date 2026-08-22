// Expo Metro config for the npm-workspaces monorepo: watch the workspace root
// and resolve node_modules from both the app and the hoisted root.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];
// The shared package ships TypeScript source and is consumed with `import type`
// only at runtime-freedom; still, allow Metro to resolve package `exports`.
config.resolver.unstable_enablePackageExports = true;

module.exports = config;
