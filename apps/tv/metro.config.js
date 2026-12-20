// Expo's default Metro config, plus the repository's shared/ folder: logic the
// web UI and this app both use (room mode's state, for one) lives there, outside
// this app's own folder, where Metro would otherwise not look.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, "../../shared")];

module.exports = config;
