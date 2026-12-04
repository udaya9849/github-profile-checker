/**
 * GitHub Profile First-Impression Checker
 * Phases 4–7: GitHub REST API Integration, Link-header Pagination, Rate-Limit Handling,
 * Request Cancellation (AbortController), Partial Failure Protection,
 * 100-Point Profile Scoring Engine, Dynamic Recommendation Engine, and SVG/CSS Charts.
 */

(function () {
  "use strict";

  const API_BASE = "https://api.github.com";
  const REPOS_PER_PAGE = 100;
  const MAX_PAGINATION_PAGES = 30; // Safeguard: caps pagination at 3,000 public repositories
  const CACHE_TTL_MS = 5 * 60 * 1000; // 5-minute session-only in-memory cache
  const RECENT_WINDOW_DAYS = 90;
  const SCORE_GAUGE_CIRCUMFERENCE = 2 * Math.PI * 64; // r=64 in index.html (~402.12)
  const SVG_NS = "http://www.w3.org/2000/svg";
  const USERNAME_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/;

  const LANGUAGE_COLORS = {
    JavaScript: "#f1e05a",
    TypeScript: "#3178c6",
    Python: "#3572a5",
    Java: "#b07219",
    Go: "#00add8",
    Rust: "#dea584",
    "C++": "#f34b7d",
    C: "#555555",
    "C#": "#178600",
    Ruby: "#701516",
    PHP: "#4f5d95",
    Swift: "#f05138",
    Kotlin: "#a97bff",
    HTML: "#e34c26",
    CSS: "#563d7c",
    Shell: "#89e051",
    Dart: "#00b4ab",
    Vue: "#41b883",
    SCSS: "#c6538c",
    Jupyter: "#da5b0b",
    "Jupyter Notebook": "#da5b0b",
    Lua: "#000080",
    Makefile: "#427819",
    Unspecified: "#52525b",
    Other: "#71717a",
  };

  const FALLBACK_CHART_PALETTE = [
    "#8b5cf6",
    "#10b981",
    "#3b82f6",
    "#f59e0b",
    "#ec4899",
    "#06b6d4",
    "#a855f7",
  ];

  // DOM References
  const dom = {
    form: document.getElementById("search-form"),
    usernameInput: document.getElementById("username-input"),
    clearBtn: document.getElementById("clear-input-btn"),
    analyzeBtn: document.getElementById("analyze-btn"),
    analyzeBtnLabel: document.querySelector("#analyze-btn .btn-label"),
    analyzeBtnSpinner: document.querySelector("#analyze-btn .btn-spinner"),
    inputFeedback: document.getElementById("input-feedback"),
    sampleChips: document.querySelectorAll(".sample-chip"),
    navLinks: document.querySelectorAll(".nav-link"),

    rateLimitBadge: document.getElementById("rate-limit-badge"),
    rateLimitText: document.getElementById("rate-limit-text"),

    emptyState: document.getElementById("empty-state"),
    loadingState: document.getElementById("loading-state"),
    loadingTitle: document.getElementById("loading-title"),
    loadingProgress: document.getElementById("loading-progress"),
    cancelRequestBtn: document.getElementById("cancel-request-btn"),

    errorState: document.getElementById("error-state"),
    errorTitle: document.getElementById("error-title"),
    errorMessage: document.getElementById("error-message"),
    errorDetail: document.getElementById("error-detail"),
    retryBtn: document.getElementById("retry-btn"),

    dashboardResults: document.getElementById("dashboard-results"),
    analyzedReposCount: document.getElementById("analyzed-repos-count"),
    analysisScopeNote: document.getElementById("analysis-scope-note"),
    analysisTimestamp: document.getElementById("analysis-timestamp"),

    profileAvatar: document.getElementById("profile-avatar"),
    profileHeading: document.getElementById("profile-heading"),
    profileUsernameLink: document.getElementById("profile-username-link"),
    profileBio: document.getElementById("profile-bio"),
    profileLocation: document.getElementById("profile-location"),
    profileCompany: document.getElementById("profile-company"),
    profileWebsiteLink: document.getElementById("profile-website-link"),
    profileWebsiteMissing: document.getElementById("profile-website-missing"),
    profileJoined: document.getElementById("profile-joined"),
    visitGithubBtn: document.getElementById("visit-github-btn"),

    statPublicRepos: document.getElementById("stat-public-repos"),
    statReposSub: document.getElementById("stat-repos-sub"),
    statTotalStars: document.getElementById("stat-total-stars"),
    statTotalForks: document.getElementById("stat-total-forks"),
    statFollowers: document.getElementById("stat-followers"),
    statFollowingSub: document.getElementById("stat-following-sub"),

    scoringSection: document.getElementById("scoring-section"),
    scoreGaugeArc: document.getElementById("score-gauge-arc"),
    overallScoreValue: document.getElementById("overall-score-value"),
    scoreTierBadge: document.getElementById("score-tier-badge"),
    scoreCalculationSummary: document.getElementById("score-calculation-summary"),
    scoreBreakdownList: document.getElementById("score-breakdown-list"),

    analyticsSection: document.getElementById("analytics-section"),
    languageCountBadge: document.getElementById("language-count-badge"),
    languageBarContainer: document.getElementById("language-bar-container"),
    languageDistributionList: document.getElementById("language-distribution-list"),
    topStarsSvg: document.getElementById("top-stars-svg"),
    topStarsEmpty: document.getElementById("top-stars-empty"),
    activityStatusPill: document.getElementById("activity-status-pill"),
    activityActiveCount: document.getElementById("activity-active-count"),
    activityOlderCount: document.getElementById("activity-older-count"),
    activityLatestDate: document.getElementById("activity-latest-date"),
    activityRatioText: document.getElementById("activity-ratio-text"),
    activityRatioFill: document.getElementById("activity-ratio-fill"),

    descriptionsStatusPill: document.getElementById("descriptions-status-pill"),
    descriptionsWithCount: document.getElementById("descriptions-with-count"),
    descriptionsMissingCount: document.getElementById("descriptions-missing-count"),
    descriptionsTotalCount: document.getElementById("descriptions-total-count"),
    descriptionsRatioText: document.getElementById("descriptions-ratio-text"),
    descriptionsRatioFill: document.getElementById("descriptions-ratio-fill"),

    suggestionsSection: document.getElementById("suggestions-section"),
    suggestionsList: document.getElementById("suggestions-list"),

    popularReposList: document.getElementById("popular-repos-list"),
    recentReposList: document.getElementById("recent-repos-list"),
  };

  // Application State & 5-Minute Session-Only In-Memory Cache
  const profileCache = new Map();

  const state = {
    activeController: null,
    activeUsername: null,
    lastAttemptedUsername: "",
    apiRequestsSaved: 0,
    rateLimit: {
      limit: null,
      remaining: null,
      resetEpochSeconds: null,
    },
  };

  /* --------------------------------------------------------------------------
     1. Validation & Formatting Helpers
     -------------------------------------------------------------------------- */

  function validateUsername(raw) {
    const trimmed = String(raw || "").trim().replace(/^@+/, "");
    if (!trimmed) {
      return { valid: false, value: "", error: "Please enter a GitHub username." };
    }
    if (!USERNAME_REGEX.test(trimmed)) {
      return {
        valid: false,
        value: trimmed,
        error:
          "Invalid username format. Use 1–39 letters, numbers, or single hyphens (no leading/trailing hyphens).",
      };
    }
    return { valid: true, value: trimmed, error: "" };
  }

  function sanitizeExternalUrl(rawUrl, allowImplicitHttps) {
    if (typeof rawUrl !== "string") return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;

    let candidate = trimmed;
    if (allowImplicitHttps && !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(candidate)) {
      candidate = "https://" + candidate;
    }

    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.href;
      }
      return null;
    } catch (_err) {
      return null;
    }
  }

  function createFallbackAvatarDataUrl(label) {
    const initial = String(label || "G")
      .trim()
      .replace(/^@+/, "")
      .charAt(0)
      .toUpperCase() || "G";
    const safeInitial = /^[A-Z0-9]$/.test(initial) ? initial : "G";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96"><rect width="96" height="96" rx="48" fill="#18181f"/><circle cx="48" cy="48" r="46" fill="none" stroke="#8b5cf6" stroke-opacity="0.45" stroke-width="2"/><text x="48" y="56" text-anchor="middle" fill="#e4e4e7" font-family="system-ui,-apple-system,sans-serif" font-size="34" font-weight="700">${safeInitial}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString("en-US");
  }

  function formatDate(isoString) {
    if (!isoString) return "Unknown";
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return "Unknown";
    return date.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  function formatResetTime(resetEpochSeconds) {
    if (!resetEpochSeconds) return "shortly";
    const resetDate = new Date(resetEpochSeconds * 1000);
    if (Number.isNaN(resetDate.getTime())) return "shortly";
    const diffMs = resetDate.getTime() - Date.now();
    const diffMinutes = Math.max(1, Math.ceil(diffMs / 60000));
    const timeStr = resetDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `at ${timeStr} (~${diffMinutes} min)`;
  }

  /* --------------------------------------------------------------------------
     2. Rate-Limit & Link-Header Parsing
     -------------------------------------------------------------------------- */

  function updateRateLimitFromHeaders(headers) {
    if (!headers) return;
    const limitHeader = headers.get("x-ratelimit-limit");
    const remainingHeader = headers.get("x-ratelimit-remaining");
    const resetHeader = headers.get("x-ratelimit-reset");

    const limit = limitHeader !== null ? Number.parseInt(limitHeader, 10) : NaN;
    const remaining = remainingHeader !== null ? Number.parseInt(remainingHeader, 10) : NaN;
    const reset = resetHeader !== null ? Number.parseInt(resetHeader, 10) : NaN;

    if (!Number.isNaN(limit)) state.rateLimit.limit = limit;
    if (!Number.isNaN(remaining)) state.rateLimit.remaining = remaining;
    if (!Number.isNaN(reset)) state.rateLimit.resetEpochSeconds = reset;

    renderRateLimitBadge();
  }

  function renderRateLimitBadge() {
    if (!dom.rateLimitBadge || !dom.rateLimitText) return;
    const { limit, remaining, resetEpochSeconds } = state.rateLimit;

    dom.rateLimitBadge.classList.remove("is-low", "is-exhausted");
    if (remaining === null || limit === null) {
      dom.rateLimitText.textContent = "API Quota: 60/hr unauth";
      dom.rateLimitBadge.title = "Unauthenticated GitHub REST API quota (60 requests/hour per IP)";
      return;
    }

    const resetClock = resetEpochSeconds
      ? new Date(resetEpochSeconds * 1000).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    const resetSuffix = resetClock ? ` • resets ${resetClock}` : "";

    dom.rateLimitText.textContent = `Quota: ${remaining}/${limit}${resetSuffix}`;
    dom.rateLimitBadge.title = resetClock
      ? `${remaining} of ${limit} GitHub API requests remaining. Resets ${formatResetTime(resetEpochSeconds)}.`
      : `${remaining} of ${limit} GitHub API requests remaining.`;

    if (remaining === 0) {
      dom.rateLimitBadge.classList.add("is-exhausted");
    } else if (remaining <= 10) {
      dom.rateLimitBadge.classList.add("is-low");
    }
  }

  function normalizeCacheKey(username) {
    return String(username || "").trim().replace(/^@+/, "").toLowerCase();
  }

  function getCachedAnalysis(username, nowMs = Date.now()) {
    const key = normalizeCacheKey(username);
    if (!key || !profileCache.has(key)) return null;

    const entry = profileCache.get(key);
    if (nowMs >= entry.expiresAtMs) {
      profileCache.delete(key);
      return null;
    }
    return entry;
  }

  function setCachedAnalysis(username, profile, repos, pagesFetched, nowMs = Date.now()) {
    const key = normalizeCacheKey(username);
    if (!key) return;
    const requestsUsed = 1 + pagesFetched;
    profileCache.set(key, {
      username: profile.login || username,
      profile,
      repos,
      pagesFetched,
      requestsUsed,
      cachedAtMs: nowMs,
      expiresAtMs: nowMs + CACHE_TTL_MS,
    });
  }

  /**
   * Parses RFC 5988 GitHub Link headers, returning the URL for rel="next" if present.
   */
  function parseNextLink(linkHeader) {
    if (!linkHeader || typeof linkHeader !== "string") return null;
    const parts = linkHeader.split(",");
    for (const part of parts) {
      const match = part.match(/<([^>]+)>\s*;\s*rel="([^"]+)"/);
      if (match && match[2] === "next") {
        return match[1];
      }
    }
    return null;
  }

  /* --------------------------------------------------------------------------
     3. Structured Error Creation & GitHub REST API Client
     -------------------------------------------------------------------------- */

  class GitHubApiError extends Error {
    constructor(code, title, message, detail = "") {
      super(message);
      this.name = "GitHubApiError";
      this.code = code;
      this.title = title;
      this.detail = detail;
    }
  }

  async function fetchGitHubJson(url, signal) {
    let response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
        },
        signal,
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw err;
      }
      throw new GitHubApiError(
        "NETWORK_ERROR",
        "Network connection failed",
        "Could not reach GitHub's API. Check your internet connection or try again.",
        err && err.message ? err.message : ""
      );
    }

    updateRateLimitFromHeaders(response.headers);

    if (!response.ok) {
      let apiMessage = "";
      try {
        const errPayload = await response.json();
        if (errPayload && typeof errPayload.message === "string") {
          apiMessage = errPayload.message;
        }
      } catch (_ignore) {
        apiMessage = response.statusText || "";
      }

      const remainingHeader = response.headers.get("x-ratelimit-remaining");
      const isRateLimit =
        response.status === 429 ||
        (response.status === 403 &&
          (remainingHeader === "0" || /rate limit/i.test(apiMessage)));

      if (response.status === 404) {
        throw new GitHubApiError(
          "USER_NOT_FOUND",
          "GitHub user not found",
          "No public GitHub account matches that username. Verify the spelling and try again.",
          `HTTP 404 from ${url}`
        );
      }

      if (isRateLimit) {
        const resetHint = formatResetTime(state.rateLimit.resetEpochSeconds);
        throw new GitHubApiError(
          "RATE_LIMITED",
          "GitHub API rate limit reached",
          `Unauthenticated requests are capped at 60/hour per IP. Quota resets ${resetHint}.`,
          apiMessage || `HTTP ${response.status}`
        );
      }

      throw new GitHubApiError(
        "HTTP_ERROR",
        `GitHub API error (${response.status})`,
        apiMessage || "GitHub returned an unexpected error response.",
        `HTTP ${response.status} from ${url}`
      );
    }

    let data;
    try {
      data = await response.json();
    } catch (_err) {
      throw new GitHubApiError(
        "INVALID_RESPONSE",
        "Malformed API response",
        "GitHub returned data that could not be parsed as JSON.",
        url
      );
    }

    return { data, headers: response.headers };
  }

  async function fetchUserProfile(username, signal) {
    const url = `${API_BASE}/users/${encodeURIComponent(username)}`;
    const { data } = await fetchGitHubJson(url, signal);

    if (!data || typeof data !== "object" || typeof data.login !== "string") {
      throw new GitHubApiError(
        "INVALID_RESPONSE",
        "Unexpected profile payload",
        "The GitHub profile response did not contain expected user fields."
      );
    }
    return data;
  }

  async function fetchAllRepositories(profile, signal, onProgress) {
    const expectedTotal = typeof profile.public_repos === "number" ? profile.public_repos : null;

    if (expectedTotal === 0) {
      return { repos: [], pagesFetched: 0 };
    }

    if (expectedTotal !== null) {
      const estimatedPages = Math.ceil(expectedTotal / REPOS_PER_PAGE);
      if (estimatedPages > MAX_PAGINATION_PAGES) {
        throw new GitHubApiError(
          "PAGINATION_SAFEGUARD",
          "Account exceeds repository pagination safeguard",
          `@${profile.login} lists ${formatNumber(expectedTotal)} public repositories (~${estimatedPages} API pages), which exceeds the client-side limit of ${MAX_PAGINATION_PAGES} pages (${formatNumber(MAX_PAGINATION_PAGES * REPOS_PER_PAGE)} repositories) to protect browser performance and unauthenticated API quota.`,
          "Safeguard triggered before pagination to avoid incomplete or misleading analysis."
        );
      }

      if (
        state.rateLimit.remaining !== null &&
        estimatedPages > state.rateLimit.remaining
      ) {
        const resetHint = formatResetTime(state.rateLimit.resetEpochSeconds);
        throw new GitHubApiError(
          "QUOTA_GUARD",
          "Insufficient API quota for full pagination",
          `Analyzing all ${formatNumber(expectedTotal)} public repositories for @${profile.login} requires ~${estimatedPages} API requests, but only ${state.rateLimit.remaining} unauthenticated requests remain. Quota resets ${resetHint}.`,
          "Aborted before pagination so partial data is never misrepresented as complete."
        );
      }
    }

    const allRepos = [];
    const visitedUrls = new Set();
    let nextUrl = `${API_BASE}/users/${encodeURIComponent(profile.login)}/repos?per_page=${REPOS_PER_PAGE}&sort=updated&page=1`;
    let pagesFetched = 0;

    while (nextUrl) {
      if (visitedUrls.has(nextUrl)) {
        throw new GitHubApiError(
          "PARTIAL_PAGINATION_FAILURE",
          "Pagination loop detected",
          "GitHub returned a repeated pagination link. Analysis stopped to avoid inaccurate totals.",
          `Fetched ${allRepos.length} repositories across ${pagesFetched} page(s) before stopping.`
        );
      }

      if (pagesFetched >= MAX_PAGINATION_PAGES) {
        throw new GitHubApiError(
          "PAGINATION_SAFEGUARD",
          "Repository pagination safeguard reached",
          `Stopped after ${MAX_PAGINATION_PAGES} pages (${formatNumber(allRepos.length)} repositories). Partial results are withheld so metrics are never misleading.`,
          "Account requires more pages than the unauthenticated client safeguard allows."
        );
      }

      if (state.rateLimit.remaining === 0) {
        const resetHint = formatResetTime(state.rateLimit.resetEpochSeconds);
        if (pagesFetched === 0) {
          throw new GitHubApiError(
            "RATE_LIMITED",
            "GitHub API rate limit reached",
            `Remaining unauthenticated API quota is 0. Quota resets ${resetHint}.`,
            "Stopped before starting repository requests."
          );
        }
        throw new GitHubApiError(
          "PARTIAL_PAGINATION_FAILURE",
          "Stopped pagination due to exhausted API quota",
          `Stopped before page ${pagesFetched + 1} after fetching ${formatNumber(allRepos.length)} repositories because remaining GitHub API quota reached 0. Quota resets ${resetHint}.`,
          "Partial results are withheld so star and fork totals are never misleading."
        );
      }

      visitedUrls.add(nextUrl);
      const currentPageNumber = pagesFetched + 1;

      if (typeof onProgress === "function") {
        onProgress(currentPageNumber, allRepos.length, expectedTotal);
      }

      let pageResult;
      try {
        pageResult = await fetchGitHubJson(nextUrl, signal);
      } catch (err) {
        if (err && err.name === "AbortError") {
          throw err;
        }
        // If page 1 failed, propagate original error; if page 2+ failed, explicitly flag partial failure
        if (pagesFetched === 0) {
          throw err;
        }
        throw new GitHubApiError(
          "PARTIAL_PAGINATION_FAILURE",
          "Incomplete repository pagination",
          `Stopped on repository page ${currentPageNumber} after retrieving ${formatNumber(allRepos.length)} repositories: ${err.message}`,
          `${err.detail ? err.detail + " — " : ""}Partial results are not displayed to prevent misleading star/fork totals.`
        );
      }

      const { data: pageRepos, headers } = pageResult;
      if (!Array.isArray(pageRepos)) {
        throw new GitHubApiError(
          pagesFetched > 0 ? "PARTIAL_PAGINATION_FAILURE" : "INVALID_RESPONSE",
          "Unexpected repositories payload",
          "GitHub returned an invalid format instead of a repository list."
        );
      }

      allRepos.push(...pageRepos);
      pagesFetched = currentPageNumber;
      nextUrl = parseNextLink(headers.get("link"));
    }

    return { repos: allRepos, pagesFetched };
  }

  /* --------------------------------------------------------------------------
     4. Repository Aggregation (Phase 4 Metrics)
     -------------------------------------------------------------------------- */

  function summarizeRepositories(repos) {
    let totalStars = 0;
    let totalForks = 0;

    for (const repo of repos) {
      totalStars += Number(repo.stargazers_count) || 0;
      totalForks += Number(repo.forks_count) || 0;
    }

    const popularRepos = [...repos]
      .sort((a, b) => {
        const starDiff = (b.stargazers_count || 0) - (a.stargazers_count || 0);
        if (starDiff !== 0) return starDiff;
        const forkDiff = (b.forks_count || 0) - (a.forks_count || 0);
        if (forkDiff !== 0) return forkDiff;
        return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
      })
      .slice(0, 5);

    const recentRepos = [...repos]
      .sort((a, b) => {
        return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
      })
      .slice(0, 5);

    return {
      totalStars,
      totalForks,
      popularRepos,
      recentRepos,
    };
  }

  /* --------------------------------------------------------------------------
     5. Profile Scoring Engine (Phase 5) & Analytics (Phase 7)
     -------------------------------------------------------------------------- */

  function classifyScoreTier(score) {
    if (score >= 85) return { label: "Excellent", className: "tier-strong" };
    if (score >= 70) return { label: "Very Good", className: "tier-strong" };
    if (score >= 55) return { label: "Good", className: "" };
    if (score >= 35) return { label: "Fair", className: "tier-needs-work" };
    return { label: "Needs Improvement", className: "tier-poor" };
  }

  function formatCategoryPoints(points) {
    const rounded = Math.round(points * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  }

  function analyzeProfile(profile, repos, nowMs = Date.now()) {
    const safeProfile = profile && typeof profile === "object" ? profile : {};
    const safeRepos = Array.isArray(repos) ? repos : [];
    const totalRepos = safeRepos.length;

    // 1. Profile Completeness (20 pts: 4 pts each)
    const fieldChecks = [
      { label: "Name", present: Boolean(safeProfile.name && String(safeProfile.name).trim()) },
      { label: "Avatar", present: Boolean(sanitizeExternalUrl(safeProfile.avatar_url)) },
      { label: "Location", present: Boolean(safeProfile.location && String(safeProfile.location).trim()) },
      { label: "Website", present: Boolean(sanitizeExternalUrl(safeProfile.blog, true)) },
      { label: "Company", present: Boolean(safeProfile.company && String(safeProfile.company).trim()) },
    ];
    const presentFields = fieldChecks.filter((f) => f.present).map((f) => f.label);
    const missingFields = fieldChecks.filter((f) => !f.present).map((f) => f.label);
    const completenessPoints = presentFields.length * 4;
    const completenessDetail =
      missingFields.length === 0
        ? "All 5 profile fields present (20/20 pts)."
        : `Awarded ${completenessPoints}/20 (${presentFields.length ? presentFields.join(", ") : "none"}). Missed ${(20 - completenessPoints)} pts: missing ${missingFields.join(", ")}.`;

    // 2. Bio Availability (10 pts)
    const hasBio = Boolean(safeProfile.bio && String(safeProfile.bio).trim());
    const bioPoints = hasBio ? 10 : 0;
    const bioDetail = hasBio
      ? "Awarded 10/10: Public bio is filled out."
      : "Awarded 0/10: Missing bio (missed 10 pts).";

    // 3. Repository Count (15 pts)
    let repoCountPoints = 0;
    if (totalRepos >= 6) repoCountPoints = 15;
    else if (totalRepos >= 3) repoCountPoints = 10;
    else if (totalRepos >= 1) repoCountPoints = 5;
    const repoCountDetail =
      totalRepos >= 6
        ? `Awarded 15/15: ${formatNumber(totalRepos)} public repositories (6+ threshold met).`
        : totalRepos === 0
          ? "Awarded 0/15: 0 public repositories found (missed 15 pts)."
          : `Awarded ${repoCountPoints}/15 for ${totalRepos} public repositor${totalRepos === 1 ? "y" : "ies"} (missed ${15 - repoCountPoints} pts; 6+ earns full 15).`;

    // 4. Stars Received (15 pts) & Aggregate Counts
    let totalStars = 0;
    let totalForks = 0;
    let reposWithDescription = 0;
    let activeRepos90d = 0;
    let forkedReposCount = 0;
    let latestUpdatedMs = null;
    const ninetyDaysMs = RECENT_WINDOW_DAYS * 24 * 60 * 60 * 1000;

    for (const repo of safeRepos) {
      totalStars += Math.max(0, Number(repo.stargazers_count) || 0);
      totalForks += Math.max(0, Number(repo.forks_count) || 0);
      if (repo.fork) forkedReposCount += 1;

      if (repo.description && String(repo.description).trim()) {
        reposWithDescription += 1;
      }

      if (repo.updated_at) {
        const updatedMs = Date.parse(repo.updated_at);
        if (!Number.isNaN(updatedMs)) {
          if (latestUpdatedMs === null || updatedMs > latestUpdatedMs) {
            latestUpdatedMs = updatedMs;
          }
          if (nowMs - updatedMs <= ninetyDaysMs) {
            activeRepos90d += 1;
          }
        }
      }
    }

    let starsPoints = 0;
    if (totalStars >= 100) starsPoints = 15;
    else if (totalStars >= 50) starsPoints = 12;
    else if (totalStars >= 20) starsPoints = 9;
    else if (totalStars >= 5) starsPoints = 6;
    else if (totalStars >= 1) starsPoints = 3;

    const starsDetail =
      starsPoints === 15
        ? `Awarded 15/15: ${formatNumber(totalStars)} total stars received (100+ tier).`
        : totalStars === 0
          ? "Awarded 0/15: 0 stars across public repositories (missed 15 pts)."
          : `Awarded ${starsPoints}/15 for ${formatNumber(totalStars)} total stars (missed ${15 - starsPoints} pts; 100+ earns full 15).`;

    // 5. Repository Descriptions (15 pts, zero-repo safe)
    const descriptionRatio = totalRepos > 0 ? reposWithDescription / totalRepos : 0;
    const descriptionCoveragePct = Math.round(descriptionRatio * 100);
    const descriptionPoints = totalRepos > 0 ? descriptionRatio * 15 : 0;
    const reposWithoutDescription = totalRepos - reposWithDescription;
    const descriptionDetail =
      totalRepos === 0
        ? "Awarded 0/15: No public repositories to evaluate descriptions."
        : reposWithoutDescription === 0
          ? `Awarded 15/15: 100% (${formatNumber(reposWithDescription)}/${formatNumber(totalRepos)}) of repositories have descriptions.`
          : `Awarded ${formatCategoryPoints(descriptionPoints)}/15: ${descriptionCoveragePct}% (${formatNumber(reposWithDescription)}/${formatNumber(totalRepos)}) documented. Missed ${formatCategoryPoints(15 - descriptionPoints)} pts (${formatNumber(reposWithoutDescription)} missing descriptions).`;

    // 6. Recent Activity within 90 Days (25 pts, zero-repo safe)
    const activityRatio = totalRepos > 0 ? activeRepos90d / totalRepos : 0;
    const activityRatioPct = Math.round(activityRatio * 100);
    const activityPoints = totalRepos > 0 ? activityRatio * 25 : 0;
    const olderRepos90d = totalRepos - activeRepos90d;
    const activityDetail =
      totalRepos === 0
        ? "Awarded 0/25: No public repositories to evaluate recent updates."
        : activeRepos90d === totalRepos
          ? `Awarded 25/25: 100% (${formatNumber(activeRepos90d)}/${formatNumber(totalRepos)}) updated in the last ${RECENT_WINDOW_DAYS} days.`
          : `Awarded ${formatCategoryPoints(activityPoints)}/25: ${activityRatioPct}% (${formatNumber(activeRepos90d)}/${formatNumber(totalRepos)}) updated within ${RECENT_WINDOW_DAYS} days. Missed ${formatCategoryPoints(25 - activityPoints)} pts.`;

    const categories = [
      {
        id: "profile-completeness",
        label: "Profile Completeness",
        points: completenessPoints,
        maxPoints: 20,
        detail: completenessDetail,
      },
      {
        id: "bio",
        label: "Bio Availability",
        points: bioPoints,
        maxPoints: 10,
        detail: bioDetail,
      },
      {
        id: "repo-count",
        label: "Repository Count",
        points: repoCountPoints,
        maxPoints: 15,
        detail: repoCountDetail,
      },
      {
        id: "stars",
        label: "Stars Received",
        points: starsPoints,
        maxPoints: 15,
        detail: starsDetail,
      },
      {
        id: "descriptions",
        label: "Repository Descriptions",
        points: descriptionPoints,
        maxPoints: 15,
        detail: descriptionDetail,
      },
      {
        id: "recent-activity",
        label: "Recent Activity (90 Days)",
        points: activityPoints,
        maxPoints: 25,
        detail: activityDetail,
      },
    ];

    const rawTotal = categories.reduce((sum, cat) => sum + cat.points, 0);
    const totalScore = Math.min(100, Math.max(0, Math.round(rawTotal)));
    const tier = classifyScoreTier(totalScore);

    return {
      totalScore,
      rawTotal,
      tier,
      categories,
      metrics: {
        totalRepos,
        totalStars,
        totalForks,
        reposWithDescription,
        reposWithoutDescription,
        descriptionCoveragePct,
        activeRepos90d,
        olderRepos90d,
        activityRatioPct,
        latestUpdatedIso: latestUpdatedMs !== null ? new Date(latestUpdatedMs).toISOString() : null,
        hasBio,
        hasWebsite: fieldChecks[3].present,
        missingMetadataFields: fieldChecks.filter((f) => f.label !== "Website" && !f.present).map((f) => f.label),
        forkedReposCount,
      },
    };
  }

  function computeLanguageDistribution(repos) {
    const safeRepos = Array.isArray(repos) ? repos : [];
    const total = safeRepos.length;
    if (total === 0) {
      return { distinctLanguages: 0, items: [] };
    }

    const counts = new Map();
    const namedLanguages = new Set();

    for (const repo of safeRepos) {
      const rawLang = repo && typeof repo.language === "string" ? repo.language.trim() : "";
      const label = rawLang || "Unspecified";
      if (rawLang) namedLanguages.add(rawLang);
      counts.set(label, (counts.get(label) || 0) + 1);
    }

    const sorted = Array.from(counts.entries())
      .map(([name, count]) => ({
        name,
        count,
        percentage: (count / total) * 100,
      }))
      .sort((a, b) => {
        if (a.name === "Unspecified" && b.name !== "Unspecified") return 1;
        if (b.name === "Unspecified" && a.name !== "Unspecified") return -1;
        return b.count - a.count;
      });

    let displayItems = sorted;
    if (sorted.length > 8) {
      const top = sorted.slice(0, 7);
      const rest = sorted.slice(7);
      const otherCount = rest.reduce((acc, item) => acc + item.count, 0);
      displayItems = [
        ...top,
        {
          name: "Other",
          count: otherCount,
          percentage: (otherCount / total) * 100,
        },
      ];
    }

    const coloredItems = displayItems.map((item, idx) => ({
      ...item,
      color: LANGUAGE_COLORS[item.name] || FALLBACK_CHART_PALETTE[idx % FALLBACK_CHART_PALETTE.length],
    }));

    return {
      distinctLanguages: namedLanguages.size,
      items: coloredItems,
    };
  }

  /* --------------------------------------------------------------------------
     6. Dynamic Recommendation Engine (Phase 6)
     -------------------------------------------------------------------------- */

  function generateRecommendations(profile, repos, analysis) {
    const safeRepos = Array.isArray(repos) ? repos : [];
    const m = analysis.metrics;
    const recommendations = [];
    const seenIds = new Set();

    function addRec(id, priority, title, reason) {
      if (seenIds.has(id)) return;
      seenIds.add(id);
      recommendations.push({ id, priority, title, reason });
    }

    if (!m.hasBio) {
      addRec(
        "missing-bio",
        "High",
        "Add a concise developer bio",
        "Visitors scan your bio first to understand your focus areas and primary stack. Adding a clear bio immediately earns 10/10 in the Bio category."
      );
    }

    if (m.totalRepos === 0) {
      addRec(
        "no-repositories",
        "High",
        "Publish public repositories to showcase your work",
        "This profile currently has 0 public repositories. Sharing practical, documented projects lets reviewers inspect real code and increases Repo Count, Descriptions, and Activity scores."
      );
    } else if (m.totalRepos < 6) {
      addRec(
        "few-repositories",
        "Medium",
        "Expand your portfolio of public repositories",
        `You currently have ${m.totalRepos} public repositor${m.totalRepos === 1 ? "y" : "ies"}. Publishing ${6 - m.totalRepos} more well-scoped project(s) unlocks the full 15/15 Repository Count score and demonstrates breadth.`
      );
    }

    if (!m.hasWebsite) {
      addRec(
        "missing-website",
        m.totalRepos === 0 ? "High" : "Medium",
        "Add a portfolio, blog, or personal website link",
        "A valid website URL connects visitors to live demos, writing, or case studies and adds 4 points to Profile Completeness."
      );
    }

    if (m.missingMetadataFields.length > 0) {
      addRec(
        "missing-profile-fields",
        m.missingMetadataFields.length >= 2 ? "Medium" : "Low",
        `Complete missing profile fields (${m.missingMetadataFields.join(", ")})`,
        `Adding ${m.missingMetadataFields.join(", ")} gives technical reviewers helpful context and recovers ${m.missingMetadataFields.length * 4} Profile Completeness points.`
      );
    }

    if (m.totalRepos > 0 && m.reposWithoutDescription > 0) {
      const sampleMissing = safeRepos
        .filter((r) => !r.description || !String(r.description).trim())
        .slice(0, 3)
        .map((r) => r.name)
        .filter(Boolean);
      const sampleText = sampleMissing.length ? ` (e.g., ${sampleMissing.join(", ")})` : "";
      addRec(
        "missing-descriptions",
        m.descriptionCoveragePct < 50 ? "High" : "Medium",
        "Add one-line descriptions to undocumented repositories",
        `${formatNumber(m.reposWithoutDescription)} of ${formatNumber(m.totalRepos)} analyzed repositories lack descriptions${sampleText}. Clear summaries help reviewers grasp what each project does before clicking.`
      );
    }

    if (m.totalRepos > 0 && m.activeRepos90d === 0) {
      addRec(
        "inactive-repositories",
        "High",
        "Refresh or maintain existing repositories",
        `None of your ${formatNumber(m.totalRepos)} public repositories were updated in the last ${RECENT_WINDOW_DAYS} days. Updating dependencies, READMEs, or ongoing work signals active maintenance (worth up to 25 points).`
      );
    } else if (m.totalRepos > 0 && m.activityRatioPct < 35) {
      addRec(
        "low-recent-activity",
        "Medium",
        "Increase recent maintenance across key projects",
        `Only ${m.activityRatioPct}% (${formatNumber(m.activeRepos90d)}/${formatNumber(m.totalRepos)}) of repositories show updates in the last ${RECENT_WINDOW_DAYS} days. Archiving stale experiments or updating active repos improves your recency ratio.`
      );
    }

    if (m.totalRepos > 0 && m.totalStars < 5) {
      addRec(
        "low-stars",
        m.totalStars === 0 ? "Medium" : "Low",
        "Improve project READMEs and visibility",
        `Your repositories currently have ${m.totalStars} star(s). Adding clear setup steps, usage examples, and screenshots makes projects easier for other developers to discover and star.`
      );
    }

    if (m.totalRepos >= 3 && m.forkedReposCount === m.totalRepos) {
      addRec(
        "all-forks",
        "Medium",
        "Highlight original standalone projects alongside forks",
        "All analyzed public repositories are forks. Creating or publishing original repositories makes it easier for visitors to identify your own architecture and code."
      );
    }

    if (recommendations.length === 0) {
      addRec(
        "maintain-excellence",
        "Low",
        "Keep pinned repositories and READMEs current",
        "Your public profile fields, documentation coverage, and recent activity are already in great shape. Keep your top 6 pinned repositories aligned with your current focus."
      );
    }

    const priorityRank = { High: 0, Medium: 1, Low: 2 };
    recommendations.sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]);
    return recommendations;
  }

  /* --------------------------------------------------------------------------
     7. Safe DOM Rendering, Charts (Phase 7) & UI State Transitions
     -------------------------------------------------------------------------- */

  function setBusyState(isBusy) {
    if (dom.analyzeBtn) dom.analyzeBtn.disabled = isBusy;
    if (dom.analyzeBtnLabel) {
      dom.analyzeBtnLabel.textContent = isBusy ? "Analyzing..." : "Analyze Profile";
    }
    if (dom.analyzeBtnSpinner) dom.analyzeBtnSpinner.hidden = !isBusy;
  }

  function showEmptyState() {
    dom.emptyState.hidden = false;
    dom.loadingState.hidden = true;
    dom.errorState.hidden = true;
    dom.dashboardResults.hidden = true;
  }

  function showLoadingState(username) {
    dom.emptyState.hidden = true;
    dom.loadingState.hidden = false;
    dom.errorState.hidden = true;
    dom.dashboardResults.hidden = true;
    dom.loadingTitle.textContent = `Fetching @${username} from GitHub...`;
    dom.loadingProgress.textContent = "Requesting public profile details.";
  }

  function showErrorState(title, message, detail = "") {
    dom.emptyState.hidden = true;
    dom.loadingState.hidden = true;
    dom.errorState.hidden = false;
    dom.dashboardResults.hidden = true;

    dom.errorTitle.textContent = title;
    dom.errorMessage.textContent = message;

    if (detail) {
      dom.errorDetail.textContent = detail;
      dom.errorDetail.hidden = false;
    } else {
      dom.errorDetail.textContent = "";
      dom.errorDetail.hidden = true;
    }
  }

  function createRepoCard(repo) {
    const card = document.createElement("article");
    card.className = "repo-card";

    const topRow = document.createElement("div");
    topRow.className = "repo-top-row";

    const safeRepoUrl = sanitizeExternalUrl(repo.html_url);
    if (safeRepoUrl) {
      const link = document.createElement("a");
      link.className = "repo-name-link";
      link.href = safeRepoUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = repo.name || "unnamed-repository";
      topRow.appendChild(link);
    } else {
      const nameSpan = document.createElement("span");
      nameSpan.className = "repo-name-link";
      nameSpan.textContent = repo.name || "unnamed-repository";
      topRow.appendChild(nameSpan);
    }

    if (repo.fork) {
      const forkBadge = document.createElement("span");
      forkBadge.className = "repo-fork-badge";
      forkBadge.textContent = "Fork";
      topRow.appendChild(forkBadge);
    }

    const description = document.createElement("p");
    description.className = "repo-description";
    if (repo.description && repo.description.trim()) {
      description.textContent = repo.description.trim();
    } else {
      description.textContent = "No description provided.";
      description.classList.add("is-missing");
    }

    const metaRow = document.createElement("div");
    metaRow.className = "repo-meta-row";

    if (repo.language) {
      const langWrap = document.createElement("span");
      langWrap.className = "repo-lang";

      const swatch = document.createElement("span");
      swatch.className = "language-swatch";
      swatch.style.backgroundColor = LANGUAGE_COLORS[repo.language] || "#8b5cf6";

      const langText = document.createElement("span");
      langText.textContent = repo.language;

      langWrap.appendChild(swatch);
      langWrap.appendChild(langText);
      metaRow.appendChild(langWrap);
    }

    const starsEl = document.createElement("span");
    starsEl.textContent = `★ ${formatNumber(repo.stargazers_count)}`;
    metaRow.appendChild(starsEl);

    const forksEl = document.createElement("span");
    forksEl.textContent = `⑂ ${formatNumber(repo.forks_count)}`;
    metaRow.appendChild(forksEl);

    const updatedEl = document.createElement("span");
    updatedEl.textContent = `Updated ${formatDate(repo.updated_at)}`;
    metaRow.appendChild(updatedEl);

    card.appendChild(topRow);
    card.appendChild(description);
    card.appendChild(metaRow);
    return card;
  }

  function renderRepoList(container, repos, emptyMessage) {
    container.replaceChildren();
    if (!repos.length) {
      const note = document.createElement("p");
      note.className = "empty-repos-note";
      note.textContent = emptyMessage;
      container.appendChild(note);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const repo of repos) {
      fragment.appendChild(createRepoCard(repo));
    }
    container.appendChild(fragment);
  }

  function renderProfileAndRepos(profile, repos, pagesFetched, cacheInfo = null) {
    const summary = summarizeRepositories(repos);
    const reportedPublicRepos =
      typeof profile.public_repos === "number" ? profile.public_repos : repos.length;

    // Analysis Meta Bar
    dom.analyzedReposCount.textContent = `${formatNumber(repos.length)} / ${formatNumber(reportedPublicRepos)}`;
    if (cacheInfo && cacheInfo.fromCache) {
      const savedCount = cacheInfo.requestsSaved || 1;
      dom.analysisScopeNote.textContent = `Loaded from temporary cache (${formatNumber(repos.length)} repos, ${savedCount} API call${savedCount === 1 ? "" : "s"} saved • expires in ${cacheInfo.minutesRemaining} min)`;
      const cachedDate = new Date(cacheInfo.cachedAtMs || Date.now());
      dom.analysisTimestamp.dateTime = cachedDate.toISOString();
      dom.analysisTimestamp.textContent =
        cachedDate.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }) + " (cached)";
    } else {
      dom.analysisScopeNote.textContent =
        pagesFetched > 0
          ? `Fetched ${formatNumber(repos.length)} public repositories across ${pagesFetched} API page(s)`
          : "Account has 0 public repositories";
      const now = new Date();
      dom.analysisTimestamp.dateTime = now.toISOString();
      dom.analysisTimestamp.textContent = now.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    }

    // Profile Overview
    const displayName = profile.name && profile.name.trim() ? profile.name.trim() : profile.login;
    const safeAvatarUrl = sanitizeExternalUrl(profile.avatar_url);
    dom.profileAvatar.dataset.fallbackLabel = displayName || profile.login || "G";
    if (safeAvatarUrl) {
      dom.profileAvatar.dataset.fallbackApplied = "false";
      dom.profileAvatar.alt = `${profile.login}'s GitHub avatar`;
      dom.profileAvatar.src = safeAvatarUrl;
    } else {
      dom.profileAvatar.dataset.fallbackApplied = "true";
      dom.profileAvatar.alt = `${profile.login}'s default avatar`;
      dom.profileAvatar.src = createFallbackAvatarDataUrl(displayName || profile.login);
    }
    dom.profileHeading.textContent = displayName;

    const safeProfileUrl = sanitizeExternalUrl(profile.html_url) || "#";
    dom.profileUsernameLink.textContent = `@${profile.login}`;
    dom.profileUsernameLink.href = safeProfileUrl;
    dom.visitGithubBtn.href = safeProfileUrl;

    if (profile.bio && profile.bio.trim()) {
      dom.profileBio.textContent = profile.bio.trim();
      dom.profileBio.classList.remove("is-missing");
    } else {
      dom.profileBio.textContent = "No bio provided on this GitHub profile.";
      dom.profileBio.classList.add("is-missing");
    }

    dom.profileLocation.textContent =
      profile.location && profile.location.trim() ? profile.location.trim() : "Not provided";
    dom.profileCompany.textContent =
      profile.company && profile.company.trim() ? profile.company.trim() : "Not provided";

    const safeBlogUrl = sanitizeExternalUrl(profile.blog, true);
    if (safeBlogUrl) {
      dom.profileWebsiteLink.href = safeBlogUrl;
      dom.profileWebsiteLink.textContent = profile.blog.trim();
      dom.profileWebsiteLink.hidden = false;
      dom.profileWebsiteMissing.hidden = true;
    } else {
      dom.profileWebsiteLink.removeAttribute("href");
      dom.profileWebsiteLink.textContent = "";
      dom.profileWebsiteLink.hidden = true;
      dom.profileWebsiteMissing.hidden = false;
    }

    dom.profileJoined.dateTime = profile.created_at || "";
    dom.profileJoined.textContent = formatDate(profile.created_at);

    // Statistics Cards
    dom.statPublicRepos.textContent = formatNumber(reportedPublicRepos);
    dom.statReposSub.textContent = `${formatNumber(repos.length)} repositories analyzed`;
    dom.statTotalStars.textContent = formatNumber(summary.totalStars);
    dom.statTotalForks.textContent = formatNumber(summary.totalForks);
    dom.statFollowers.textContent = formatNumber(profile.followers);
    dom.statFollowingSub.textContent = `${formatNumber(profile.following)} following`;

    // Popular & Recently Updated Repositories
    renderRepoList(
      dom.popularReposList,
      summary.popularRepos,
      "This account has no public repositories to rank."
    );
    renderRepoList(
      dom.recentReposList,
      summary.recentRepos,
      "This account has no public repositories with recent activity."
    );

    // Phases 5–7: Score, Recommendations, and Analytics Charts
    const analysis = analyzeProfile(profile, repos);
    const recommendations = generateRecommendations(profile, repos, analysis);

    renderScoreSection(analysis);
    renderLanguageDistribution(repos);
    renderTopStarsChart(summary.popularRepos);
    renderActivityAndDocumentation(analysis);
    renderSuggestions(recommendations);

    if (dom.scoringSection) dom.scoringSection.hidden = false;
    if (dom.analyticsSection) dom.analyticsSection.hidden = false;
    if (dom.suggestionsSection) dom.suggestionsSection.hidden = false;

    dom.emptyState.hidden = true;
    dom.loadingState.hidden = true;
    dom.errorState.hidden = true;
    dom.dashboardResults.hidden = false;
    setActiveNavLink("#profile-overview");
  }

  function renderScoreSection(analysis) {
    const { totalScore, rawTotal, tier, categories } = analysis;

    if (dom.overallScoreValue) {
      dom.overallScoreValue.textContent = String(totalScore);
    }

    if (dom.scoreTierBadge) {
      dom.scoreTierBadge.textContent = tier.label;
      dom.scoreTierBadge.classList.remove("tier-strong", "tier-needs-work", "tier-poor");
      if (tier.className) {
        dom.scoreTierBadge.classList.add(tier.className);
      }
    }

    if (dom.scoreCalculationSummary) {
      const exactSum = formatCategoryPoints(rawTotal);
      dom.scoreCalculationSummary.textContent =
        exactSum === String(totalScore)
          ? `Sum of 6 weighted categories: ${totalScore} / 100.`
          : `Sum of 6 weighted categories: ${exactSum} / 100 (rounded to ${totalScore}).`;
    }

    if (dom.scoreGaugeArc) {
      const targetOffset = SCORE_GAUGE_CIRCUMFERENCE * (1 - totalScore / 100);
      dom.scoreGaugeArc.style.strokeDasharray = SCORE_GAUGE_CIRCUMFERENCE.toFixed(2);
      if (typeof requestAnimationFrame === "function") {
        dom.scoreGaugeArc.style.strokeDashoffset = SCORE_GAUGE_CIRCUMFERENCE.toFixed(2);
        requestAnimationFrame(() => {
          dom.scoreGaugeArc.style.strokeDashoffset = targetOffset.toFixed(2);
        });
      } else {
        dom.scoreGaugeArc.style.strokeDashoffset = targetOffset.toFixed(2);
      }
    }

    if (dom.scoreBreakdownList) {
      dom.scoreBreakdownList.replaceChildren();
      const fragment = document.createDocumentFragment();

      for (const cat of categories) {
        const li = document.createElement("li");
        li.className = "breakdown-item";

        const row = document.createElement("div");
        row.className = "breakdown-row";

        const label = document.createElement("span");
        label.className = "breakdown-label";
        label.textContent = cat.label;

        const pts = document.createElement("span");
        pts.className = "breakdown-points";
        pts.textContent = `${formatCategoryPoints(cat.points)} / ${cat.maxPoints}`;

        row.appendChild(label);
        row.appendChild(pts);

        const track = document.createElement("div");
        track.className = "progress-track";

        const fill = document.createElement("div");
        fill.className = "progress-fill";
        const pct = Math.min(100, Math.max(0, (cat.points / cat.maxPoints) * 100));
        fill.style.width = `${pct.toFixed(1)}%`;
        track.appendChild(fill);

        const detail = document.createElement("span");
        detail.className = "breakdown-detail";
        detail.textContent = cat.detail;

        li.appendChild(row);
        li.appendChild(track);
        li.appendChild(detail);
        fragment.appendChild(li);
      }

      dom.scoreBreakdownList.appendChild(fragment);
    }
  }

  function renderLanguageDistribution(repos) {
    const { distinctLanguages, items } = computeLanguageDistribution(repos);

    if (dom.languageCountBadge) {
      dom.languageCountBadge.textContent = `${distinctLanguages} language${distinctLanguages === 1 ? "" : "s"}`;
    }

    if (dom.languageBarContainer) {
      dom.languageBarContainer.replaceChildren();
      for (const item of items) {
        const seg = document.createElement("div");
        seg.className = "language-bar-segment";
        seg.style.width = `${item.percentage.toFixed(2)}%`;
        seg.style.backgroundColor = item.color;
        seg.title = `${item.name}: ${item.count} (${item.percentage.toFixed(1)}%)`;
        dom.languageBarContainer.appendChild(seg);
      }
    }

    if (dom.languageDistributionList) {
      dom.languageDistributionList.replaceChildren();
      if (items.length === 0) {
        const emptyLi = document.createElement("li");
        emptyLi.className = "language-stat";
        emptyLi.textContent = "No public repositories available to compute language distribution.";
        dom.languageDistributionList.appendChild(emptyLi);
        return;
      }

      const fragment = document.createDocumentFragment();
      for (const item of items) {
        const li = document.createElement("li");
        li.className = "language-legend-item";

        const nameWrap = document.createElement("span");
        nameWrap.className = "language-name-wrap";

        const swatch = document.createElement("span");
        swatch.className = "language-swatch";
        swatch.style.backgroundColor = item.color;

        const name = document.createElement("span");
        name.className = "language-name";
        name.textContent = item.name;

        nameWrap.appendChild(swatch);
        nameWrap.appendChild(name);

        const stat = document.createElement("span");
        stat.className = "language-stat";
        stat.textContent = `${item.count} (${item.percentage.toFixed(1)}%)`;

        li.appendChild(nameWrap);
        li.appendChild(stat);
        fragment.appendChild(li);
      }
      dom.languageDistributionList.appendChild(fragment);
    }
  }

  function renderTopStarsChart(popularRepos) {
    if (!dom.topStarsSvg || !dom.topStarsEmpty) return;
    dom.topStarsSvg.replaceChildren();

    const charted = (popularRepos || []).filter((r) => (Number(r.stargazers_count) || 0) > 0);
    if (charted.length === 0) {
      dom.topStarsSvg.hidden = true;
      dom.topStarsEmpty.hidden = false;
      return;
    }

    dom.topStarsSvg.hidden = false;
    dom.topStarsEmpty.hidden = true;

    const width = 460;
    const rowHeight = 38;
    const topPad = 10;
    const height = topPad * 2 + charted.length * rowHeight;
    const labelX = 128;
    const barStartX = 138;
    const maxBarWidth = 216;
    const maxStars = Math.max(...charted.map((r) => Number(r.stargazers_count) || 0), 1);

    dom.topStarsSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const defs = document.createElementNS(SVG_NS, "defs");
    const grad = document.createElementNS(SVG_NS, "linearGradient");
    grad.setAttribute("id", "topStarsBarGrad");
    grad.setAttribute("x1", "0%");
    grad.setAttribute("y1", "0%");
    grad.setAttribute("x2", "100%");
    grad.setAttribute("y2", "0%");

    const stop1 = document.createElementNS(SVG_NS, "stop");
    stop1.setAttribute("offset", "0%");
    stop1.setAttribute("stop-color", "#8b5cf6");
    const stop2 = document.createElementNS(SVG_NS, "stop");
    stop2.setAttribute("offset", "100%");
    stop2.setAttribute("stop-color", "#10b981");
    grad.appendChild(stop1);
    grad.appendChild(stop2);
    defs.appendChild(grad);
    dom.topStarsSvg.appendChild(defs);

    charted.forEach((repo, idx) => {
      const stars = Number(repo.stargazers_count) || 0;
      const y = topPad + idx * rowHeight;
      const barWidth = Math.max(6, (stars / maxStars) * maxBarWidth);
      const rawName = repo.name || "repo";
      const shortName = rawName.length > 15 ? rawName.slice(0, 14) + "…" : rawName;

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("x", String(labelX));
      label.setAttribute("y", String(y + 20));
      label.setAttribute("text-anchor", "end");
      label.setAttribute("fill", "#e4e4e7");
      label.setAttribute("font-size", "12.5");
      label.setAttribute("font-family", "var(--font-mono)");
      label.textContent = shortName;

      const track = document.createElementNS(SVG_NS, "rect");
      track.setAttribute("x", String(barStartX));
      track.setAttribute("y", String(y + 7));
      track.setAttribute("width", String(maxBarWidth));
      track.setAttribute("height", "16");
      track.setAttribute("rx", "6");
      track.setAttribute("fill", "rgba(255, 255, 255, 0.06)");

      const bar = document.createElementNS(SVG_NS, "rect");
      bar.setAttribute("x", String(barStartX));
      bar.setAttribute("y", String(y + 7));
      bar.setAttribute("width", barWidth.toFixed(1));
      bar.setAttribute("height", "16");
      bar.setAttribute("rx", "6");
      bar.setAttribute("fill", "url(#topStarsBarGrad)");

      const valueText = document.createElementNS(SVG_NS, "text");
      valueText.setAttribute("x", String(barStartX + maxBarWidth + 10));
      valueText.setAttribute("y", String(y + 20));
      valueText.setAttribute("fill", "#c4c4cc");
      valueText.setAttribute("font-size", "12.5");
      valueText.setAttribute("font-family", "var(--font-mono)");
      valueText.textContent = `★ ${formatNumber(stars)}`;

      dom.topStarsSvg.appendChild(label);
      dom.topStarsSvg.appendChild(track);
      dom.topStarsSvg.appendChild(bar);
      dom.topStarsSvg.appendChild(valueText);
    });
  }

  function renderActivityAndDocumentation(analysis) {
    const m = analysis.metrics;

    if (dom.activityStatusPill) {
      dom.activityStatusPill.textContent = `${m.activityRatioPct}% active`;
    }
    if (dom.activityActiveCount) {
      dom.activityActiveCount.textContent = formatNumber(m.activeRepos90d);
    }
    if (dom.activityOlderCount) {
      dom.activityOlderCount.textContent = formatNumber(m.olderRepos90d);
    }
    if (dom.activityLatestDate) {
      dom.activityLatestDate.textContent = m.latestUpdatedIso
        ? formatDate(m.latestUpdatedIso)
        : "No updates";
    }
    if (dom.activityRatioText) {
      dom.activityRatioText.textContent = `${m.activityRatioPct}%`;
    }
    if (dom.activityRatioFill) {
      dom.activityRatioFill.style.width = `${m.activityRatioPct}%`;
    }

    if (dom.descriptionsStatusPill) {
      dom.descriptionsStatusPill.textContent = `${m.descriptionCoveragePct}% documented`;
    }
    if (dom.descriptionsWithCount) {
      dom.descriptionsWithCount.textContent = formatNumber(m.reposWithDescription);
    }
    if (dom.descriptionsMissingCount) {
      dom.descriptionsMissingCount.textContent = formatNumber(m.reposWithoutDescription);
    }
    if (dom.descriptionsTotalCount) {
      dom.descriptionsTotalCount.textContent = formatNumber(m.totalRepos);
    }
    if (dom.descriptionsRatioText) {
      dom.descriptionsRatioText.textContent = `${m.descriptionCoveragePct}%`;
    }
    if (dom.descriptionsRatioFill) {
      dom.descriptionsRatioFill.style.width = `${m.descriptionCoveragePct}%`;
    }
  }

  function renderSuggestions(recommendations) {
    if (!dom.suggestionsList) return;
    dom.suggestionsList.replaceChildren();

    const fragment = document.createDocumentFragment();
    for (const rec of recommendations) {
      const li = document.createElement("li");
      li.className = "suggestion-card";

      const header = document.createElement("div");
      header.className = "suggestion-header";

      const title = document.createElement("h3");
      title.className = "suggestion-title";
      title.textContent = rec.title;

      const pill = document.createElement("span");
      pill.className = `priority-pill priority-${rec.priority.toLowerCase()}`;
      pill.textContent = rec.priority;

      header.appendChild(title);
      header.appendChild(pill);

      const body = document.createElement("p");
      body.className = "suggestion-body";
      body.textContent = rec.reason;

      li.appendChild(header);
      li.appendChild(body);
      fragment.appendChild(li);
    }

    dom.suggestionsList.appendChild(fragment);
  }

  /* --------------------------------------------------------------------------
     6. Main Search Controller
     -------------------------------------------------------------------------- */

  async function runAnalysis(rawUsername) {
    const check = validateUsername(rawUsername);
    if (!check.valid) {
      dom.inputFeedback.textContent = check.error;
      dom.usernameInput.focus();
      return;
    }

    const username = check.value;
    dom.inputFeedback.textContent = "";

    // Reuse 5-minute session-only in-memory cache for repeated analyses (saves 100% of API calls)
    const cached = getCachedAnalysis(username);
    if (cached) {
      if (state.activeController) {
        state.activeController.abort();
        state.activeController = null;
        state.activeUsername = null;
        setBusyState(false);
      }
      state.lastAttemptedUsername = cached.username || username;
      state.apiRequestsSaved += cached.requestsUsed;
      const minutesRemaining = Math.max(1, Math.ceil((cached.expiresAtMs - Date.now()) / 60000));
      renderProfileAndRepos(cached.profile, cached.repos, cached.pagesFetched, {
        fromCache: true,
        requestsSaved: cached.requestsUsed,
        minutesRemaining,
        cachedAtMs: cached.cachedAtMs,
      });
      return;
    }

    // Prevent duplicate concurrent requests for the exact same username
    if (
      state.activeController &&
      state.activeUsername &&
      state.activeUsername.toLowerCase() === username.toLowerCase()
    ) {
      return;
    }

    // Check known rate-limit state before starting requests; never retry exhausted 403s
    if (state.rateLimit.remaining === 0) {
      const resetMs = state.rateLimit.resetEpochSeconds
        ? state.rateLimit.resetEpochSeconds * 1000
        : null;
      if (!resetMs || Date.now() < resetMs) {
        const resetHint = formatResetTime(state.rateLimit.resetEpochSeconds);
        state.lastAttemptedUsername = username;
        showErrorState(
          "GitHub API rate limit reached",
          `Unauthenticated requests are capped at 60/hour per IP and 0 requests remain. Quota resets ${resetHint}.`,
          "Blocked before sending a doomed request so quota is not retried automatically."
        );
        return;
      }
      // Hourly window elapsed: clear stale 0 remaining so a fresh attempt can proceed
      state.rateLimit.remaining = null;
      renderRateLimitBadge();
    }

    // Cancel any previous in-flight request for a different username
    if (state.activeController) {
      state.activeController.abort();
    }

    const controller = new AbortController();
    state.activeController = controller;
    state.activeUsername = username;
    state.lastAttemptedUsername = username;

    setBusyState(true);
    showLoadingState(username);

    try {
      const profile = await fetchUserProfile(username, controller.signal);

      if (controller.signal.aborted) return;

      const repoCount = typeof profile.public_repos === "number" ? profile.public_repos : 0;
      dom.loadingProgress.textContent =
        repoCount === 0
          ? "Profile loaded. Account reports 0 public repositories."
          : `Profile loaded. Retrieving ${formatNumber(repoCount)} public repositories...`;

      const { repos, pagesFetched } = await fetchAllRepositories(
        profile,
        controller.signal,
        (currentPage, fetchedSoFar, expectedTotal) => {
          const totalText = expectedTotal !== null ? ` of ~${formatNumber(expectedTotal)}` : "";
          dom.loadingProgress.textContent = `Loading repositories page ${currentPage} (${formatNumber(fetchedSoFar)}${totalText} fetched)...`;
        }
      );

      if (controller.signal.aborted) return;

      setCachedAnalysis(username, profile, repos, pagesFetched);
      if (profile.login && profile.login.toLowerCase() !== username.toLowerCase()) {
        setCachedAnalysis(profile.login, profile, repos, pagesFetched);
      }

      renderProfileAndRepos(profile, repos, pagesFetched);
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      if (err instanceof GitHubApiError) {
        showErrorState(err.title, err.message, err.detail);
      } else {
        showErrorState(
          "Unexpected application error",
          "An unexpected error occurred while processing the GitHub response.",
          err && err.message ? err.message : ""
        );
      }
    } finally {
      if (state.activeController === controller) {
        state.activeController = null;
        state.activeUsername = null;
        setBusyState(false);
      }
    }
  }

  /* --------------------------------------------------------------------------
     7. Event Listeners & Initialization
     -------------------------------------------------------------------------- */

  function syncClearButton() {
    if (!dom.clearBtn || !dom.usernameInput) return;
    dom.clearBtn.hidden = dom.usernameInput.value.trim().length === 0;
  }

  dom.usernameInput.addEventListener("input", () => {
    syncClearButton();
    dom.inputFeedback.textContent = "";
  });

  dom.clearBtn.addEventListener("click", () => {
    dom.usernameInput.value = "";
    syncClearButton();
    dom.inputFeedback.textContent = "";
    dom.usernameInput.focus();
  });

  dom.sampleChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      const sample = chip.dataset.username || "";
      dom.usernameInput.value = sample;
      syncClearButton();
      runAnalysis(sample);
    });
  });

  dom.form.addEventListener("submit", (event) => {
    event.preventDefault();
    runAnalysis(dom.usernameInput.value);
  });

  dom.cancelRequestBtn.addEventListener("click", () => {
    if (state.activeController) {
      state.activeController.abort();
      state.activeController = null;
      state.activeUsername = null;
      setBusyState(false);
      showEmptyState();
      dom.inputFeedback.textContent = "Analysis cancelled.";
    }
  });

  dom.retryBtn.addEventListener("click", () => {
    if (state.lastAttemptedUsername) {
      runAnalysis(state.lastAttemptedUsername);
    } else {
      showEmptyState();
      dom.usernameInput.focus();
    }
  });

  function setActiveNavLink(hashTarget) {
    dom.navLinks.forEach((link) => {
      const isMatch = link.getAttribute("href") === hashTarget;
      if (isMatch) {
        link.classList.add("is-active");
        link.setAttribute("aria-current", "true");
      } else {
        link.classList.remove("is-active");
        link.removeAttribute("aria-current");
      }
    });
  }

  if (dom.profileAvatar) {
    dom.profileAvatar.addEventListener("error", () => {
      if (dom.profileAvatar.dataset.fallbackApplied === "true") return;
      dom.profileAvatar.dataset.fallbackApplied = "true";
      const label = dom.profileAvatar.dataset.fallbackLabel || "GitHub";
      dom.profileAvatar.alt = `${label} fallback avatar`;
      dom.profileAvatar.src = createFallbackAvatarDataUrl(label);
    });
  }

  dom.navLinks.forEach((link) => {
    link.addEventListener("click", (event) => {
      if (dom.dashboardResults.hidden) {
        event.preventDefault();
        dom.usernameInput.focus();
        dom.inputFeedback.textContent = "Analyze a GitHub username first to inspect dashboard sections.";
        return;
      }
      const targetHash = link.getAttribute("href");
      if (targetHash) {
        setActiveNavLink(targetHash);
      }
    });
  });

  if (typeof IntersectionObserver === "function") {
    const trackedSections = [
      document.getElementById("profile-overview"),
      document.getElementById("scoring-section"),
      document.getElementById("analytics-section"),
      document.getElementById("repositories-section"),
      document.getElementById("suggestions-section"),
    ].filter(Boolean);

    if (trackedSections.length > 0) {
      const sectionObserver = new IntersectionObserver(
        (entries) => {
          if (dom.dashboardResults.hidden) return;
          for (const entry of entries) {
            if (entry.isIntersecting) {
              setActiveNavLink(`#${entry.target.id}`);
              break;
            }
          }
        },
        { rootMargin: "-25% 0px -60% 0px", threshold: 0.01 }
      );
      trackedSections.forEach((sec) => sectionObserver.observe(sec));
    }
  }

  // Expose pure analysis helpers for independent automated testing
  globalThis.ProfileCheckerEngine = {
    validateUsername,
    sanitizeExternalUrl,
    createFallbackAvatarDataUrl,
    parseNextLink,
    summarizeRepositories,
    analyzeProfile,
    computeLanguageDistribution,
    generateRecommendations,
    getCacheStats: () => ({
      entries: profileCache.size,
      apiRequestsSaved: state.apiRequestsSaved,
      ttlMs: CACHE_TTL_MS,
    }),
    clearCache: () => {
      profileCache.clear();
      state.apiRequestsSaved = 0;
    },
  };

  // Initialize UI state
  syncClearButton();
  renderRateLimitBadge();
  showEmptyState();
})();
