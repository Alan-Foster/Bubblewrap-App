# Bubblewrap

A sheet of bubble wrap that your whole community pops together, live, inside a Reddit post.
There's something under every sheet. Pop enough bubbles to see what it is.

https://developers.reddit.com/apps/bubblewrap-app

## Features

**Parcel.** Everyone looking at the post pops the same sheet, and you see other people's pops as they happen. Guess what's inside early for more XP. When the last bubble goes, the parcel opens and the next one arrives. Gold and soap bubbles give extra XP, and air pockets take their neighbors with them.

**Rush.** Thirty seconds, alone. Keep popping quickly for a combo of up to 5x, finish rows and sheets for bonuses, grab clocks for more time, and stay off the taped bubbles.

**Race.** Up to eight people pop the same sheets at the same moment. If nobody else is around, you race replays of earlier runs, which are always labeled as replays.

**Ranks.** Leaderboards for bubbles popped, best Rush, and personal wraps, by day, week, month, year and all time.

**You.** Levels, badges, daily streaks, and films that change what your bubbles look like.

**Your own wrap.** Members can create one personal bubble wrap post each and collect pops from everyone else. Moderators can turn this off.

## Add it to your subreddit

1. Install the app from the link above.
2. Open the subreddit menu (...) and choose **Add a Bubblewrap post**.

In the app's settings, moderators can also have a new post made every day or every Monday, and choose whether members can create personal wraps.

## Your data

- Bubblewrap stores your user ID, username, scores, level, badges and film choice for the subreddit you play in.
- **You > Delete my Bubblewrap data** erases it. Data from deleted Reddit accounts is erased automatically, once the account has been missing for two weeks.
- Names attached to a sheet expire after 28 days, and race replays after 30.
- Nothing is posted from your account unless you press **Comment my score**.

## For developers

This is a [Devvit Web](https://developers.reddit.com/docs) app: plain TypeScript and canvas in the browser, Hono on the server, Redis and Reddit's realtime channels in between. You need Node 22.12 or later.

| Command          | What it does                                  |
| ---------------- | --------------------------------------------- |
| `npm install`    | Installs everything                           |
| `npm run local`  | Runs the game on your computer without Reddit |
| `npm run check`  | Type check, lint and tests                    |
| `npm run dev`    | Playtests on your test subreddit              |
| `npm run deploy` | Checks, then uploads a new version            |
| `npm run launch` | Uploads, then submits for review              |

For `npm run local`, open `http://localhost:5199/inline.html?user=alice` for the post as it looks in the feed, or `game.html?user=bob` for full screen. Use a different name in a second tab to play against yourself. The data is gone when you stop it.

- `src/shared`: the rules, used by both sides. The browser plays a timed run, then the server plays the recorded taps again to work out the score.
- `src/server`: the API, menu, scheduled jobs and storage.
- `src/client`: the screens, the bubble sheet and the drawings.
- `local`: stand-ins for Reddit's services.

## Changelog

* 1.0.0 - Rebuilt from scratch on Devvit Web. Parcels with things inside, Rush, Race, ranks, levels, badges, films and personal wraps. The community pop count carries on from older versions.
* 0.4.0 - Updated to using Sorted Sets to properly track user scores. Major refactoring.
* 0.3.1 - Added loading screen and optimized code a bit
* 0.3.0 - Updating to Devvit 0.11.4. Adding Realtime multiplayer with other users
* 0.2.0 - Completely redesigned the height and width bubble generation code.
* 0.1.0 - Learned how version control works. Somehow figured out how to increase app width
* 0.0.11 - Added bubble counter to top of app.
* 0.0.10 - Oh God Everything is Broken Why Didn't I Become A Dentist
* 0.0.9 - Removed "height: tall" preventing Reset button showing on Desktop. Adjusted dimensions accordingly.
* 0.0.8 - Resolved overflow problem where "Pop!" was showing as "Po..."
* 0.0.7 - Added bubble reset button. Unnescessary code cleanup. Finished the bagel.
* 0.0.6 - Final color adjustments, it actually looks like bubblewrap! Moved addMenuItem to seperate file. Ate half a bagel.
* 0.0.5 - Background is now transparent. Added background to instructions.
* 0.0.4 - Added rounded corners to bubbles. Background is now bubble-blue.
* 0.0.3 - Added instructions. Changed backgroud color. Got a cup of tea.
* 0.0.2 - The app finally works now!
* 0.0.1 - Initial Launch and Testing
