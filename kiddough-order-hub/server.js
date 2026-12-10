// Entry file for Hostinger's Git deploy, whose build settings were detected from another project and cannot be edited:
// it runs "npm run test:node" as the build (that script runs build:node) and starts "server.js".
// The real server is the bundle that build:node writes to dist/node/server.mjs.
import './dist/node/server.mjs';
