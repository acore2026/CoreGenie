import { serverRoot } from "../paths.mts";
import path from "node:path";
import fs from "node:fs";
import mimeTypes from "mime";
import { randomUUID as v4 } from "node:crypto";
import { SystemSettings } from "../../models/systemSettings.ts";
import { normalizePath, isWithin } from "./index.ts";
const LOGO_FILENAME = "coregenie.svg";
const LOGO_FILENAME_DARK = "coregenie-dark.svg";
const LEGACY_DEFAULT_FILENAMES = [
  "anything-llm.png",
  "anything-llm-dark.png",
  "anything-llm-invert.png",
];

/**
 * Checks if the filename is the default logo filename for dark or light mode.
 * @param {string} filename - The filename to check.
 * @returns {boolean} Whether the filename is the default logo filename.
 */
function isDefaultFilename(filename: string) {
  return [
    LOGO_FILENAME,
    LOGO_FILENAME_DARK,
    ...LEGACY_DEFAULT_FILENAMES,
  ].includes(filename);
}

function validFilename(newFilename = "") {
  return !isDefaultFilename(newFilename);
}

/**
 * Shows the logo for the current theme. In dark mode, it shows the light logo
 * and vice versa.
 * @param {boolean} darkMode - Whether the logo should be for dark mode.
 * @returns {string} The filename of the logo.
 */
function getDefaultFilename(darkMode = true) {
  return darkMode ? LOGO_FILENAME : LOGO_FILENAME_DARK;
}

async function determineLogoFilepath(defaultFilename = LOGO_FILENAME) {
  const currentLogoFilename = await SystemSettings.currentLogoFilename();
  const basePath = process.env.STORAGE_DIR
    ? path.join(process.env.STORAGE_DIR, "assets")
    : path.join(serverRoot, "storage/assets");
  const defaultFilepath = path.join(basePath, defaultFilename);
  const packagedDefaultFilepath = path.join(
    serverRoot,
    "public",
    defaultFilename
  );
  const resolvedDefaultFilepath = fs.existsSync(defaultFilepath)
    ? defaultFilepath
    : packagedDefaultFilepath;

  if (currentLogoFilename && validFilename(currentLogoFilename)) {
    const customLogoPath = path.join(
      basePath,
      normalizePath(currentLogoFilename)
    );
    if (!isWithin(path.resolve(basePath), path.resolve(customLogoPath)))
      return resolvedDefaultFilepath;
    return fs.existsSync(customLogoPath)
      ? customLogoPath
      : resolvedDefaultFilepath;
  }

  return resolvedDefaultFilepath;
}

function fetchLogo(logoPath: string) {
  if (!fs.existsSync(logoPath)) {
    return {
      found: false as const,
      buffer: null,
      size: 0,
      mime: "none/none",
    };
  }

  const mime = mimeTypes.getType(logoPath);
  const buffer = fs.readFileSync(logoPath);
  return {
    found: true as const,
    buffer,
    size: buffer.length,
    mime,
  };
}

async function renameLogoFile(originalFilename: string | null = null) {
  if (!originalFilename)
    throw new Error("An uploaded logo filename is required.");
  const extname = path.extname(originalFilename) || ".png";
  const newFilename = `${v4()}${extname}`;
  const assetsDirectory = process.env.STORAGE_DIR
    ? path.join(process.env.STORAGE_DIR, "assets")
    : path.join(serverRoot, `storage/assets`);
  const originalFilepath = path.join(
    assetsDirectory,
    normalizePath(originalFilename)
  );
  if (!isWithin(path.resolve(assetsDirectory), path.resolve(originalFilepath)))
    throw new Error("Invalid file path.");

  // The output always uses a random filename.
  const outputFilepath = process.env.STORAGE_DIR
    ? path.join(process.env.STORAGE_DIR, "assets", normalizePath(newFilename))
    : path.join(serverRoot, `storage/assets`, normalizePath(newFilename));

  fs.renameSync(originalFilepath, outputFilepath);
  return newFilename;
}

async function removeCustomLogo(logoFilename = LOGO_FILENAME) {
  if (!logoFilename || !validFilename(logoFilename)) return false;
  const assetsDirectory = process.env.STORAGE_DIR
    ? path.join(process.env.STORAGE_DIR, "assets")
    : path.join(serverRoot, `storage/assets`);

  const logoPath = path.join(assetsDirectory, normalizePath(logoFilename));
  if (!isWithin(path.resolve(assetsDirectory), path.resolve(logoPath)))
    throw new Error("Invalid file path.");
  if (fs.existsSync(logoPath)) fs.unlinkSync(logoPath);
  return true;
}

export {
  fetchLogo,
  renameLogoFile,
  removeCustomLogo,
  validFilename,
  getDefaultFilename,
  determineLogoFilepath,
  isDefaultFilename,
  LOGO_FILENAME,
};
