# Binaya promo film: handoff

Read this first when continuing the film on another computer. The full shot list, Arabic voiceover, captions, camera and sound notes are in `storyboard.html` (open it in a browser; the shot data is the `S` array in its script).

## Agreed so far
- User asked for a promo film made in Blender, driven by Claude Code, whose purpose is to generate leads.
- Blender 4.5 LTS was discussed, run through Python scripts: `blender --background --python <script>.py`.

## Proposed, not yet approved by the user
- Story: "One apartment, two guests". 40 s, 9 shots, 960 frames at 24 fps, 1080x1920 first, then 1920x1080 for the landing page.
- Arabic wording still needs a read-aloud check by an Omani speaker.
- Single call to action: the live demo, which collects a name and WhatsApp number.

## Next steps
1. Check the computer: chip, macOS version, free disk, `blender --version`.
2. Test: model the arch door (201) and two suitcases from shot 1, render one still, review it with the user.
3. Script the reusable kit: building, arch door, suitcase, key, phone, calendar blocks.
4. Grey-box all nine shots, lock timing to the voice recording, then finish shot 5 first.

## Working rules
- Blender scripts go in `scripts/promo/` so they are committed. Renders and .blend files go in `/promo-video/`, which git ignores.
- Colours: navy #0B1F3A, brand #185FA5, light #85B7EB, gold #C9A45C. Use the Standard view transform so they stay accurate.
- Logo: `Binaya-Logo/binaya-mark.svg`.
- Make captions as transparent PNGs in the browser with IBM Plex Sans Arabic, not with Blender text.
- Use real Arabic app screens from a demo account, with no real guest data. Recapture them at high resolution.

## Needed from the user
Arabic voice recording, music, and approval of the story.

## Lead path work, not started
- A link that opens the demo form on arrival (for example `/?demo=1`).
- A Meta Pixel `Lead` event when a demo starts; only `PageView` is sent today.
- Save UTM tags with each demo.
