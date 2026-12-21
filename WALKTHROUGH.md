# SoundFunc walkthrough

A tour of the core of SoundFunc: you plant functions, shape them as nodes, watch and hear them as a score, read them back as math, bring MIDI in as functions, and export MIDI or record a jam. Every screenshot is the app in dark mode, playing the **Dusty Fingers** rhythm kit. [USAGE.md](USAGE.md) has the full reference.

![SoundFunc playing the Dusty Fingers kit](docs/walkthrough/app.png)

The screen has six parts:

- **Top strip** — the SoundFunc name, the clock, and on the right **Video**, **Import** and **Export**.
- **Top bar** — the whole song: play, record, tempo, length, key, scale, the harmony (a formula of `bar`) and the controls that act on every channel.
- **Left** — the channels on top; rhythm kits and functions to plant below.
- **Middle, top** — the visualizer: *Score* and *Function*, with a backdrop of the live sound behind them.
- **Middle, bottom** — the selected channel as a graph of nodes, or every channel written as math in **Func View**.
- **Right** — the Inspector for the selected channel: *Channel*, *Sound*, *Notes* and *Guide*.

---

## 1 · Plant something

### Rhythm kits

One finished groove per style: hip-hop, G-funk, trap and phonk, neo-soul, trip hop, deep house, bossa nova, liquid DnB and a phasing math piece. Hover a kit to see its channels. Double-click it to replace the track, or use **Layer whole kit**, **Percussion only**, or **+ Add** on single channels. Hover a kit in the list to export it.

![The rhythm kit picker](docs/walkthrough/kits.png)

### Function presets

182 functions in groups: sequences and fractals, melodies, arps, chords, pads and cinematic chord stories, bass lines, G-funk parts, call and response, glide curves, rave, and creatures and machines. Each one shows a small score of what it plays. Click one to plant it as a new channel. **My functions** holds the ones you save; sort them newest or oldest first with ⌄ ⌃.

![Function presets with their mini scores](docs/walkthrough/presets.png)

### Paste a function

Paste LaTeX straight from Desmos, plain math (factorials too: `n!/r!(n−r)!`), `\begin{cases}` piecewise functions, or several lines with helper definitions. What SoundFunc's own function sheet copies, LaTeX or formulas, pastes back as the channels it came from. SoundFunc shows how it read the function and plots exactly what the channel will play. If the function is longer or shorter than the song's Length, it is cut to it or runs on to fill it; an import never changes the Length.

![Pasting a Desmos function](docs/walkthrough/paste.png)

### Import MIDI

Drop a `.mid` file anywhere on the window, or use **Import → MIDI file…** (the Import key beside Export also opens projects and pastes functions). Every part of the file becomes a channel of functions.

![Drop a MIDI file](docs/walkthrough/midi-drop.png)

The sheet opens on an overview of the whole file and works nothing out until you choose the stretch to bring in. Drag across the overview; the ends snap to bars, beats, 1/8, 1/16, or the notes' own starts, so a part that begins on a pickup comes in from where it begins. Zoom in with − / + to pick bars in a long song.

![The MIDI import sheet before a stretch is chosen](docs/walkthrough/midi-choose.png)

Once you choose, it finds each part's grid and swing, the key, and the chord of every bar, and writes each part as compact formulas: rhythms as `every()`, `euclid()` or `bits()` masks, pitches against the chord. The options on the sheet choose how:

- **Feel:** *Functions* models the feel (accents, ghost notes as `chance()`, a measured `rand()` for the hand). *Exact* keeps every note as played. *Grid* puts everything on the grid.
- **Smart chords** keeps chord parts as one chord channel even with doublings, added tones or notes outside the key.

Tick the channels you want, then **Replace track** or **Add to track**. Your song's Length never changes: the channels fit into it.

![A chosen stretch: four bars, written as functions](docs/walkthrough/midi-import.png)

Every channel is sorted into a group, **Drums**, **Bass**, **Chords** or **Lead**, and wears its part's colour from the overview. Click a group's key to leave it all out or bring it back, double-click it for only that group, or use **Drums only** and **No drums**. The channels coming in move to the top of the list, and the overview greys out the notes left out. **Use the file's tempo, key & chords** sits on the same row.

![No drums: the bass and chords come in, the drums are greyed out](docs/walkthrough/midi-groups.png)

With **Sum of sines** under *Math*, a line's pitch becomes a pure function: a few sines over the loop that land every note. *Glide line* plays it as one voice sliding along the curve.

![A bass line as a sum of sines](docs/walkthrough/midi-math.png)

### Channels

**M**ute, **S**olo and a 🔒 lock against Mutate on every channel. The LED is lit while the channel sounds. **+** adds an empty channel, **ƒ** pastes a function, **×** clears the track. The channel list keeps its own half of the sidebar, so it never scrolls out of view.

![The channel list](docs/walkthrough/channels.png)

---

## 2 · Shape it as nodes

Each channel is a graph. Clocks (`n`, `x`, `t`, `k`, the chord `h`) flow through formulas, waves, curves, Euclidean rhythms and series into **Note Out**. Note Out turns its inputs into notes every step: pitch, velocity, length, shift, ratchet, chord, inversion, strum, bend and more. Every node draws its output as you edit.

![The node board: a bass line](docs/walkthrough/nodes.png)

