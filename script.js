document.addEventListener("DOMContentLoaded", () => {
  const GITHUB_API_URL = "https://api.github.com/repos/";
  // Add more popular repositories here!
  const POPULAR_REPOS = [
    "facebook/react",
    "vuejs/vue",
    "angular/angular",
    "sveltejs/svelte",
    "tensorflow/tensorflow",
    "pytorch/pytorch",
    "microsoft/vscode",
    "torvalds/linux",
    "golang/go",
    "rust-lang/rust",
    "kubernetes/kubernetes",
    "docker/compose",
    "freeCodeCamp/freeCodeCamp",
    "d3/d3",
    "twbs/bootstrap",
    "prettier/prettier",
    "nodejs/node",
    "denoland/deno",
    "getify/You-Dont-Know-JS",
    "airbnb/javascript",
  ];

  let repositories = [];
  let currentProjects = [];
  let score = { correct: 0, wrong: 0 };

  // DOM Elements
  const loader = document.getElementById("loader");
  const gameArea = document.getElementById("game-area");
  const projectA_card = document.getElementById("project-a");
  const projectB_card = document.getElementById("project-b");
  const nextRoundButton = document.getElementById("next-round");
  const correctScoreEl = document.getElementById("correct-score");
  const wrongScoreEl = document.getElementById("wrong-score");
  const percentageEl = document.getElementById("percentage");

  async function init() {
    try {
      const promises = POPULAR_REPOS.map((repo) =>
        fetch(GITHUB_API_URL + repo).then((res) => res.json())
      );
      const results = await Promise.all(promises);
      // Filter out any failed requests or repos that don't exist
      repositories = results.filter((repo) => repo.id);
      if (repositories.length < 2) {
        throw new Error("Not enough repositories loaded to start the game.");
      }
      loader.classList.add("hidden");
      gameArea.classList.remove("hidden");
      nextRound();
    } catch (error) {
      loader.textContent = `Error loading repositories: ${error.message}. Please check your connection or the GitHub API status.`;
      console.error(error);
    }
  }

  async function nextRound() {
    resetUI();

    // Pick two different random projects
    let indexA = Math.floor(Math.random() * repositories.length);
    let indexB;
    do {
      indexB = Math.floor(Math.random() * repositories.length);
    } while (indexA === indexB);

    currentProjects = [repositories[indexA], repositories[indexB]];

    // Fetch READMEs for both projects
    try {
      const readmePromises = currentProjects.map((project) =>
        fetch(`${GITHUB_API_URL}${project.full_name}/readme`).then((res) => {
          if (!res.ok)
            throw new Error(`README for ${project.full_name} not found`);
          return res.json();
        })
      );
      const readmeResults = await Promise.all(readmePromises);

      // Decode base64 README content and display
      const readmeA = atob(readmeResults[0].content);
      const readmeB = atob(readmeResults[1].content);

      displayProject(projectA_card, currentProjects[0], readmeA);
      displayProject(projectB_card, currentProjects[1], readmeB);
    } catch (error) {
      console.error("Error fetching READMEs, starting new round:", error);
      // If a README fails, just try another round
      nextRound();
    }
  }

  function displayProject(cardElement, projectData, readmeContent) {
    cardElement.querySelector("h2").textContent = projectData.full_name;
    // Show first 400 characters of the README
    cardElement.querySelector("pre").textContent =
      readmeContent.substring(0, 400) + "...";
  }

  function handleGuess(event) {
    const selectedCard = event.currentTarget;
    const selectedIndex = parseInt(selectedCard.dataset.index);

    const projectA = currentProjects[0];
    const projectB = currentProjects[1];

    const isCorrect =
      (selectedIndex === 0 &&
        projectA.stargazers_count > projectB.stargazers_count) ||
      (selectedIndex === 1 &&
        projectB.stargazers_count > projectA.stargazers_count);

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

    nextRoundButton.classList.remove("hidden");
  }

  function updateScoreDisplay() {
    correctScoreEl.textContent = `Correct: ${score.correct}`;
    wrongScoreEl.textContent = `Wrong: ${score.wrong}`;
    const total = score.correct + score.wrong;
    if (total > 0) {
      const percent = ((score.correct / total) * 100).toFixed(1);
      percentageEl.textContent = `Percentage: ${percent}%`;
    }
  }

  function resetUI() {
    nextRoundButton.classList.add("hidden");

    [projectA_card, projectB_card].forEach((card) => {
      card.classList.remove("correct", "wrong", "clickable");
      card.querySelector(".stars").classList.add("hidden");
      card.querySelector("h2").textContent = "Loading...";
      card.querySelector("pre").textContent = "Fetching README...";
      card.addEventListener("click", handleGuess);
      card.classList.add("clickable");
    });
  }

  nextRoundButton.addEventListener("click", nextRound);

  init();
});
