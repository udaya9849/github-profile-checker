# ProfilePulse — GitHub Profile First-Impression Checker

A lightweight, zero-dependency client-side developer analytics dashboard that evaluates how complete, well-documented, and active a public GitHub profile appears to first-time visitors using the live **GitHub REST API**.

> **Disclaimer:** This is a custom GitHub profile completeness score, not an official GitHub rating or a measure of programming ability.

---

## Features

- **Live GitHub REST API Integration**: Fetches public profile details (`GET /users/{username}`) and paginates public repositories (`GET /users/{username}/repos?per_page=100&sort=updated`) via RFC 5988 `Link` headers (`rel="next"`).
- **Profile Overview & Key Metrics**: Displays avatar, name, handle, bio, location, company, validated website link, join date, public repository count, analyzed repository count, total stars, total forks, and followers/following counts.
- **100-Point Profile Completeness Score**: Animated SVG circular score gauge, tier badge (`Needs Improvement`, `Fair`, `Good`, `Very Good`, `Excellent`), and a 6-category breakdown explaining awarded and missed points.
- **Dynamic Improvement Recommendations**: Generates prioritized (`High`, `Medium`, `Low`), deduplicated, data-driven action items directly from actual API fields—never hardcoded or fabricated.
- **Repository Analytics & Visualizations**:
  - Programming language distribution (stacked CSS bar + legend)
  - Top 5 repositories by star count (native SVG horizontal bar chart)
  - Recent activity indicators (repositories updated within the last 90 days vs. older)
  - Repository descriptions coverage ratio
  - Popular (top 5 stars) and recently updated (latest 5) repository cards
- **Reliability & Security Safeguards**:
  - 5-minute session-only in-memory response cache for repeated username lookups (cleared automatically on page reload or tab close; never persisted to browser storage)
  - `AbortController` request cancellation (cancels superseded searches and powers the Cancel button)
  - Duplicate concurrent request prevention
  - Rate-limit header tracking (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`)
  - Large-account pagination safeguard (caps at 30 pages / 3,000 repositories and verifies remaining quota before paginating)
  - Partial pagination failure protection (withholds incomplete totals rather than displaying misleading metrics)
  - Safe DOM rendering using `textContent`, strict `http:`/`https:` URL validation, and `rel="noopener noreferrer"`

---

## Screenshots

<!-- Add dashboard screenshots after capturing desktop and mobile views -->
| Desktop Dashboard | Mobile Responsive View |
| :--- | :--- |
| `![Desktop Dashboard Screenshot](docs/screenshot-desktop.png)` | `![Mobile Dashboard Screenshot](docs/screenshot-mobile.png)` |

---

## Technology Stack

- **HTML5** — Semantic landmarks, accessible forms, ARIA live status regions, native SVG elements
- **CSS3** — Custom properties, dark developer-dashboard theme, CSS Grid & Flexbox, responsive breakpoints, skeleton/pulse animations
- **Vanilla JavaScript (ES6+)** — Modular client-side API client, scoring engine, recommendation engine, SVG/CSS chart rendering
- **GitHub REST API** — Unauthenticated public `api.github.com` endpoints (no backend, database, or API keys required)

---

## Folder Structure

```text
github-profile-checker/
├── index.html   # Semantic dashboard layout & accessible UI structure
├── style.css    # Dark developer theme, charts, animations, and responsive rules
├── script.js    # GitHub API client, scoring engine, recommendations, and safe DOM rendering
└── README.md    # Documentation, scoring methodology, limitations, and deployment guide
```

---

## How to Run Locally

Because this is a pure static frontend application with no build step, you can serve it with any local static HTTP server:

### Option 1: Python Built-in Server
```bash
cd github-profile-checker
python -m http.server 8080
```
Open `http://127.0.0.1:8080/` in your browser.

### Option 2: VS Code / Antigravity Live Server
Open `index.html` using a Live Server extension or static file preview.

---

## GitHub API Usage & Rate Limits

- Uses public, unauthenticated endpoints:
  - `GET https://api.github.com/users/{username}`
  - `GET https://api.github.com/users/{username}/repos?per_page=100&sort=updated&page=1`
- Unauthenticated requests to GitHub's REST API are limited to **60 requests per hour per IP address**.
- The top-right **API Quota** indicator reads `X-RateLimit-Remaining`, `X-RateLimit-Limit`, and `X-RateLimit-Reset` headers from every response.
- Before paginating large profiles, the app checks `Math.ceil(public_repos / 100)` against the remaining quota so partial results are never misrepresented as complete.

---

## Scoring Methodology (100 Points Total)

| Category | Max Points | Calculation Rule |
| :--- | :---: | :--- |
| **Profile Completeness** | **20** | 4 pts each for Name, Avatar, Location, valid Website URL, and Company |
| **Bio Availability** | **10** | 10 pts if public bio is present; 0 pts if missing |
| **Repository Count** | **15** | `0` → 0 pts, `1–2` → 5 pts, `3–5` → 10 pts, `6+` → 15 pts |
| **Stars Received** | **15** | `0` → 0, `1–4` → 3, `5–19` → 6, `20–49` → 9, `50–99` → 12, `100+` → 15 pts |
| **Repository Descriptions** | **15** | `(repositories with non-empty description / analyzed repositories) × 15` (0 if 0 repos) |
| **Recent Activity (90 Days)** | **25** | `(repositories updated within last 90 days / analyzed repositories) × 25` (0 if 0 repos) |

Final scores are rounded to the nearest integer and grouped into five tiers:
- **85–100**: Excellent
- **70–84**: Very Good
- **55–69**: Good
- **35–54**: Fair
- **0–34**: Needs Improvement

---

## Limitations

1. **Unauthenticated Rate Limit**: At 60 requests/hour per IP, repeatedly analyzing very large accounts (e.g., 1,000+ repositories requiring 11–12 paginated requests each) will exhaust hourly quota quickly.
2. **Large Account Safeguard**: Pagination is capped at 30 API pages (3,000 public repositories) to avoid exhausting quota or freezing the browser.
3. **Language Scope**: Programming language distribution is computed from each repository's primary `language` field returned by `/users/{username}/repos`, rather than making an additional `/languages` API call per repository.
4. **Public Repositories Only**: Private repositories and organization-owned repositories where the user is only a member are not included in unauthenticated `/users/{username}/repos` results.

---

## Deploying to GitHub Pages

1. Ensure changes are committed and pushed to your `main` branch:
   ```bash
   git status
   git add index.html style.css script.js README.md
   git commit -m "Complete ProfilePulse scoring, recommendations, analytics, and docs"
   git push origin main
   ```
2. On GitHub, open your repository **Settings** → **Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select `main` and `/ (root)`, and click **Save**.
4. GitHub Pages will publish the dashboard at `https://<your-username>.github.io/<repository-name>/`.
