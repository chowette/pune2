# Pune 2

A multiplayer worm game for the browser. Each worm steers left or right with
two keys, leaves a trail with occasional gaps, and dies on walls, obstacles or
trails. The last worm alive wins the round, and the first to reach the target
score wins the match.

## Features

- **Local play** for 2 to 6 players on one keyboard, with gamepads and phones as
  alternative controllers.
- **Online play** for up to 8 players, mixing local and remote players on each
  machine. There is no game server: browsers connect directly to each other, and
  a room is shared as a link or a QR code. Extra people can join as observers.
- **Phones as controllers**: scan a QR code, then touch the left or right half
  of the screen to steer.
- **Arenas**: a walled rectangle or a wrap-around surface, with optional random
  obstacles.
- **Bonuses** (optional): good pickups help the collector, bad ones hit the other
  worms, and Clear board removes every trail. Each kind can be switched on or off
  and tuned.
- **Two looks**: neon (glow, bloom, light trails) and a flat oldschool style.
- **Languages**: English and French, guessed from the browser or chosen live in the menu.
- **Statistics screen** after each match: score and survival charts, player
  totals, an arena picture per round, and a downloadable replay file.

## Controls

Default keys for local players, in slot order (left / right). All of them can be
rebound in the menu.

| Player | Left | Right |
|---|---|---|
| 1 | A | D |
| 2 | Left arrow | Right arrow |
| 3 | F | H |
| 4 | J | L |
| 5 | Z | X |
| 6 | N | M |

Escape pauses the match.

## Run it

You need Node.js 20.19 or later (22.13 or later also works).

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
  input/     keyboard, gamepad and phone adapters
  audio/     sound playback
  net/       lobby, peers and state sync
  ui/        menu, key binding, options and HUD
  main.ts    entry point
controller/  phone controller page
dev/         sandbox pages and fixtures
assets/      sounds and fonts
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
