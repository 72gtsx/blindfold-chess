# Blindfold Chess

Play Stockfish by voice, without seeing a board.

    npm install      # first time only
    npm run build
    npm run preview  # open http://localhost:4173

- `npm test` checks how moves are understood.
- `src/moves.js`: words to moves and back. `src/engine.js`: levels. `src/voice.js`: microphone and speech. `src/main.js`: the game.
- Phones need the site on https://, otherwise the microphone is blocked.
- The speech model is one 41 MB file. GitHub Pages accepts it; Cloudflare Pages does not (25 MB limit per file).
- Stockfish is GPL-3.0, so this project is too: anyone you give the app to may have the source.

Online: https://72gtsx.github.io/blindfold-chess/ (the `gh-pages` branch holds the built `dist` folder)
