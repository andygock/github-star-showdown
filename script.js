// --- CONFIGURATION ---

// TOP_PROJECT_COUNT: how many repositories to request from GitHub's search API.
// Used when constructing GITHUB_SEARCH_URL to set the `per_page` parameter.
const TOP_PROJECT_COUNT = 500;

// GITHUB_SEARCH_URL: search endpoint to fetch popular repositories sorted by stars.
// Used in startGame() via rateLimitedFetch() to load the initial repository list.
const GITHUB_SEARCH_URL = `https://api.github.com/search/repositories?q=stars:>1&sort=stars&order=desc&per_page=${TOP_PROJECT_COUNT}`;

// GITHUB_REPO_API_URL: base URL for per-repository GitHub API calls (e.g. /repos/{owner}/{repo}).
// Kept for API-based fallbacks or future features (not used for raw README fetches by default).
const GITHUB_REPO_API_URL = "https://api.github.com/repos/";

// --- RATE LIMITER ---

// API_RATE_LIMIT_MS: minimum milliseconds between outgoing fetches enforced by rateLimitedFetch().
// This reduces burst requests and helps avoid hitting GitHub rate limits.
const API_RATE_LIMIT_MS = 250;

// MAX_README_RETRIES: how many times to retry fetching a README on transient failures.
// Used in nextRound() catch handling to decide whether to retry.
const MAX_README_RETRIES = 1;

// RETRY_DELAY_MS: delay in milliseconds between README retry attempts.
// Used together with setTimeout when scheduling a retry of nextRound().
const RETRY_DELAY_MS = 1000;

// MAX_PAIR_ATTEMPTS: how many different project-pair selections to try in one nextRound
// before surfacing an error. This helps auto-skip when READMEs are missing/truncated.
const MAX_PAIR_ATTEMPTS = 5;

let lastApiCallTime = 0;
const apiCallQueue = [];

