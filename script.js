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

    suggestionsSection: document.getElementById("suggestions-section"),
    suggestionsList: document.getElementById("suggestions-list"),

    popularReposList: document.getElementById("popular-repos-list"),
    recentReposList: document.getElementById("recent-repos-list"),
  };

  // Application State
  const state = {
    activeController: null,
    activeUsername: null,
    lastAttemptedUsername: "",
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
    const { limit, remaining } = state.rateLimit;

    dom.rateLimitBadge.classList.remove("is-low", "is-exhausted");
    if (remaining === null || limit === null) {
      dom.rateLimitText.textContent = "API Quota: 60/hr unauth";
      return;
    }

    dom.rateLimitText.textContent = `API Quota: ${remaining}/${limit}`;
    if (remaining === 0) {
      dom.rateLimitBadge.classList.add("is-exhausted");
    } else if (remaining <= 10) {
      dom.rateLimitBadge.classList.add("is-low");
    }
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
     5. Safe DOM Rendering & UI State Transitions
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

  function renderProfileAndRepos(profile, repos, pagesFetched) {
    const summary = summarizeRepositories(repos);
    const reportedPublicRepos =
      typeof profile.public_repos === "number" ? profile.public_repos : repos.length;

    // Analysis Meta Bar
    dom.analyzedReposCount.textContent = `${formatNumber(repos.length)} / ${formatNumber(reportedPublicRepos)}`;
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

    // Profile Overview
    const safeAvatarUrl = sanitizeExternalUrl(profile.avatar_url);
    if (safeAvatarUrl) {
      dom.profileAvatar.src = safeAvatarUrl;
      dom.profileAvatar.alt = `${profile.login}'s GitHub avatar`;
    } else {
      dom.profileAvatar.removeAttribute("src");
      dom.profileAvatar.alt = "GitHub avatar unavailable";
    }

    const displayName = profile.name && profile.name.trim() ? profile.name.trim() : profile.login;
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

    // Hide Phase 5–7 sections until implemented (never display uncomputed placeholder data)
    if (dom.scoringSection) dom.scoringSection.hidden = true;
    if (dom.analyticsSection) dom.analyticsSection.hidden = true;
    if (dom.suggestionsSection) dom.suggestionsSection.hidden = true;

    dom.emptyState.hidden = true;
    dom.loadingState.hidden = true;
    dom.errorState.hidden = true;
    dom.dashboardResults.hidden = false;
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

    // Prevent duplicate concurrent requests for the exact same username
    if (
      state.activeController &&
      state.activeUsername &&
      state.activeUsername.toLowerCase() === username.toLowerCase()
    ) {
      return;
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

  dom.navLinks.forEach((link) => {
    link.addEventListener("click", (event) => {
      if (dom.dashboardResults.hidden) {
        event.preventDefault();
        dom.usernameInput.focus();
        dom.inputFeedback.textContent = "Analyze a GitHub username first to inspect dashboard sections.";
      }
    });
  });

  // Initialize clean Phase 4 UI state
  syncClearButton();
  renderRateLimitBadge();
  showEmptyState();
})();
