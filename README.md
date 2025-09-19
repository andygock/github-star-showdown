# GitHub Game

A web game where you guess which open source project is more popular based on their GitHub stars and README. Built with vanilla JavaScript, HTML, and CSS.

## How to Play

1. Click **Start Game**.
2. Two popular GitHub projects will be shown, with a snippet of their README.
3. Guess which project has more stars by clicking on its card.
4. After your guess, see the actual star counts and visit the project on GitHub if you wish.
5. Click **Next Round** to play again!

## Features

- Fetches top repositories from GitHub by star count.
- Shows README snippets for each project.
- Enforces API rate limiting and handles GitHub API errors gracefully.
- Responsive, modern UI.

## Development

- All logic is in `script.js`.
- Styles are in `style.css`.
- No frameworks required.

## License

MIT
