# Deep Work Trainer

Trains longer focus sessions step by step, and parks distracting thoughts instead of following them.

## Start it

It starts by itself when you log in to your Mac. Just open http://localhost:4870 (bookmark it).

- `npm run restart` restarts it, needed only after `server.js` changes.
- `npm run autostart-off` turns auto-start off for good. You can also delete
  `~/Library/LaunchAgents/com.deepworktrainer.plist` and log out and back in.
- With auto-start off, `npm start` runs it by hand. Keep that Terminal window open.
- Its messages go to `data/server.log`.
- Auto-start uses Node from `~/.nvm/versions/node/v22.23.2`. If you remove that
  Node version, edit the path in the file above.

## Plan

The Plan tab is your day, from 4:00 to 4:00, so a 00:30 bedtime still counts as tonight.

- Each weekday starts as a copy of your usual plan for that day. Change a day freely; the others don't change.
  Under "Your usual plan", make the day you're looking at your new usual for that weekday, all weekdays, or weekends.
- Click a block to edit or delete it. Deleting can be undone.
- Click an idea (breaks, hobbies, study) to add it at the time shown. Ideas you add one after another line up back to back.
  "Add here" in a free gap moves that time to the gap.
- "Running late?" pushes everything not done 15 minutes later.
- "Focus" on a study block starts a focus session for it. Finishing the session ticks the block off.
- After a focus session, type the break you'll take (or click an idea) and its minutes. Before you start it,
  the screen shows what in today's plan will move. The break goes into the plan, and blocks it runs into move later,
  each only as far as it must, so free gaps absorb the delay. Coming back late moves them again by the extra minutes.
- A session started from a block that ends early ticks off what you did and keeps the rest as a "(rest)" block.
  Running past the block's end moves what came after it.
- On the side: today's top 3, weekly goals with + and −, a 3-line journal (including tomorrow's top 3), and your if-then rules.

## Where your data lives

Everything is in `data/log.json` in this folder, on your laptop only. Copy that file to back it up.
Settings → "Download my data" gives you the same file.

## How the target moves

- First 3 days: baseline. Work until your focus breaks; your first target is 80% of the average.
- 4 clean sessions out of your last 5: target +10% (at least +2 min).
- 0–1 clean out of 5: target −15%. Anything in between: no change.
- Every 4th week is 20% easier and doesn't move the target.
- Clean = full target time, no phone, stayed on task, no distraction followed.
  Restlessness and the number of urges you parked never count against you.

All of these numbers can be changed in Settings.

## Run the tests

    npm test
