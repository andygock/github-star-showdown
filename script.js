// --- RATE LIMITER ---
const API_RATE_LIMIT_MS = 2000; // 1 call per second
let lastApiCallTime = 0;
const apiCallQueue = [];

function rateLimitedFetch(...args) {
  return new Promise((resolve, reject) => {
    const doFetch = () => {
      lastApiCallTime = Date.now();
      fetch(...args).then((res) => {
        try {
          // Read common GitHub rate-limit headers
          const limit = res.headers.get("x-ratelimit-limit");
          const remaining = res.headers.get("x-ratelimit-remaining");
          const reset = res.headers.get("x-ratelimit-reset");
          const resource = res.headers.get("x-ratelimit-resource");
          const used = res.headers.get("x-ratelimit-used");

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
          console.log(
            `GitHub rate-limit: limit=${limit} remaining=${remaining} reset=${reset} (${resetHuman}) resource=${resource} used=${used}`
          );
        } catch (e) {
          // Don't let logging errors interfere with normal flow
          console.error("Error reading rate-limit headers:", e);
        }
        resolve(res);
      }, reject);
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
  // --- CONFIGURATION ---
  const TOP_PROJECT_COUNT = 20; // Fetch the top 20 projects. Change this number as needed.
  const GITHUB_SEARCH_URL = `https://api.github.com/search/repositories?q=stars:>1&sort=stars&order=desc&per_page=${TOP_PROJECT_COUNT}`;
  const GITHUB_REPO_API_URL = "https://api.github.com/repos/";

  // --- STATE ---
  let repositories = [];
  let currentProjects = [];
  let score = { correct: 0, wrong: 0 };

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

  // --- FUNCTIONS ---

  async function startGame() {
    // Reset UI and score for a new game
    startScreen.classList.add("hidden");
    container.classList.remove("hidden");
    gameArea.classList.add("hidden");
    loader.classList.remove("hidden");
    score = { correct: 0, wrong: 0 };
    updateScoreDisplay();

    try {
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

      if (!repositories || repositories.length < 2) {
        throw new Error("Not enough repositories loaded to start the game.");
      }

      loader.classList.add("hidden");
      gameArea.classList.remove("hidden");
      nextRound();
    } catch (error) {
      loader.textContent = `Error loading repositories: ${error.message}. The GitHub API might be rate-limiting you. Please wait a moment and try again.`;
      console.error(error);
    }
  }

  const MAX_README_RETRIES = 1;
  const RETRY_DELAY_MS = 2000;

  async function nextRound(retryCount = 0) {
    resetUIForNewRound();

    // Pick two different random projects from our fetched list
    let indexA = Math.floor(Math.random() * repositories.length);
    let indexB;
    do {
      indexB = Math.floor(Math.random() * repositories.length);
    } while (indexA === indexB);

    // The star count is already in the project object from the search API
    currentProjects = [repositories[indexA], repositories[indexB]];

    // Fetch READMEs for only the two selected projects (2 API calls)
    try {
      const readmePromises = currentProjects.map((project) =>
        rateLimitedFetch(
          `${GITHUB_REPO_API_URL}${project.full_name}/readme`
        ).then((res) => {
          if (res.status === 403) {
            throw { isRateLimit: true, res };
          }
          if (!res.ok)
            throw new Error(`README for ${project.full_name} not found`);
          return res.json();
        })
      );
      const readmeResults = await Promise.all(readmePromises);

      const readmeA = atob(readmeResults[0].content);
      const readmeB = atob(readmeResults[1].content);

      displayProject(projectA_card, currentProjects[0], readmeA);
      displayProject(projectB_card, currentProjects[1], readmeB);
    } catch (error) {
      if (error && error.isRateLimit) {
        // Remove spinner and show error clearly
        loader.classList.add("hidden");
        let errorBox = document.getElementById("fatal-error");
        if (!errorBox) {
          errorBox = document.createElement("div");
          errorBox.id = "fatal-error";
          errorBox.className = "fatal-error";
          document.body.insertBefore(errorBox, document.body.firstChild);
        }
        errorBox.textContent =
          "GitHub API rate limit exceeded (HTTP 403). Game stopped. Please try again later.";
        errorBox.style.display = "block";
        gameArea.classList.add("hidden");
        return;
      }
      console.error("Error fetching READMEs, trying a new round:", error);
      if (retryCount < MAX_README_RETRIES) {
        setTimeout(() => nextRound(retryCount + 1), RETRY_DELAY_MS);
      } else {
        loader.textContent = `Error loading READMEs after ${MAX_README_RETRIES} attempts. Please try starting a new game or check your connection.`;
        loader.classList.remove("hidden");
        gameArea.classList.add("hidden");
      }
    }
  }

  function displayProject(cardElement, projectData, readmeContent) {
    cardElement.querySelector("h2").textContent = projectData.full_name;
    // Fix relative image URLs in markdown to point to raw.githubusercontent.com
    let fixedReadme = readmeContent;
    if (projectData.full_name) {
      fixedReadme = readmeContent.replace(
        /(!\[[^\]]*\]\()([^\)]+)(\))/g,
        (match, p1, url, p3) => {
          if (/^(https?:)?\/\//i.test(url) || url.startsWith("data:"))
            return match;
          const branch = projectData.default_branch || "HEAD";
          const absUrl = `https://raw.githubusercontent.com/${
            projectData.full_name
          }/${branch}/${url.replace(/^\//, "")}`;
          return p1 + absUrl + p3;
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
  nextRoundButton.addEventListener("click", nextRound);
});
