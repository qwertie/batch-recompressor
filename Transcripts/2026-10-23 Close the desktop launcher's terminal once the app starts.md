# Close the desktop launcher's terminal once the app starts

## Planning phase

**User:** hmm I made run-desktop-app.bat with the hope that a terminal window would not stay open behind the desktop app, but a separate terminal appears for `npm run electron`.

No questions were asked. Cause: `start "" npm run electron` starts `npm.cmd`, a console program, so it gets a new console that stays open for as long as Electron runs. Fix: build in the batch file's own window, then `start` Electron's GUI executable directly and exit.

## Assumptions made without asking

- If a step fails, the window pauses so the error stays readable.
- The ffmpeg check (`preelectron`) is run explicitly, because the batch file no longer goes through `npm run electron`.

## End phase

- `package.json`: the build steps moved into `build:desktop`, which `electron` and the batch file both use.
- Manual test: the batch file exited about 6.5 s after starting, and the Electron window stayed open.
- No second pass was run: the change is a 12-line batch file and one npm script.
- Polluted working tree: the uncommitted DetailPage, test and repro-doc changes from earlier were left out.
