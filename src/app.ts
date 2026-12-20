import { isUnlocked } from './core/career/money';
import { loadCareer } from './career/careerStore';
import { jobById } from './levels/jobs';
import { defaultStore } from './platform/storage';

/**
 * Picks the page to show from the web address: the editor for a career job
 * (?job=), free play (?free=1, or any of the editor's own settings such as
 * ?tool= or ?example=, so older links still open it), otherwise the start page
 * (the start screen, job board, contract or yard: see career/board.ts).
 * Moving between them is an ordinary page load.
 */
const EDITOR_KEYS = ['job', 'free', 'example', 'tool', 'tab', 'phase', 'play', 'results', 'watch', 'warm', 'paused', 'panel', 's', 'zoom'];

const q = new URLSearchParams(location.search);
const wantsJob = q.has('job');
const job = jobById(q.get('job'));
if (wantsJob && (!job || !isUnlocked(loadCareer(defaultStore()), job))) {
  // Not a job, or not offered yet: show the job board instead.
  location.replace(`${location.pathname}?career=1`);
} else if (EDITOR_KEYS.some((k) => q.has(k))) void import('./game/main');
else void import('./career/board');
