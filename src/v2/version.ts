/**
 * The one dated Harklight API version this build speaks. Sent as the
 * Harklight-Api-Version header on every /v2 request, and as ?api_version= on
 * the live-update URL, where a browser cannot set a header.
 */
export const API_VERSION = '2026-12-11';

/**
 * The API version that keeps Seen (viewed) apart from Acknowledged: items carry
 * `acknowledged` and `seen`, and acknowledging is POST /items/{id}/acknowledge.
 */
export const SEEN_VERSION = '2026-12-12';
