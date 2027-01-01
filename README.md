# Pune 2

<img src="assets/icons/worm.svg" alt="Pune 2 worm" width="112" align="left" hspace="12">

A multiplayer worm game for the browser. Each worm steers left or right, leaves
a trail with occasional gaps, and dies on walls, obstacles or trails. The last
worm alive wins the round, and the first to reach the target score wins the
match. *Two keys. Still somehow your fault.*

**▶ [Play now at chowette.github.io/pune2](https://chowette.github.io/pune2/)**
on a computer, phone or tablet. Nothing to install.

<br clear="left">

## Features

**Ways to play**

- **One keyboard**: 2 to 6 players, with gamepads as an alternative.
- **Touch**: share a phone between two players or a tablet between four, or play
  solo on your phone in an online room.
- **Phones as controllers**: for a game on a computer, each player can scan a QR
  code and steer from their own phone.
- **Online**: up to 8 players, mixing local and remote players on each device.
  There is no game server: browsers connect directly to each other, and a room
  is shared as a link or a QR code. Extra people can watch.

**In the game**

- **Arenas**: a walled rectangle or a wrap-around surface, with optional random
  obstacles.
- **Bonuses** (optional): good pickups help the collector, bad ones hit the other
  worms, and Clear board removes every trail. Each kind can be switched on or off
  and tuned.
- **Two looks**: neon (glow, bloom, light trails) and a flat oldschool style.
- **Languages**: English and French, guessed from the browser or chosen in the
  menu.
- **Statistics** after each match: score and survival charts, player totals, a
  picture of the arena for every round, and a downloadable replay file.

See the [changelog](CHANGELOG.md) for what's new.

## Controls

### Keyboard, gamepad or phone

Each player needs just two controls, turn left and turn right. Choose them on the
player's card in the menu:

- **Keyboard**: any two keys.
- **Gamepad**: any two buttons or stick directions.
- **Phone**: choose *Use phone*, scan the QR code, then touch the left or right
  half of the phone's screen.

Escape pauses the match.

### Touch screen

Steer with the two buttons at your seat, and hold both to go straight. Lay a
shared phone flat, with one player at each end; on a tablet, sit at the corners.
Long-press a score to pause (when watching, to leave). If the automatic layout
doesn't suit your device, change it under *Options > Display > Layout*.

## Install on a phone or tablet

The game runs in the browser, and you can also add it to your home screen to play
full screen:

- **iPhone and iPad**: open the site in Safari, then *Share > Add to Home Screen*.
- **Android**: open the site in Chrome, then *⋮ > Add to Home screen* (or
  *Install app*).

On iOS, an invite link may open in Safari rather than in the installed app. Join
with the room code instead.

## Desktop app

Builds for macOS, Windows and Linux are on the
[releases page](https://github.com/chowette/pune2/releases). They are not signed
by a registered developer, so the first launch needs your approval: on macOS,
under *System Settings > Privacy & Security*; on Windows, with *More info > Run
anyway*.

## Run it locally

You need Node.js 20.19+, 22.13+ or 24+.

```sh
npm ci
npm run dev
```

Then open the address Vite prints. Other commands:

| Command | What it does |
|---|---|
| `npm run build` | Production build in `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run check` | Lint, type-check and run the tests |
| `npm test` | Run the tests only |
| `npm run dev:https` | Dev server over HTTPS for testing on other devices (see below) |

### Testing on other devices (LAN)

Online play and the phone controller need a secure context (HTTPS or
`localhost`). To try them across your network, run `npm run dev:https` and open
`https://<your-lan-ip>:5174/` on each device. The server uses a self-signed
certificate, so accept the browser warning once on every device, phones
included. The firewall of the host machine must allow incoming connections for
Node.

Online connections go through public relays and STUN servers. About one pair of
networks in ten cannot connect directly, for example strict corporate or some
mobile networks.

## Project layout

```text
src/
  sim/       deterministic simulation (no rendering, DOM or network code)
  render/    Three.js scene, trails and effects
  input/     keyboard, gamepad, touch and phone adapters
  audio/     sound playback
  net/       lobby, peers and state sync
  ui/        menu, key binding, options and HUD
  main.ts    entry point
controller/  phone controller page
dev/         sandbox pages and fixtures
assets/      sounds, fonts and install icons
tests/       simulation, rendering, UI and network tests
```

The simulation depends on nothing else, which keeps matches reproducible: the
same seed and the same inputs always give the same game. Online sync and
replays rely on this.

## License

[MIT](LICENSE). The DSEG7 Classic font keeps its own license (see Credits).

## Credits

The score display uses the DSEG7 Classic font, licensed under the SIL Open Font
License 1.1 (see [assets/fonts/DSEG-LICENSE.txt](assets/fonts/DSEG-LICENSE.txt)).
Online rooms use [Trystero](https://github.com/dmotz/trystero) and 3D rendering
uses [Three.js](https://threejs.org/).