function rateLimitedFetch(...args) {
  // Some hosts (raw.githubusercontent.com, user-images.githubusercontent.com, camo.githubusercontent.com)
  // serve raw static content via a CDN and are not subject to GitHub API X-RateLimit headers.
  // For these hosts we bypass the request queue to avoid unnecessary delays.
  try {
    const firstArg = args[0];
    const urlStr = typeof firstArg === "string" ? firstArg : firstArg?.url;
    if (urlStr) {
      const hostname = new URL(urlStr).hostname;
      const bypassHosts = [
        "raw.githubusercontent.com",
        "user-images.githubusercontent.com",
        "camo.githubusercontent.com",
      ];
      if (bypassHosts.includes(hostname)) {
        // Direct fetch without queueing/rate-limiting. Still returns the Response so callers behave the same.
        return fetch(...args);
      }
    }
  } catch (e) {
    // If URL parsing fails, fall back to rate-limited behavior below.
  }

  return new Promise((resolve, reject) => {
    const doFetch = async () => {
      try {
        lastApiCallTime = Date.now();
        const res = await fetch(...args);

        try {
          // Read common GitHub rate-limit headers with safe defaults
          const limit = res?.headers?.get("x-ratelimit-limit") ?? "unknown";
          const remaining =
            res?.headers?.get("x-ratelimit-remaining") ?? "unknown";
          const reset = res?.headers?.get("x-ratelimit-reset") ?? null;
          const resource =
            res?.headers?.get("x-ratelimit-resource") ?? "unknown";
          const used = res?.headers?.get("x-ratelimit-used") ?? "unknown";

          // Compute human-friendly reset delta ("X from now") if reset is present
          let resetHuman = "unknown";
          if (reset) {
            const resetSec = parseInt(reset, 10);
            if (!Number.isNaN(resetSec)) {
              const nowSec = Math.floor(Date.now() / 1000);
              let delta = resetSec - nowSec;
              if (delta <= 0) {
                resetHuman = "now";
              } else {
                const days = Math.floor(delta / 86400);
                delta -= days * 86400;
                const hours = Math.floor(delta / 3600);
                delta -= hours * 3600;
                const minutes = Math.floor(delta / 60);
                const seconds = delta - minutes * 60;
                const parts = [];
                if (days) parts.push(`${days}d`);
                if (hours) parts.push(`${hours}h`);
                if (minutes) parts.push(`${minutes}m`);
                if (!days && !hours && !minutes) parts.push(`${seconds}s`);
                resetHuman = parts.join(" ") + " from now";
              }
            }
          }

          // Log header debugging info as a single compact line
          // public api without auth, rate limits approx 1 request per minute at 60m windows
          // console.log(
          //   `GitHub rate-limit: limit=${limit} remaining=${remaining} reset=${reset} (${resetHuman}) resource=${resource} used=${used}`
          // );
        } catch (e) {
          // Don't let logging errors interfere with normal flow
          console.error("Error reading rate-limit headers:", e);
        }

        resolve(res);
      } catch (err) {
        reject(err);
      }
    };
    const now = Date.now();
    const delay = Math.max(0, API_RATE_LIMIT_MS - (now - lastApiCallTime));
    if (delay === 0 && apiCallQueue.length === 0) {
      doFetch();
    } else {
      apiCallQueue.push(() =>
        setTimeout(() => {
          doFetch();
          apiCallQueue.shift();
          if (apiCallQueue.length > 0) apiCallQueue[0]();
        }, delay)
      );
      if (apiCallQueue.length === 1) apiCallQueue[0]();
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  // --- STATE ---
  let repositories = [];
  let currentProjects = [];
  let score = { correct: 0, wrong: 0 };
  // Keep track of projects already shown in this session (not persisted across refresh)
  let usedProjects = new Set();

  // --- DOM ELEMENTS ---
  const startScreen = document.getElementById("start-screen");
  const startGameBtn = document.getElementById("start-game-btn");
  const container = document.querySelector(".container");
  const loader = document.getElementById("loader");
  const gameArea = document.getElementById("game-area");
  const projectA_card = document.getElementById("project-a");
  const projectB_card = document.getElementById("project-b");
  const nextRoundButton = document.getElementById("next-round");
  const startOverBtn = document.getElementById("start-over-btn");
  const correctScoreEl = document.getElementById("correct-score");
  const wrongScoreEl = document.getElementById("wrong-score");
  const percentageEl = document.getElementById("percentage");

  // Helper to show a readable error banner instead of stuffing text into the spinner
  function showError(message) {
    // hide spinner and game area
    try {
      loader.classList.add("hidden");
      gameArea.classList.add("hidden");
      nextRoundButton.classList.add("hidden");
    } catch (e) {
      // ignore if elements not present
    }
    let errorBox = document.getElementById("fatal-error");
    let msgSpan;
    let closeBtn;
    if (!errorBox) {
      errorBox = document.createElement("div");
      errorBox.id = "fatal-error";
      errorBox.className = "fatal-error";

      // message container
      msgSpan = document.createElement("span");
      msgSpan.id = "fatal-error-msg";
      msgSpan.style.whiteSpace = "normal";
      errorBox.appendChild(msgSpan);

      // dismiss button
      closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "fatal-error-close";
      closeBtn.setAttribute("aria-label", "Dismiss error");
      closeBtn.textContent = "✕";
      closeBtn.addEventListener("click", function () {
        errorBox.remove();
      });
      closeBtn.setAttribute("data-handler", "1");
      errorBox.appendChild(closeBtn);

      document.body.insertBefore(errorBox, document.body.firstChild);
    } else {
      msgSpan = document.getElementById("fatal-error-msg");
      closeBtn = errorBox.querySelector(".fatal-error-close");
      // reattach handler if missing
      if (closeBtn && !closeBtn.hasAttribute("data-handler")) {
        closeBtn.addEventListener("click", function () {
          errorBox.remove();
        });
        closeBtn.setAttribute("data-handler", "1");
      }
    }

    if (msgSpan) msgSpan.textContent = message;
    errorBox.style.display = "block";
  }

  // Helper to hide/remove the error banner if present (used when starting/continuing the game)
  function hideError() {
    const errorBox = document.getElementById("fatal-error");
    if (errorBox) errorBox.remove();
  }

  // --- FUNCTIONS ---

  async function startGame() {
    // Reset UI and score for a new game
    hideError();
    startScreen.classList.add("hidden");
    container.classList.remove("hidden");
    gameArea.classList.add("hidden");
    loader.classList.remove("hidden");
    score = { correct: 0, wrong: 0 };
    updateScoreDisplay();

    try {
      // reset seen projects for this play session
      usedProjects = new Set();
      // SINGLE API call to get the list of top projects
      const response = await rateLimitedFetch(GITHUB_SEARCH_URL);
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(
          errorData.message || `HTTP error! status: ${response.status}`
        );
      }
      const data = await response.json();
      repositories = data.items;

      if ((repositories?.length ?? 0) < 2) {
        throw new Error("Not enough repositories loaded to start the game.");
      }

      loader.classList.add("hidden");
      gameArea.classList.remove("hidden");
      nextRound();
    } catch (error) {
      showError(
        `Error loading repositories: ${error.message}. The GitHub API might be rate-limiting you. Please wait a moment and try again.`
      );
      console.error(error);
    }
  }

  async function nextRound(retryCount = 0, pairAttempt = 0) {
    // clear any previous error banner when beginning a new round
    hideError();
    resetUIForNewRound();

    // Pick two different random projects from the subset we haven't shown yet
    const available = repositories.filter(
      (p) => !usedProjects.has(p.full_name)
    );
    if ((available?.length ?? 0) < 2) {
      // End the game when there aren't enough unseen projects left
      loader.classList.remove("hidden");
      loader.textContent =
        "Game over — you've seen all available projects. Click 'Start Over' to play again.";
      gameArea.classList.add("hidden");
      nextRoundButton.classList.add("hidden");
      return;
    }

    // pick two distinct random items from available
    const idxA = Math.floor(Math.random() * available.length);
    let idxB = Math.floor(Math.random() * available.length);
    while (idxB === idxA) idxB = Math.floor(Math.random() * available.length);
    currentProjects = [available[idxA], available[idxB]];

    // mark them as used so they won't be shown again this session
    usedProjects.add(currentProjects[0].full_name);
    usedProjects.add(currentProjects[1].full_name);

    // Fetch READMEs for only the two selected projects (2 API calls)
    try {
      // Try multiple branches (default_branch, main, master, HEAD)
      async function fetchRawReadmeWithBranch(project) {
        const tried = new Set();
        const candidates = [
          project?.default_branch,
          "main",
          "master",
          "HEAD",
        ].filter(Boolean);
        for (const b of candidates) {
          if (tried.has(b)) continue;
          tried.add(b);
          const rawUrl = `https://raw.githubusercontent.com/${project.full_name}/refs/heads/${b}/README.md`;
          const res = await rateLimitedFetch(rawUrl);
          if (res?.status === 403) throw { isRateLimit: true, res };
          if (res?.ok) {
            // Validate the response body to avoid HTML error pages or empty responses
            const contentType =
              (res.headers &&
                res.headers.get &&
                res.headers.get("content-type")) ||
              "";
            let text;
            try {
              text = await res.text();
            } catch (e) {
              // reading failed; try next branch
              console.warn(
                `Failed to read README text for ${project.full_name} on branch ${b}:`,
                e
              );
              continue;
            }

            const trimmed = (text || "").trim();
            // Treat empty text or HTML error pages as not found
            const looksLikeHtmlError =
              /<title>404|404 Not Found|<html|<!doctype html/i.test(trimmed);
            if (
              !trimmed ||
              (contentType.toLowerCase().includes("html") && looksLikeHtmlError)
            ) {
              // try next branch
              console.warn(
                `README for ${project.full_name} on branch ${b} appears invalid; trying next branch.`
              );
              continue;
            }

            return { text, branch: b };
          }
        }
        throw new Error(
          `README for ${
            project.full_name
          } not found on branches: ${candidates.join(",")}`
        );
      }

      const readmeResults = await Promise.all(
        currentProjects.map((p) => fetchRawReadmeWithBranch(p))
      );

      // Basic validation: ensure we actually got readable README content for both projects
      const MIN_README_LENGTH = 20; // arbitrary threshold to detect truncated or empty READMEs
      for (let i = 0; i < readmeResults.length; i++) {
        const r = readmeResults[i];
        if (!r || !r.text || (r.text || "").trim().length < MIN_README_LENGTH) {
          console.warn(
            "Readme appears invalid or too short for project",
            currentProjects[i].full_name
          );
          // Auto-advance to a new pair selection instead of showing a fatal error.
          if (pairAttempt < MAX_PAIR_ATTEMPTS) {
            // schedule another attempt to pick a different pair; keep the same retryCount
            setTimeout(
              () => nextRound(retryCount, pairAttempt + 1),
              RETRY_DELAY_MS
            );
            return;
          } else {
            // too many pair attempts, surface a user-friendly error
            showError(
              `Unable to find valid READMEs after ${MAX_PAIR_ATTEMPTS} attempts. Please try starting a new game.`
            );
            return;
          }
        }
      }

      const readmeA = readmeResults[0].text;
      const branchA = readmeResults[0].branch;
      const readmeB = readmeResults[1].text;
      const branchB = readmeResults[1].branch;

      await displayProject(projectA_card, currentProjects[0], readmeA, branchA);
      await displayProject(projectB_card, currentProjects[1], readmeB, branchB);
    } catch (error) {
      if (error && error.isRateLimit) {
        showError(
          "GitHub API rate limit exceeded (HTTP 403). Game stopped. Please try again later."
        );
        return;
      }
      console.error("Error fetching READMEs, trying a new round:", error);
      if (retryCount < MAX_README_RETRIES) {
        setTimeout(() => nextRound(retryCount + 1), RETRY_DELAY_MS);
      } else {
        showError(
          `Error loading READMEs after ${MAX_README_RETRIES} attempts. Please try starting a new game or check your connection.`
        );
      }
    }
  }

  async function displayProject(
    cardElement,
    projectData,
    readmeContent,
    branchUsed
  ) {
    cardElement.querySelector("h2").textContent = projectData.full_name;
    // Fix relative image URLs to point to raw.githubusercontent.com using branchUsed
    let fixedReadme = readmeContent;
    if (projectData.full_name) {
      const branch = branchUsed || projectData.default_branch || "HEAD";
      const baseRaw = `https://raw.githubusercontent.com/${projectData.full_name}/${branch}/`;

      // 1) Markdown image syntax: ![alt](url)
      fixedReadme = fixedReadme.replace(
        /(!\[[^\]]*\]\()([^\)]+)(\))/g,
        (match, p1, url, p3) => {
          if (
            /^(https?:)?\/\//i.test(url) ||
            url.startsWith("data:") ||
            url.startsWith("#")
          )
            return match;
          const clean = url.replace(/^\.\//, "").replace(/^\/+/, "");
          return p1 + baseRaw + clean + p3;
        }
      );

      // 2) HTML <img src="..."> or <img src='...'> tags
      fixedReadme = fixedReadme.replace(
        /<img\s+[^>]*src=(['"])(.*?)\1([^>]*)>/gi,
        (match, q, url, rest) => {
          if (
            /^(https?:)?\/\//i.test(url) ||
            url.startsWith("data:") ||
            url.startsWith("#")
          )
            return match;
          const clean = url.replace(/^\.\//, "").replace(/^\/+/, "");
          return match.replace(url, baseRaw + clean);
        }
      );

      // 3) Reference-style link definitions: [id]: url
      fixedReadme = fixedReadme.replace(
        /(^|\n)\s*\[([^\]]+)\]:\s*(\S+)/g,
        (match, pre, id, url) => {
          if (
            /^(https?:)?\/\//i.test(url) ||
            url.startsWith("data:") ||
            url.startsWith("#")
          )
            return match;
          const clean = url.replace(/^\.\//, "").replace(/^\/+/, "");
          return `${pre}[${id}]: ${baseRaw}${clean}`;
        }
      );
    }
    const pre = cardElement.querySelector("pre");
    pre.className = "readme-preview";
    if (window.marked) {
      pre.innerHTML = marked.parse(fixedReadme, { gfm: true, breaks: true });
    } else {
      pre.textContent = fixedReadme;
    }

    // After rendering, attempt to detect image file extensions when ambiguous
    (async function tryFixImageExtensions() {
      try {
        const imgs = pre.querySelectorAll("img");
        const commonExts = [
          "png",
          "jpg",
          "jpeg",
          "gif",
          "svg",
          "webp",
          "bmp",
          "avif",
        ];
        for (const img of imgs) {
          try {
            const src = img.getAttribute("src") || "";
            // only attempt when src looks like our baseRaw + path without extension
            if (!src) continue;
            // skip if absolute and not our repo
            if (
              /^(https?:)?\/\//i.test(src) &&
              !src.includes(projectData.full_name)
            )
              continue;
            if (src.startsWith("data:")) continue;

            const pathname = src.split("/").pop() || "";
            const hasExt = /\.[a-zA-Z0-9]{2,5}$/.test(pathname);
            if (hasExt) continue; // already has extension

            // build base (without trailing slash)
            let base = src;
            if (base.endsWith("/")) base = base.slice(0, -1);

            // try common extensions sequentially (rate-limited)
            for (const ext of commonExts) {
              const candidate = base + "." + ext;
              try {
                const res = await rateLimitedFetch(candidate, {
                  method: "HEAD",
                });
                if (res && res.ok) {
                  img.src = candidate;
                  break;
                }
              } catch (e) {
                // ignore and try next
              }
            }
          } catch (e) {
            // ignore per-image errors
            console.warn("Image extension probe failed:", e);
          }
        }
      } catch (e) {
        console.warn("Error while attempting to fix image extensions:", e);
      }
    })();
  }

  function handleGuess(event) {
    const selectedCard = event.currentTarget;
    const selectedIndex = parseInt(selectedCard.dataset.index);

    const projectA = currentProjects[0];
    const projectB = currentProjects[1];

    // The search API uses 'stargazers_count'
    const starsA = projectA.stargazers_count;
    const starsB = projectB.stargazers_count;

    const isCorrect =
      (selectedIndex === 0 && starsA >= starsB) ||
      (selectedIndex === 1 && starsB >= starsA);

    if (isCorrect) {
      score.correct++;
      selectedCard.classList.add("correct");
    } else {
      score.wrong++;
      selectedCard.classList.add("wrong");
    }

    revealResults();
    updateScoreDisplay();
  }

  function revealResults() {
    projectA_card.classList.remove("clickable");
    projectB_card.classList.remove("clickable");
    projectA_card.removeEventListener("click", handleGuess);
    projectB_card.removeEventListener("click", handleGuess);

    document.getElementById(
      "stars-a"
    ).textContent = `${currentProjects[0].stargazers_count.toLocaleString()} ⭐`;
    document.getElementById(
      "stars-b"
    ).textContent = `${currentProjects[1].stargazers_count.toLocaleString()} ⭐`;

    document.getElementById("stars-a").classList.remove("hidden");
    document.getElementById("stars-b").classList.remove("hidden");

    // Add visible 'View on GitHub' button to each card
    addGithubButton(projectA_card, currentProjects[0]);
    addGithubButton(projectB_card, currentProjects[1]);

    nextRoundButton.classList.remove("hidden");
  }

  function addGithubButton(card, project) {
    removeGithubButton(card);
    if (!project || !project.html_url) return;
    const top = card.querySelector(".card-top") || card;
    const btn = document.createElement("a");
    btn.href = project.html_url;
    btn.target = "_blank";
    btn.rel = "noopener";
    btn.className = "github-link-btn";
    btn.textContent = "View on GitHub";
    // put the button into the top area so it appears above the README
    top.appendChild(btn);
  }

  function removeGithubButton(card) {
    const oldBtn = card.querySelector(".github-link-btn");
    if (oldBtn) oldBtn.remove();
  }

  function updateScoreDisplay() {
    correctScoreEl.textContent = `Correct: ${score.correct}`;
    wrongScoreEl.textContent = `Wrong: ${score.wrong}`;
    const total = score.correct + score.wrong;
    if (total > 0) {
      const percent = ((score.correct / total) * 100).toFixed(1);
      percentageEl.textContent = `Percentage: ${percent}%`;
    } else {
      percentageEl.textContent = `Percentage: N/A`;
    }
  }

  function resetUIForNewRound() {
    nextRoundButton.classList.add("hidden");

    // Remove GitHub buttons if present
    removeGithubButton(projectA_card);
    removeGithubButton(projectB_card);

    [projectA_card, projectB_card].forEach((card) => {
      card.classList.remove("correct", "wrong");
      card.querySelector(".stars").classList.add("hidden");
      card.querySelector("h2").textContent = "Loading...";
      card.querySelector("pre").textContent = "Fetching README...";
      card.addEventListener("click", handleGuess, { once: true }); // auto-remove listener
      card.classList.add("clickable");
    });
  }

  // --- EVENT LISTENERS ---
  startGameBtn.addEventListener("click", startGame);
  startOverBtn.addEventListener("click", startGame);
  // Wrap nextRound so DOM event objects don't get passed into the retryCount parameter
  nextRoundButton.addEventListener("click", function () {
    nextRound();
  });
});
