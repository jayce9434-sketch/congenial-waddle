# ВОРМ (Vorm)

A Gorilla Tag style VR horror game that runs in the browser. VR only. Milestone 1: rig + movement, and the Big Grassland map.

## Put it on GitHub Pages
1. Make a new repository and upload every file from this zip to the top level (no folders needed).
2. Settings > Pages > Source: "Deploy from a branch", branch `main`, folder `/ (root)`. Save.
3. Open `https://YOUR-NAME.github.io/REPO-NAME/` in the Meta Quest browser. It shows a black screen with a tree while it loads, then drops you into VR. If the browser wants a press first, pull the trigger anywhere on the black screen.

## Files
- `index.html` - the loading screen (black, one tree)
- `main.js` - loading, getting into VR, the game loop
- `loco.js` - Gorilla Tag movement (hands stick, body moves, fling to jump)
- `rig.js` - poses your rig: head, two-bone arms, hands, finger triggers
- `glb.js` - reads `Vorm_Rig.glb` (swap in a new rig with the same bone names)
- `world.js` - the Big Grassland and its collision
- `gfx.js`, `scene.js`, `tex.js` - the renderer and the washed-out Kord look
- `net.js` - multiplayer, `audio.js` - sounds, `ui.js` - the in-VR settings panel
- `mimic.js` - the Mimic: disguise, brain, chase, its true form
- `ears.js` - microphone: when you talk, and what you say
- `lines.js` - the Mimic's voicelines (add a row here for each new .mp3)
- `Mimic.glb` + the `.mp3` files - the Mimic's true form, its voice, and the game's sounds
- `rig_data.js` - a backup copy of the rig, used only if the .glb can't load

## Movement and height
When you enter VR, stand up straight for 2 seconds: the game reads your real floor and your eye height, then sets you up so your hands reach the ground the way they do in Gorilla Tag. Re-measure any time from the settings panel (click the **left stick**). Height, turning, hand angle, arm length and volume are there too.

## Multiplayer
Up to 10 players per room. Everyone joins room VORM by default. For a private room, add a code to the end of the link, like `.../REPO-NAME/#bobsroom`, and send that link to friends. Players connect directly to each other (WebRTC), so movement is sent straight from player to player. The free PeerJS server is only used to introduce players.

No Claude login is needed on the GitHub version.

## The Mimic
Every 200-280 seconds a vorm walks in that looks like a player and wears a player's name (alone, it wears yours). It moves with the same Gorilla Tag physics as you, looks at whoever is talking, waits until you finish and answers with its voicelines. Sometimes it says something that makes no sense: that is how you can tell.

When it drops the disguise it is unescapable on purpose: always far faster than you, it climbs trees after you and reaches round trunks. It drops the disguise and hunts when someone is disrespectful (swears, slurs, threats, harassment; two milder insults also count), when it gets the right moment (someone alone, close and looking away), when it is found out, or after 120 seconds no matter what. When it catches someone it vanishes until the next spawn.

**Microphone:** the game asks for it on the black loading screen. Allow it so the Mimic can hear you. To understand your words on Quest, it downloads a small speech model once (about 40 MB); until then, or if that download is blocked, it still hears when you talk but not what you say. The settings panel shows which it can do. Your words never leave your headset; other players only get what they meant (greeting, insult...).

**Voicelines:** 40 of them. It keeps a conversation going: it remembers what it just said and answers what you say back ("so guess what" → you: "what?" → a joke line; "wanna hop on gilla...?" → yes or no). While hunting you it talks in its real voice: slowed down and rough.

**Adding voicelines:** put the .mp3 next to `index.html` and add a row to `lines.js` with tags saying when it fits (and `expect` if it asks something).

## Sounds
Only these recorded sounds are used, nothing is generated:
- `Grasslands_Ambience.mp3` - the field (kept as quiet as it was recorded; copies overlap so it never cuts out)
- `Grass_Hit_Sound.mp3` - your hands hitting the ground (also used on trees and rocks for now)
- `Mimic_Untransform_Intentionally_Loud.mp3` - the disguise coming off: just as loud however far away you are, from its direction
- `Mimic_Footstep_ONLY_when_unmimiced.mp3` - its footsteps, only in its true form
To swap one, replace the file with the same name. File names are listed at the top of `audio.js`.