**Mutate** rewrites node values and formulas, renders about 40 candidates and keeps the most musical one. The **Safe ↔ Wild** dial sets how far it may go. Mutate acts on the selected channel or on the whole track. Locked nodes and locked channels are never touched.

![The node toolbar: Mutate](docs/walkthrough/mutate.png)

---

## 3 · Watch it play

### Score

Every channel at once, with drums in their own lanes. A note burns like a fuse as it plays: a spark runs along it, charring the cord behind; drum hits catch with a burst of sparks. The chord of each bar is written along the top. Hover a note to see its pitch, velocity and the raw value of `f`.

![The Score](docs/walkthrough/score.png)

Switch on the ✎ pen and the score is drawn in as the track plays. Each note grows from its start to the playhead, and the score starts fresh each loop.

![The Score drawing itself in as it plays](docs/walkthrough/score-draw.png)

### Function

`y = f(x)` for the selected channel across the whole loop. Drag across it to hear the curve.

![The Function view](docs/walkthrough/function-view.png)

### Backdrop

The 〰 key beside *Score* and *Function* puts the live sound behind either view, as a dot matrix like the calculator's display. Click it for the next one, ⇧-click for the one before:

- **EQ** — an LED spectrum analyser: lows on the left, highs on the right, peaks that hang and fall.
- **Sono** — a sonogram: the sound painted under the notes as the playhead passes: bass low, hats high, pass after pass.
- **Life** — Conway's Game of Life on the dots, seeded by every note as it starts, in its channel's colour.

The slider beside it sets how strongly it shows; at most it stays faint enough for the notes to read first.

![The Score with the Life backdrop: every note seeds a colony in its colour](docs/walkthrough/score-backdrop.png)

---

## 4 · Read it back as math

### Func View

The **ƒ Func View** key writes every channel you can hear as math, in the node board's place. It follows mute, solo and new channels as you go. **All** adds every Note Out input; − / + zooms. Keep the score above and the functions below for a screen recording.

![Func View: every channel as math](docs/walkthrough/func-view.png)

### The function, in full (∑ or F)

A whole channel, or the whole track, as one closed-form function: every node inlined and shared parts named. View it as typeset math, SoundFunc formulas, or standalone JavaScript or Python that reproduce the engine's numbers exactly. Copy it, or download it as `.tex`, `.txt`, `.js` or `.py`.

![The function, in full](docs/walkthrough/function-sheet.png)

---

## 5 · Shape the sound

### Channel

The selected channel's grid (steps × step length, stretch, octave), whether Mutate may change the step length (the padlock beside it: locked, the grid's lengths, or any), **Tune** (nudge the channel by semitones, or **Fit** it to the other channels — handy when a channel brought in from elsewhere clashes with Free-pitch channels), whether it plays as notes or a continuous glide, swing, what *pitch* means (scale degree, semitone or normalized), and its MIDI export settings.

![The Inspector: Channel](docs/walkthrough/inspector-channel.png)

### Sound

Mix, then the voice: a stock patch, one of the ten **Sonic Menagerie** voices, or your own one-cycle wave `f(p)`, drawn as you type. **Sauce** adds width and shimmer in one knob, and **Surprise me** makes a tasteful variation. The Oscillator, Filter, Amp and Effects tabs reach every setting. ‹ › step through the voices; the icons next to them mutate or lock the wave, and save, import or export voices.

![The Inspector: Sound](docs/walkthrough/inspector-sound.png)

---

## 6 · Take it out

**Export** writes MIDI with notes only, or with automation (glides and bends as pitch bend, volume as expression, pressure, CC74). It also writes CSV note data, or the whole project to reopen later.

![The Export menu](docs/walkthrough/export.png)

### Video

The **Video** key in the top strip records a clip for socials: the visualizer with its backdrop and fuse, every channel's functions lighting up as they play, and the sound, from the top of the song for as many loops as you choose. Pick 9:16, 1:1 or 16:9 and press **Render**: the take is made offline, sound first, then the picture frame by frame, so nothing stutters or crackles however busy the machine is. Choose **Record live** instead to switch channels by hand as it plays; when it stops, a bar shows the take being finished. Either way you get a plain MP4 that Ableton and phones open at its true length, and **Audio .wav** saves its sound to master separately. While a live take plays, switch channels off and on with their keys (or 1–9, or the channel list's M keys): off waits for the end of the loop it is in, on waits for the start of the next one, and a channel that is off isn't seen either. It's all recorded. Muted channels can be brought in too. The functions can be shown as formulas or as typeset LaTeX math. Or choose **Whole app, full screen** to record SoundFunc itself as you play it.

![A 9:16 video frame: the score, and the functions lighting up as they play](docs/walkthrough/video.png)

### Jam

The ● key beside play (or **J**) records a jam: everything you play and change, every channel, starting on the next bar. Mutate, mute and solo, change the tempo or the harmony while it runs; it is all in the take. The clock beside the key counts while it records. Press it again and the take ends on the next bar.

![Recording a jam](docs/walkthrough/jam-recording.png)

The finished take shows its length, bars, channels and tempos. Export it as **Audio** (WAV), **MIDI**, or **MIDI + automation**, or all three at once with **Export all**. Every file starts on bar 1, ready to drop into a DAW.

![The jam take](docs/walkthrough/jam-take.png)
