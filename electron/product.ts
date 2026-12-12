/** User-visible product name. The npm package name stays unchanged. */
export const PRODUCT_NAME = "NOVA Desktop IDE";

/**
 * Folder name used by builds that called `app.setName` with the previous product name.
 * Profiles, SQLite and installer-local models live in this directory on existing machines.
 */
export const LEGACY_PRODUCT_NAME = "Local Agent Command Center";

/**
 * Stable Windows installer identity. A new appId would register a second app and
 * leave the existing profile behind. Display name and user-data selection are separate.
 */
export const APP_ID = "com.local.commandcenter";
