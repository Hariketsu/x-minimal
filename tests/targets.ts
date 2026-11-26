// Which public profile and post the tests open. PROFILE is @NASA unless set; STATUS (one post) has no
// default and must be set. Set them in the environment, or put them in .auth/targets.json
// ({"profile":"handle","status":"handle/status/123…"}; .auth/ is gitignored).
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const file = resolve(import.meta.dir, '../.auth/targets.json');
const saved = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { profile?: string; status?: string; follower?: string; quiet?: string; photos?: string; community?: string }) : {};
export const PROFILE = process.env.PROFILE ?? saved.profile ?? 'NASA';
// Optional: a profile that follows the signed-in account, and a small account
// whose posts have no counts yet (their verbs float into the name row).
export const FOLLOWER = process.env.FOLLOWER ?? saved.follower ?? '';
export const QUIET = process.env.QUIET ?? saved.quiet ?? '';
// Optional: a post with a strip of many photos ("handle/status/123…") for the photo viewer, and a
// community's numeric id for its pages. Left unset, those pages are skipped.
export const PHOTOS = process.env.PHOTOS ?? saved.photos ?? '';
export const COMMUNITY = process.env.COMMUNITY ?? saved.community ?? '';
export const STATUS = process.env.STATUS ?? saved.status ?? '';
if (!STATUS) throw new Error('Set STATUS (or "status" in .auth/targets.json) to one post to open, e.g. STATUS=NASA/status/123');
