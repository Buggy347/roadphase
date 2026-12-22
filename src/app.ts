import { offerOf } from './core/career/money';
import { hasCareer, loadCareer } from './career/careerStore';
import { defaultStore } from './platform/storage';

/**
 * Picks the page to show from the web address: the editor for a contract you have
 * taken (?job=), free play (?free=1, or any of the editor's own settings such as
 * ?tool= or ?example=, so older links still open it), otherwise the start page
 * (the start screen, job board, contract or yard: see career/board.ts).
 * Moving between them is an ordinary page load.
 */
const EDITOR_KEYS = ['job', 'free', 'level', 'example', 'tool', 'tab', 'phase', 'play', 'results', 'watch', 'warm', 'paused', 'panel', 's', 'zoom'];

const q = new URLSearchParams(location.search);
const jobId = q.get('job');
const storage = defaultStore();
const offer = jobId !== null && hasCareer(storage) ? offerOf(loadCareer(storage), jobId) : undefined;
if (jobId !== null && !offer?.taken) {
  // Not taken yet: show the contract. Not on the job board (any more): show the board.
  location.replace(`${location.pathname}?${offer ? `contract=${encodeURIComponent(offer.id)}` : 'career=1'}`);
} else if (EDITOR_KEYS.some((k) => q.has(k))) void import('./game/main');
else void import('./career/board');
