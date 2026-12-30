export type VersionHistorySection = {
  title: string;
  bullets: string[];
};

export type VersionHistoryEntry = {
  version: string;
  popupHighlights: string[];
  sections: VersionHistorySection[];
};

export function normalizeVersion(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.replace(/^[vV]/, '');
}

export function formatDisplayVersion(value: string | null | undefined): string | null {
  const normalized = normalizeVersion(value);
  if (!normalized) return null;
  return normalized
    .replace(/-beta-(\d+)\b/i, ' beta $1')
    .replace(/-beta\b/i, ' beta');
}

export function splitVersionHistoryLabel(
  value: string,
): { feature: string; detail: string } | null {
  const idx = value.indexOf(':');
  if (idx <= 0 || idx > 40) return null;
  const feature = value.slice(0, idx).trim();
  const detail = value.slice(idx + 1).trim();
  if (!feature || !detail) return null;
  return { feature, detail };
}

export const VERSION_HISTORY_ENTRIES: VersionHistoryEntry[] = [
  {
    version: '1.7.11-beta-3',
    popupHighlights: [
      'Titles fixed: Arabic and other non-Latin titles are readable and match correctly, and titles made only of digits, like "1917", keep their name.',
      "Friends Home: keep shared users' rows off Friends Home, or stop pinning rows for chosen users.",
      'Collection Library View: choose whether collections, the titles inside them, or both appear in your Plex libraries.',
      'Large Files: set your own minimum and maximum replacement size for movies and episodes.',
      'Keenable Search: a new optional web search provider. Google discontinues its search API on 1 January 2027.',
      'Safer cleanup: duplicate cleanup no longer deletes files that Radarr or Sonarr is still moving.',
    ],
    sections: [
      {
        title: 'Titles',
        bullets: [
          'Arabic, Chinese, Japanese and other non-Latin titles no longer show as codes such as &#1608;&#1606;, and they match the right items in Radarr, Sonarr and recommendations.',
          'Plex user names saved as codes by older versions are repaired the next time that user is processed, and their existing collections are reused.',
          'Films and shows whose title is only digits, such as "1917" or "24", no longer show an ID number instead, and collections such as "300" are no longer skipped.',
        ],
      },
      {
        title: 'Friends Home',
        bullets: [
          "Plex shows one Friends Home to all friends, so every friend sees everyone's rows. In Command Center you can now keep shared users' rows off it, or stop pinning rows for chosen users.",
          'The change applies to existing rows without recreating collections. Unpinned collections stay in the library, and the default is unchanged.',
        ],
      },
      {
        title: 'Collection Library View',
        bullets: [
          "A new Command Center card sets whether Immaculaterr's collections, the titles inside them, or both appear in your Plex libraries. The default keeps the Plex library setting.",
          'It applies to everyone using the library, updates existing collections without recreating them, and leaves your own collections alone.',
        ],
      },
      {
        title: 'Large Files',
        bullets: [
          'Set a minimum and maximum replacement size for movies and episodes, in the Large Files tab or the Prune Wizard. The defaults stay at 10 GB for movies and 3 GB for episodes, with no minimum.',
          'With a minimum set, a file is only deleted after Radarr or Sonarr finds a release inside your limits. Otherwise it is left alone and reported as skipped.',
        ],
      },
      {
        title: 'Web search',
        bullets: [
          'Recommendations can now use Keenable to look for extra titles. Add an API key in Vault or the setup wizard; it is off until you turn it on. If both Keenable and Google are on, Keenable is used.',
          'Keenable logs your search queries, the results, your IP address and user agent, and its terms set no fixed retention period.',
          'Google discontinues its search API on 1 January 2027. Existing Google setups keep working until then.',
          'Choosing Google in the setup wizard now also turns it on, and Netflix and Plex history imports now use it.',
        ],
      },
      {
        title: 'Safer cleanup',
        bullets: [
          'While Radarr or Sonarr moves a file, Plex can list it twice. Duplicate cleanup now leaves copies that share a file name alone, as well as items whose files cannot be read.',
        ],
      },
      {
        title: 'Security',
        bullets: [
          'Updated dependencies to clear known high and critical advisories in the production build.',
        ],
      },
    ],
  },
  {
    version: '1.7.11-beta-2',
    popupHighlights: [
      'Partial updates fixed: saving one field on a profile or a Radarr/Sonarr instance no longer fails or blanks the fields you did not send.',
      'Local HTTPS: Immaculaterr no longer pins HSTS on localhost, IP addresses or LAN names, so your other local apps are not forced onto HTTPS.',
      'Security: undici and multer were bumped to clear known advisories.',
      'Docs: the README was reorganized for easier scanning.',
    ],
    sections: [
      {
        title: 'Partial updates fixed',
        bullets: [
          'Saving one field no longer wipes the others. The profile editor and the Radarr/Sonarr instance editor checked whether you had sent a field in a way that was always true, so a request changing one setting was treated as if you had sent every setting.',
          'Immaculate Taste profiles: a partial save blanked the name and rejected scoped (per-user) updates with "name, enabled, and sortOrder can only be updated for all users".',
          'Radarr/Sonarr instances: a partial save failed with "enabled must be a boolean" and blanked the name and base URL — for example when saving the root folder, quality profile or tag for a second instance.',
          'A field now counts as provided only when the client actually sends a value, and an explicit null still clears a nullable field.',
        ],
      },
      {
        title: 'Local HTTPS',
        bullets: [
          'Immaculaterr no longer sends HSTS on localhost, IP addresses, single-label names, or LAN suffixes such as .local, .lan, .home and .internal.',
          'Browsers pin HSTS to a whole host name on every port, so the old header forced HTTPS onto every other app on localhost and blocked certificate exceptions for them in Firefox.',
          'Those hosts now receive max-age=0, which clears the old pin the next time you open Immaculaterr over HTTPS. Public domain names keep the full HSTS policy.',
        ],
      },
      {
        title: 'Security',
        bullets: [
          'Bumped undici to 6.29.0 and pinned multer 2.4.0 and proxy-addr 2.0.8 to clear known advisories.',
        ],
      },
      {
        title: 'Documentation',
        bullets: [
          'The README was reorganized for easier scanning: a table of contents, a one-command quick start, a tech stack overview, an integrations table showing what is required versus optional, and a project structure tree.',
        ],
      },
    ],
  },
  {
    version: '1.7.10',
    popupHighlights: [
      'Cutting Room: a new page that finds and prunes the media nobody will ever watch, with dry runs and one-click restore.',
      'Large Files: swap oversized movies and episodes for smaller copies automatically.',
      'Tautulli: an optional integration with its own setup step and Vault card.',
      'Safer automation: Confirm Monitored waits for a verified file, and repeat Plex watches stop rebuilding the same collections.',
      'Fixed repeated TMDB connectivity failures on networks with broken IPv6 routing (notably Unraid).',
      'On mobile, Immaculaterr now suggests adding itself to your home screen.',
    ],
    sections: [
      {
        title: 'Cutting Room',
        bullets: [
          'A new page that finds the movies and shows nobody is going to watch, then prunes them safely.',
          'A guided wizard walks you through it: pick what counts against a title, choose libraries, scan, tune how low the bar goes, review the list, then type a confirmation to prune.',
          'Scores are built from real watch history (Plex and Tautulli), time sitting in your library, ratings, and who asked for the title.',
          'Watchlists, continue-watching, recent requests, protected tags, and Immaculaterr collections are never touched — and everything is re-checked right before pruning.',
          'Nothing disappears for good: files are removed through Radarr/Sonarr, the entry stays tagged, and Pruned History restores it in one click.',
          'Extra tabs for Wanted List and Duplicates, plus shift-click to select a whole range in any list.',
        ],
      },
      {
        title: 'Large Files',
        bullets: [
          'Finds files bigger than the size you pick (10 GB by default) and replaces them with smaller copies automatically.',
          'Shows are handled surgically — only the oversized episodes, their seasons, and the show are re-monitored.',
          'Replacements move to a size-capped quality profile, so re-downloads and future upgrades stay small.',
          'Run it as its own tab for a quick pass, or as the Oversized files card in the Prune Wizard.',
        ],
      },
      {
        title: 'Tautulli integration',
        bullets: [
          'Optional Tautulli connection with a setup-wizard step and a Vault card you can test.',
          'Cutting Room uses it for richer watch history, or carries on with Plex data alone.',
        ],
      },
      {
        title: 'Safer automation',
        bullets: [
          'Confirm Monitored only unmonitors a movie once Plex can play it and Radarr confirms the file is there, so missing or half-finished downloads stay monitored.',
          'Watching more episodes of the same show no longer rebuilds the same collections — the skip is recorded in Task Manager and Rewind so you can see why.',
        ],
      },
      {
        title: 'Quality of life',
        bullets: [
          'Cancel queued runs and pause or resume the whole job queue from Rewind.',
          'Search (Ctrl/Cmd+K or /) now finds pages and FAQ answers, and the FAQ has its own search box.',
          'Logs and run reports gained pause, filtering, search, download, and copy; Rewind loads past the first 200 runs and pulls to refresh on mobile.',
          'Filters and tabs are remembered, unsaved changes warn before you leave, and timestamps read as "3 minutes ago".',
          'Wanted List unmonitor runs offer a 12-second undo, and release notes can be linked to directly.',
        ],
      },
      {
        title: 'Under the hood',
        bullets: [
          'Tasks now fail honestly: a failed scrape or an unreachable Radarr/Sonarr marks the run failed instead of quietly reporting success.',
          'The app loads much faster — pages are fetched as you visit them instead of in one big bundle.',
          'A job that finishes after being timed out can no longer take a newer job\u2019s turn in the queue, which could let two jobs run at once.',
          'One unreachable or mistyped integration address no longer leaves every other service\u2019s connection status stale.',
          'Security updates for multer, react-router-dom, qs, and deepmerge-ts.',
        ],
      },
      {
        title: 'Fixes and accessibility',
        bullets: [
          'This popup works again \u2014 the app reported an older version than the notes it shipped with, so it could never match and never opened.',
          'Failed requests say so instead of showing an empty result: the dashboard chart offers a retry, and the Duplicates scan no longer claims a clean library after a scan that never finished.',
          'Navigation dropdowns open with the keyboard, and the Netflix CSV picker can be reached without a mouse.',
          'Plex login gives up after two minutes instead of retrying forever, and leaving Vault mid-login stops it too.',
          'Clearing all logs reports a failure instead of leaving the dialog open.',
          'Confirmation dialogs and the Logs source filters announce themselves properly to screen readers.',
          'Error messages stay readable when a reverse proxy or Cloudflare answers instead of the app \u2014 a gateway timeout now says the server took too long to respond, rather than pasting the proxy\u2019s whole error page into the notification.',
          'Swipe decisions no longer time out on their way to Plex: the collection rebuild now runs in the background while the page follows along, so a big library finishes instead of failing at the proxy\u2019s 100-second limit.',
          'A sync that really is failing retries a few times with growing gaps and then stops, updating one notification instead of stacking a new one every few seconds.',
        ],
      },
    ],
  },
  {
    version: '1.7.9',
    popupHighlights: [
      'App base path hosting now works across the app, API, and Docker setup.',
      'Confirm Monitored is stricter and now checks Plex-playable media before Radarr or Sonarr items are treated as present.',
      'Task Manager now sizes scheduled jobs from live Rewind history and warns when Sunday auto-runs are stacked too tightly.',
      'Rotten Tomatoes Upcoming Run Now uses saved card settings and blocks when both branches are off.',
      'Netflix import is safer on older SQLite databases, with no Prisma or stored-data changes in this release.',
    ],
    sections: [
      {
        title: 'Hosting and routing',
        bullets: [
          'Added APP_BASE_PATH support so Immaculaterr can run under any reverse-proxy subpath without a separate web build.',
          'Prefixed API requests now rewrite cleanly to /api/..., and Profile shows the active app base path alongside API metadata.',
          'Web assets, router links, API helpers, and logout/reset flows now stay inside the configured app base path.',
        ],
      },
      {
        title: 'Confirm Monitored and imports',
        bullets: [
          'Confirm Monitored now requires Plex-verified playable media before Radarr movies or Sonarr episodes count as present.',
          'Sonarr confirmation now runs in order: episodes first, then seasons, then series.',
          'Netflix import now handles older SQLite databases that are missing releaseDate or firstAirDate columns.',
        ],
      },
      {
        title: 'Rotten Tomatoes Upcoming Movies + TV Shows',
        bullets: [
          'The task now supports separate Movies and TV Shows settings, including independent Top counts.',
          'Run Now uses the saved Movies, TV Shows, Route via Seerr, and Top count settings instead of one-run overrides.',
          'New installs now default both Rotten Tomatoes branches off, and Run Now stays blocked until at least one branch is enabled.',
          'Discovery, routing, and reconciliation are now clearer for both movies and TV, with better Rewind reporting.',
        ],
      },
      {
        title: 'Auto-run scheduling and Task Manager',
        bullets: [
          'The Sunday auto-run defaults are now staggered so Search Monitored starts at 5:00 AM, Rotten Tomatoes at 7:15 AM, and TMDB Upcoming Movies at 7:45 AM.',
          'Task Manager now sizes scheduled jobs from successful Rewind history instead of stale one-size-fits-all estimates.',
          'Schedule editing now warns when two enabled jobs share the same cron or when the gap after another scheduled job is too tight, and it shows the next preferred safe slot.',
        ],
      },
    ],
  },
  {
    version: '1.7.7',
    popupHighlights: [
      'Recommendations now use a smarter ranking engine with wildcard picks for global-language standouts and hidden gems.',
      'Netflix CSV imports are more reliable on larger uploads and now show friendlier timeout errors.',
      'Fresh Out Of The Oven now supports TV premieres, not just movies.',
      'Rotten Tomatoes Upcoming Movies and repeat-watch dedupe for Plex auto-runs are both included.',
    ],
    sections: [
      {
        title: 'Smarter recommendations',
        bullets: [
          'Replaced the older heuristic scoring with a multi-factor ranking engine that balances similarity, quality, novelty, and indie or popularity signals.',
          'Added a wildcard lane for global-language standouts and hidden gems, then mixed those picks into the main set without overwhelming the core recommendations.',
          'Expanded TMDB metadata, seed profiling, contextual weights, and interleaving so latest-watched and change-of-taste runs can rank titles differently.',
        ],
      },
      {
        title: 'Netflix import reliability',
        bullets: [
          'Batches Netflix CSV persistence before queueing follow-up processing so larger imports stop hammering SQLite one row at a time.',
          'Keeps duplicate detection intact while falling back safely if a concurrent insert races the batch write.',
          'Shows a friendlier import error instead of raw proxy HTML when an upstream timeout page is returned.',
        ],
      },
      {
        title: 'Fresh Out Of The Oven',
        bullets: [
          'Fresh Out Of The Oven now supports TV premieres, not just movies.',
        ],
      },
      {
        title: 'Rotten Tomatoes Upcoming Movies',
        bullets: [
          'Adds a new Task Manager job that scrapes fixed Rotten Tomatoes upcoming and newest movie pages.',
          'Deduplicates discovered titles, applies conservative title-and-year matching, and only routes safe matches onward.',
          'Can send matched movies directly to Radarr or, when enabled, route them through Seerr instead.',
          'Reports include discovery, routing, and skip details so you can see exactly what happened during the run.',
        ],
      },
      {
        title: 'Durable repeat-watch dedupe for Plex auto-runs',
        bullets: [
          'Based on your recently watched and Change of Taste now remember successful auto-runs per Plex user, library, and exact movie or episode.',
          'Repeat scrobbles of the same item are skipped as already processed instead of re-running the same automation again.',
          'The same durable dedupe applies across Plex polling and the existing Immaculate Taste webhook trigger so both paths stay aligned.',
          'Manual and scheduled runs still work normally, and only new successful auto-runs start building this dedupe history.',
        ],
      },
    ],
  },
  {
    version: '1.7.6',
    popupHighlights: [
      'Plex Watch History Import: import your Plex watched history to generate personalized recommendations and Plex collections.',
      'Netflix Watch History Import: upload a Netflix CSV to classify titles, build recommendations, and sync collections to Plex.',
      'Smarter collection ordering: already-watched titles are deprioritized and remaining items are shuffled by TMDB rating tiers.',
      'Global queue and Rewind overhaul: jobs now use a restart-safe FIFO queue with a 1-minute cooldown, live ETA/status in Rewind, and cleaner duplicate-run handling.',
      'Reports and reliability fixes: profile actions now show in Rewind, queued vs started times are clearer, and Plex history collections keep the right name.',
    ],
    sections: [
      {
        title: 'Plex Watch History Import',
        bullets: [
          'Fetches watched movies and TV shows directly from your Plex server library sections.',
          'Classifies matched titles via TMDB and uses them as seeds for similar and change-of-taste recommendations.',
          'Creates per-user Plex collections ("Plex History Picks" and "Plex History: Change of Taste") with the top results.',
          'Available during onboarding and on demand from the Task Manager.',
          'Job reports include a seed titles section showing exactly which history titles were matched and used.',
        ],
      },
      {
        title: 'Netflix Watch History CSV Import',
        bullets: [
          'Upload a Netflix viewing-history CSV to import watched titles into Immaculaterr.',
          'Titles are classified via TMDB and used as seeds for similar and change-of-taste recommendation generation.',
          'Results sync to per-user Plex collections just like the Plex history import.',
          'Available during onboarding and as a standalone task in the Task Manager.',
          'Import validation is stricter and follow-up reports keep the source and seed-title context intact.',
        ],
      },
      {
        title: 'Watched-status-aware collection ordering',
        bullets: [
          'Collection items you have already watched are pushed to the end so unwatched titles surface first.',
          'Remaining items are grouped into TMDB rating tiers with a shuffle inside each tier for variety.',
          'Recent-release titles get a dedicated slot near the top of collections.',
          'Ordering logic is shared across Immaculate Taste refresher, Observatory, collection resync, and watched-collections refresher.',
        ],
      },
      {
        title: 'Global job queue, Rewind, and recovery',
        bullets: [
          'All jobs now run through one persisted FIFO queue shared across manual, scheduled, webhook, and polling triggers.',
          'Queued runs survive restarts, stale workers are recovered automatically, and duplicate auto-runs are skipped cleanly instead of colliding.',
          'The queue now enforces a 1-minute cooldown between runs plus global and per-job backlog caps to protect Plex and upstream services.',
          'Rewind now shows live pending and running work with queued timestamps, ETA, blocked reason, delayed-run hints, and cancelled status.',
        ],
      },
      {
        title: 'Reports, audit trail, and bug fixes',
        bullets: [
          'Job detail pages now distinguish queued time from actual execution start time for clearer troubleshooting.',
          'Rewind can clear terminal history without removing pending or running queue items.',
          'Immaculate Taste profile actions are now recorded in Rewind for auditability.',
          'Job reports continue to include a "Seed Titles" section listing every movie and TV show used as a recommendation seed.',
          'Fixed a bug where Plex history import collections were incorrectly named "Netflix Import" instead of "Plex History".',
        ],
      },
    ],
  },
  {
    version: '1.7.5',
    popupHighlights: [
      'Recommendations now respect each profile\'s genre and language rules so unrelated titles are filtered before scoring.',
      'Sessions last 30 days with a rolling window, and API rate limiting protects auth, webhooks, and general endpoints.',
      'All pinning jobs now include Fresh Out Of The Oven in the hub order so it stays in position between runs.',
      'Secrets vault and Overseerr setup work in environments where WebCrypto is unavailable.',
      'Database migration repair is more resilient with better diagnostics for blocked deploys.',
    ],
    sections: [
      {
        title: 'Profile-aware recommendation filtering',
        bullets: [
          'TMDB recommendations are validated against each Immaculate Taste profile\'s genre and language include/exclude rules before points are applied.',
          'Filtering uses existing TMDB detail responses so there are no additional API requests per recommendation.',
          'Profiles configured for specific genres no longer receive unrelated titles that would dilute the collection.',
        ],
      },
      {
        title: 'Session lifetime and API rate limiting',
        bullets: [
          'Session expiration extended from 24 hours to 30 days with a rolling window that resets on each authenticated request.',
          'Global API rate limit (120 requests per 60 seconds per IP) protects all endpoints.',
          'Per-route throttles on auth, password change, and Plex webhook endpoints add additional safeguards.',
          'Webhook payload deduplication cache prevents duplicate processing within a 30-second window.',
        ],
      },
      {
        title: 'Unified collection hub order',
        bullets: [
          'Webhook-triggered and Immaculate Taste refresher jobs now include Fresh Out Of The Oven in the movie hub order.',
          'Fresh Out visibility (Home for admin, Shared Home for shared users) is centrally enforced regardless of which job triggers pinning.',
          'Previously Fresh Out could be displaced until its own nightly job ran; now all pinning events assert the correct 4-position order.',
        ],
      },
      {
        title: 'Secrets and Overseerr compatibility',
        bullets: [
          'Vault page falls back to plaintext when WebCrypto is not available, fixing blank-state issues in certain Docker or non-HTTPS setups.',
          'Overseerr setup wizard now supports plaintext authentication alongside encrypted credential flow.',
        ],
      },
      {
        title: 'Migration repair and dependency updates',
        bullets: [
          'Migration repair script logs diagnostics for blocked deploys and reconciles stuck migration rows so Prisma can rerun them safely.',
          'Updated fast-xml-parser, file-type, and flatted to patched versions addressing upstream security advisories.',
        ],
      },
    ],
  },
  {
    version: '1.7.1',
    popupHighlights: [
      'Fresh Out Of The Oven now builds per-user recent-release movie rows and includes a dedicated Task Manager card.',
      'TMDB Upcoming Movie task adds customizable filter sets and routes top picks to Radarr or Seerr.',
      'TMDB, OpenAI, and Google tests now retry with explicit IPv4 fallback when Docker DNS/IPv6 is unstable.',
      'Setup guidance now includes both TrueNAS and Unraid paths with HTTPS and certificate trust steps.',
    ],
    sections: [
      {
        title: 'Fresh Out Of The Oven task',
        bullets: [
          'Added a per-user recent-release movie collection built from the last 3 months of library titles.',
          'Each user only sees titles they have not watched, while the shared recent-release baseline stays user-independent.',
          'Fresh Out Of The Oven pins to Home for admin, Shared Home for shared users, and stays last within Immaculaterr-managed movie rows.',
          'Task Manager now includes a Fresh Out Of The Oven job with Run Now plus optional schedule enablement.',
        ],
      },
      {
        title: 'TMDB Upcoming Movie task',
        bullets: [
          'Added customizable filter sets with where-to-watch, genre, language, certification, and score controls.',
          'Each filter set can be tuned independently so upcoming picks match different preferences or use cases.',
          'Top picks can route directly to Radarr by default or through Seerr when route-via-Seerr is enabled.',
        ],
      },
      {
        title: 'Integration connectivity hardening',
        bullets: [
          'TMDB, OpenAI, and Google now retry with explicit IPv4 fallback when normal requests fail due to DNS/IPv6 network issues.',
          'This improves API-key validation reliability in Docker environments with unstable resolver behavior.',
          'Added focused test coverage for fallback behavior and non-fallback auth failure handling.'
        ],
      },
      {
        title: 'TrueNAS and Unraid setup guidance',
        bullets: [
          'Added dedicated in-app setup guides at /setup/truenas and /setup/unraid with copy-ready app and HTTPS-sidecar examples.',
          'Setup page catalog now links directly to both TrueNAS and Unraid guides for faster onboarding.',
          'Updated setup docs with TrueNAS and Unraid deployment flows, local CA trust steps, and HTTPS verification commands.',
        ],
      },
    ],
  },
  {
    version: '1.7.0',
    popupHighlights: [
      'Immaculate Taste profiles now support separate collection strategies with their own rules.',
      'Multiple collections can run together, each with its own Radarr/Sonarr route.',
      'Include/exclude genre and audio-language filters keep recommendations closer to each profile goal.',
      'Default behavior stays simple, and advanced profile controls appear only when needed.',
      'Custom poster upload makes Immaculaterr collections more personal and easier to recognize in Plex.',
      'Forgot-password and password reset are now available with account security questions.',
    ],
    sections: [
      {
        title: 'Password recovery and reset',
        bullets: [
          'Added forgot-password and password reset using security-question verification.',
          'Prompting pre-existing profile with Forced password recovery upon update.',
          'New Profile Page for password recovery management and changing password.',
        ],
      },
      {
        title: 'Profile lanes for Immaculate Taste collections',
        bullets: [
          'Immaculate Taste profiles let each collection strategy run with its own rules.',
          'Multiple collections can run at the same time with different smart filters.',
          'Each profile can follow its own Radarr/Sonarr route so requests go to the right server.',
          'Default behavior stays simple, and advanced profile controls only appear when needed.',
        ],
      },
      {
        title: 'Smart filters for Immaculate Taste',
        bullets: [
          'Include/exclude filters for genre and audio language make profile tuning simple.',
          "Profile rules keep recommendations closer to each profile's goal.",
          'This keeps unwanted titles out and makes results feel more accurate.',
        ],
      },
      {
        title: 'Poster style control',
        bullets: [
          'Custom poster upload is available for all collections created by Immaculaterr.',
          'Poster files stay saved in app data so the look remains consistent after restarts.',
          'Collections are easier to recognize and feel more personalized in Plex.',
        ],
      },
    ],
  },
  {
    version: '1.6.1',
    popupHighlights: [
      'API keys are better protected during setup and connection tests.',
      'After setup, the app avoids sending raw keys whenever possible.',
      'Secret fields always stay hidden as ******* with no reveal option.',
      'HTTP remains on 5454 and HTTPS is available on 5464.',
      'Behind-the-scenes security updates improved runtime safety.',
      'Recommendations are personalized for each Plex user.',
      'Plex pinning behaves better for admin and shared users.',
      'You can disable monitoring for any Plex user.',
      'Plex library selection is safer and easier to manage.',
      'Seerr support is optional for missing requests.',
      'Observatory is more stable with a simpler reject flow.',
      'Cleanup task actions can be toggled independently.',
    ],
    sections: [
      {
        title: 'Better API key protection',
        bullets: [
          'API keys are protected when you save settings and run tests.',
          'Unsafe key submissions are blocked by default.',
        ],
      },
      {
        title: 'Less key exposure after setup',
        bullets: [
          'Follow-up actions use secure references instead of full raw keys.',
          'Settings show key status only, not full key values.',
        ],
      },
      {
        title: 'Vault privacy',
        bullets: [
          'Secret fields always display as *******.',
          'Secret values cannot be revealed in the UI.',
        ],
      },
      {
        title: 'Access and compatibility',
        bullets: [
          'HTTP on 5454 remains available for compatibility.',
          'HTTPS on 5464 is available for encrypted local and LAN access.',
        ],
      },
      {
        title: 'Security test coverage',
        bullets: [
          'Added tests for key handling and transport safety.',
        ],
      },
      {
        title: 'Behind-the-scenes security updates',
        bullets: [
          'Updated vulnerable dependencies to safer versions.',
          'Hardened runtime dependencies used by the container image.',
          'Removed development-only dependency chains from runtime image layers.',
        ],
      },
    ],
  },
  {
    version: '1.5.2',
    popupHighlights: [
      'Recommendations (Movies + TV): now personalized per Plex viewer.',
      'Plex pinning: row placement is smarter for admin and shared users.',
      'Plex user monitoring: toggle any user off so auto-triggered tasks skip them.',
      'Plex library selection: safer setup and easier ongoing management.',
      'Seerr integration: optional centralized missing-request routing.',
      'Observatory: improved stability and easier reject-list workflow.',
      'Task Manager > Cleanup After Adding New Content: independent action toggles.',
    ],
    sections: [
      {
        title: 'Per-viewer personalization (Movies + TV)',
        bullets: [
          'Each Plex viewer gets their own curated rows for recently watched, change of taste, and immaculate taste collections.',
          "Recommendation datasets are isolated per viewer and per library so one viewer does not affect another viewer's rows.",
        ],
      },
      {
        title: 'Role-based Plex pinning',
        bullets: [
          'Admin rows pin to Library Recommended and Home.',
          'Shared-user rows pin to Friends Home to match current Plex shared-user behavior.',
        ],
      },
      {
        title: 'Deterministic curated row ordering',
        bullets: ['Based on your recently watched', 'Change of Taste', 'Inspired by your Immaculate Taste'],
      },
      {
        title: 'Plex library selection guardrails',
        bullets: [
          'Select movie/show libraries during onboarding and later in Command Center.',
          'New Plex movie/show libraries are auto-included unless disabled.',
          'Disabled or temporarily unavailable libraries are skipped safely with clear run report visibility.',
        ],
      },
      {
        title: 'Refresher scoping and scheduling improvements',
        bullets: [
          'Chained refreshes stay scoped to the triggering viewer and library.',
          'Standalone refresher runs sweep eligible users/libraries in deterministic order, with admin processed last.',
        ],
      },
      {
        title: 'Seerr integration (optional centralized request flow)',
        bullets: [
          'Route missing movie/TV requests to Seerr per task card.',
          'Command Center includes a reset action for Seerr requests.',
        ],
      },
      {
        title: 'Observatory workflow upgrades',
        bullets: [
          'Swipe-left now adds suggestions to a rejected list so they are not suggested again.',
          'Command Center can reset the rejected list.',
          'Fixed an Observatory black-screen crash and replaced library selection with a custom glass dropdown.',
        ],
      },
      {
        title: 'Operational visibility and reliability updates',
        bullets: [
          'Expanded user-aware reset/debug controls and clearer user/media run reporting.',
          'Plex user monitoring can be toggled per user; auto-triggered jobs skip users who are turned off.',
          'Compose keeps host networking while still showing mapped ports.',
          'Removed GitHub token env dependency from update checks.',
        ],
      },
      {
        title: 'Cleanup After Adding New Content',
        bullets: [
          'Choose any combination of duplicate cleanup, ARR unmonitoring, and watchlist removal.',
          'Turning off ARR unmonitoring now disables all ARR monitoring mutations for this task.',
          'If all cleanup toggles are off, the task runs as a no-op and reports skipped actions.',
        ],
      },
    ],
  },
  {
    version: '1.0.0',
    popupHighlights: [
      'Immaculaterr can auto-run from Plex activity and schedules.',
      'It builds curated rows from what you watch and what you like.',
      'Optional integrations connect suggestions and downloads across your stack.',
      'Observatory helps you quickly approve or skip suggestions.',
      'Rewind gives clear run history and logs.',
    ],
    sections: [
      {
        title: 'Plex-triggered automation',
        bullets: [
          'Automatically reacts to Plex library activity and runs smart workflows in real time.',
        ],
      },
      {
        title: 'Scheduler automation',
        bullets: ['Off hours fetching media or refreshing the Plex home screen.'],
      },
      {
        title: 'Curated Movies and TV Shows collections',
        bullets: [
          'Inspired by your Immaculate Taste (long term collection)',
          'Based on your recently watched (auto-refreshes for newly completed movies/episodes)',
          'Change of Taste (auto-refreshes for newly completed movies/episodes)',
        ],
      },
      {
        title: 'Recommendation engine',
        bullets: ['TMDB-powered suggestions', 'Optional - Google + OpenAI'],
      },
      {
        title: 'Keeps a snapshot database',
        bullets: [
          'Recommmended database for refresher task to monitor titles as they become available in Plex.',
        ],
      },
      {
        title: 'Radarr + Sonarr integration',
        bullets: [
          'Seamlessly organizes your media collection and automatically sends movies and series to ARR downloaders for monitoring and acquisition.',
        ],
      },
      {
        title: 'Observatory',
        bullets: [
          'Swipe to approve download requests (optional “approval required” mode), curate suggestions.',
        ],
      },
      {
        title: 'Job reports & logs',
        bullets: ['Step-by-step breakdowns, metrics tables, and run history.'],
      },
    ],
  },
];

export function getLatestVersionHistoryEntry(): VersionHistoryEntry | null {
  return VERSION_HISTORY_ENTRIES[0] ?? null;
}

export function getVersionHistoryEntry(version: string | null | undefined): VersionHistoryEntry | null {
  const normalized = normalizeVersion(version);
  if (!normalized) return null;
  return (
    VERSION_HISTORY_ENTRIES.find(
      (entry) => normalizeVersion(entry.version) === normalized,
    ) ?? null
  );
}
