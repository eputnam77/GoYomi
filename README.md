# StoneFirst Go · 9×9

Learn Go by playing. 9×9 games against an AI that scales from almost random
to genuinely strong, with a coach that grades every move, explains what
happened, and shows you what it would have played.

## ▶ [Play StoneFirst Go in your browser](https://eputnam77.github.io/StoneFirstGo/)

This is a modified version of [GoYomi](https://github.com/KilledByAPixel/GoYomi)
by Frank Force. Changes since December 2026: a coach that asks questions before
each move, challenges mistakes, and remembers what to work on.

🎬 [Watch the original game's trailer](https://www.youtube.com/watch?v=wnoOzaIg9Cs)

![StoneFirst Go: a game in progress with the coach panel and game graph](social.png)

## What you get

- **An opponent at your level.** Nine AI levels from Pebble to Phoenix, all
  played by KataGo's neural network, plus handicap stones and komi. Win and your next game is a level up; lose and it steps down.
  Play Black, White, or both sides in study mode.
- **A coach that thinks with you before you move.** Before most moves it asks
  one to three short questions: which groups are in danger, what you can
  capture, where the AI wants to play, which area matters most. Then you choose a
  point. If it's a serious mistake the coach asks you to look again, without
  giving the answer, and you can always play it anyway. **Give me a clue**
  narrows the board to three areas; **Show best moves** gives the answer, and why. It can speak (off at first; press 🔇 to turn it on),
  remembers what you tend to miss, asks about that more, and ends each game
  with one thing to work on. **Coach guidance** in Settings turns it down or off.
- **A coach that watches every move.** Win bar, expected score, and a grade
  for each move with a plain-language reason. It runs KataGo's neural
  network right in your browser. Set **Coach explains for** to
  match your experience: beginners hear about liberties and captures,
  stronger players about points, threats and plans. Point at **Try it
  instead** to preview the coach's move and how play would go on, click to
  play it (on a touch screen, tap to preview, then **Play**), and **Back to
  my move** to return. It tells
  you when the AI's move doesn't need an answer, points out a big point you
  keep passing over, and warns you before you
  pass too early. Turn on **Find better moves yourself** to get another try
  after a mistake before the coach shows its move.
- **Accessible: play by keyboard or by ear.** StoneFirst Go is built to be played
  without a mouse or without seeing the board. Tab to the board and play
  with the arrow keys and Enter; every point you move to is described.
  Screen readers hear every move, the coach's comments, hints and warnings,
  and the **Coach's voice** reads them aloud. Hover any
  point the coach mentions to see where it is on the board.
- **Hints when you want them.** Ask for the best moves and why each one
  is good (a move shown here is never then graded a mistake), or press **What do they want?** to see what your opponent is planning and
  what ignoring it costs.
- **See the board like a stronger player.** Overlays for liberties, atari
  alerts, territory, move preview and move numbers.
- **Take back freely.** Undo any move, try something else, and switch between
  the variations you've created.
- **Scoring made simple.** Pass twice and the coach counts the game, marking
  dead stones. Click a group if you disagree.
- **Review your games.** After each game, **Key moments** picks the two or
  three mistakes most worth a look, ones you could have found at your level.
  A game graph with mistakes marked. Click to jump to
  any move. Save and load SGF files. Your current game is saved automatically.

Keyboard shortcuts and a one-minute guide to the rules are in the game
itself.

## How strong is it?

Every level is KataGo's neural network, held back on purpose below Dragon:
the lower levels play on instinct without reading ahead, and choose among
their ideas more loosely, so their mistakes look like a learner's. In
self-play each level beat the one below it in 7 to 9 games out of 10, from
Pebble, which has just learned the rules, up to Dragon.

For an outside yardstick, GNU Go 3.8 at its strongest setting (about 5 to 7
kyu on 9×9) sits around Reed: it beat Sprout 14 games to 6, lost to Reed 6
to 11, and lost all 20 of its games against River and against Dragon.

To put a rank on each level, it played 40 games or so per rank against
KataGo's human network, which learned to move as people of a given rank do:

| Level | About as strong as |
|---|---|
| Pebble | a new player: lost all 40 games to 20 kyu |
| Seedling | a little under 20 kyu |
| Sprout | 14 kyu |
| Reed | 8 kyu |
| Stream | 3 kyu |
| River | 4 dan |
| Mountain, Dragon, Phoenix | above 8 dan, the strongest it was tried against |

These are estimates, give or take a few ranks. The network learned mostly from
19×19 games and moves on instinct, without reading ahead, so real dan players
are likely stronger than it plays them. `tools/rank-match.js` repeats the test.

Phoenix, KataGo thinking longer, won 33 of its 37 decided games against
Dragon; it thinks for at most 10 seconds a move, so on slow devices it reads
less. Where KataGo can't run, StoneFirst's own engine plays instead.

© 2026 Frank Force. Free and open source under the [GPL-3.0 license](LICENSE).
The AI and the coach use a [KataGo](https://github.com/lightvector/KataGo)
network ([license](nets/LICENSE.txt)) run with TensorFlow.js, ported with
help from [Web KaTrain](https://github.com/Sir-Teo/web-katrain) (MIT).
