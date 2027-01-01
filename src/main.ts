import { createGameAudio } from './audio';
import type { GameAudio } from './audio/types';
import { detectLanguage, onLanguageChange, setLanguage, t } from './i18n';
import { createReplayLog, saveToDevServer } from './replay/log';
import { GamepadInput } from './input/gamepad';
import { KeyboardInput } from './input/keyboard';
import { PhoneInput } from './input/phone';
import { TouchInput } from './input/touch';
import type { InputSource, TickInput } from './input/types';
import { startClientLoop, startLoop, startRollbackLoop } from './loop';
import { ClientSession } from './net/client-session';
import { GUEST_RESUME_GRACE_MS, HostSession, RESUME_COUNTDOWN_MS } from './net/host-session';
import { createClientLobby, createHostLobby } from './net/lobby';
import type { LobbyStart } from './net/lobby';
import { generatePhoneRoomCode, MATCH_ALREADY_STARTED, readMatchEpoch } from './net/protocol';
import type { LobbyView } from './net/protocol';
import { RollbackSession } from './net/rollback-session';
import type { Transport } from './net/transport';
import { TrysteroTransport } from './net/trystero';
import { createRenderer } from './render';
import { createMatch } from './sim';
import { MAX_WORMS } from './sim/constants';
import { targetScore } from './sim/match';
import * as snapshot from './sim/snapshot';
import type { MatchConfig, PlayerSlot, SimEvent } from './sim/types';
import { createStatsRecorder } from './stats/recorder';
import { buildMatchSeries } from './stats/series';
import type { StatsScreenProps } from './stats/types';
import { createCursor } from './ui/cursor';
import { loadComputerName, saveComputerName } from './ui/computer-name';
import { createHud } from './ui/hud';
import { createBindingsSection } from './ui/menu/bindings';
import { createBonusesSection } from './ui/menu/bonuses';
import { createPadNavigator } from './ui/menu/navigation';
import { createOnlineSection } from './ui/menu/online';
import { buildMatchConfig, createMenuShell } from './ui/menu/shell';
import { createPause } from './ui/pause';
import { applyLook, loadSettings } from './ui/settings';
import { createStartSequence, introDurationMs } from './ui/start-sequence';
import { recordRoundShots } from './ui/stats/round-shots';
import { createStatsScreen } from './ui/stats/screen';
import { resolveLayout } from './ui/touch/layout';
import { createTouchScreen } from './ui/touch/screen';
import type { Settings } from './ui/types';

type Room = { transport: Transport } & (
  | { mode: 'host'; lobby: ReturnType<typeof createHostLobby> }
  | { mode: 'client'; lobby: ReturnType<typeof createClientLobby> }
);
type PhoneRoom = { code: string; transport?: Transport; input?: PhoneInput };

const JOIN_TIMEOUT_MS = 15_000;

async function main(): Promise<void> {
  const app = document.querySelector<HTMLElement>('#app');
  if (!app) throw new Error('Missing app container');

  document.body.style.cssText = 'margin:0;background:#080d16;color:white;font-family:system-ui,sans-serif';
  app.style.cssText = 'display:flex;width:100%;height:100dvh;overflow:hidden';
  const menuRoot = document.createElement('div');
  menuRoot.style.cssText = 'width:100%;height:100%;overflow:auto';
  const game = document.createElement('div');
  game.style.cssText = 'display:none;width:100%;height:100%';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  const stage = document.createElement('div');
  stage.style.cssText = 'position:relative;min-width:0;height:100%;flex:1';
  stage.append(canvas);
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:relative;width:var(--hud-width);height:100%;flex:none';
  game.append(stage, overlay);
  const statsRoot = document.createElement('div');
  statsRoot.style.cssText = 'display:none;width:100%;height:100%;overflow:auto';
  app.append(menuRoot, game, statsRoot);

  const cursor = createCursor(document);
  const initialSettings = loadSettings();
  function chooseLayout(settings: Settings) {
    return resolveLayout(new URL(window.location.href).searchParams.get('layout'), settings.layout, {
      coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false,
      hoverNone: window.matchMedia?.('(hover: none)').matches ?? false,
      screen: { width: window.screen?.width ?? window.innerWidth ?? 0,
        height: window.screen?.height ?? window.innerHeight ?? 0 },
    });
  }
  let currentLayout = chooseLayout(initialSettings);
  setLanguage(initialSettings.language ?? detectLanguage(navigator.languages));
  applyLook(initialSettings.look, document.documentElement);
  const renderer = await createRenderer(canvas);
  const audio = createGameAudio();
  let computerName = loadComputerName();
  let match: { stop(): void; togglePause(): void; winner(): string | undefined } | undefined;
  let room: Room | undefined;
  let view: LobbyView | null = null;
  let disposed = false;
  let phoneRoom: PhoneRoom | undefined;
  let phoneSlots: readonly PlayerSlot[] = [];
  let sentGuestSlots: string | undefined;
  let joinAfterMatch = false;
  let automaticJoinInFlight = false;
  let observing = false;
  let lastStats: Omit<StatsScreenProps, 'onContinue'> | undefined;
  let statsScreen: { dispose(): void } | undefined;
  let statsFrame: number | undefined;
  let statsContinue: (() => void) | undefined;

  // Forward window key events to the binding section's capture target.
  const captureSource = new EventTarget();
  const gamepadCapture = new GamepadInput([]);
  const webRtcAvailable = typeof globalThis.RTCPeerConnection === 'function';
  const bindingsSection = createBindingsSection(
    captureSource, gamepadCapture, undefined, !!globalThis.isSecureContext, webRtcAvailable,
  );
  const bonusesSection = createBonusesSection();
  const padNavigator = createPadNavigator();
  let menuFrame: number | undefined;
  let wasCapturing = false;
  function stopMenuPoll(): void {
    if (menuFrame !== undefined) cancelAnimationFrame(menuFrame);
    menuFrame = undefined;
  }
  function startMenuPoll(): void {
    stopMenuPoll();
    padNavigator.reset();
    wasCapturing = false;
    menuFrame = requestAnimationFrame(pollMenu);
  }
  function pollMenu(): void {
    menuFrame = requestAnimationFrame(pollMenu);
    if (bindingsSection.capturing || wasCapturing) {
      wasCapturing = bindingsSection.capturing;
      padNavigator.reset();
      return;
    }
    for (const action of padNavigator.read(gamepadCapture.readMenu())) {
      menu.navigate(action);
      if (bindingsSection.capturing) {
        wasCapturing = true;
        padNavigator.reset();
        break;
      }
      if (match || statsScreen) break;
    }
  }
  function applyDisplay(settings: Settings): void {
    applyLook(settings.look, document.documentElement);
    renderer.setLook(settings.look);
    renderer.setGlow(settings.glow);
    renderer.setPerformance(settings.performance);
  }
  function applySettings(settings: Settings): void {
    applyDisplay(settings);
    audio.setMuted(!settings.sound);
  }
  function closePhoneRoom(): void {
    phoneRoom?.input?.dispose();
    phoneRoom?.transport?.close();
    phoneRoom = undefined;
  }
  function showPhoneSlot(localSlot: number): void {
    const player = phoneSlots[localSlot];
    bindingsSection.setController(localSlot, phoneRoom?.input && player.active && player.binding.kind === 'phone' ? {
      room: phoneRoom.code, slot: localSlot, color: player.color, connected: phoneRoom.input.isConnected(localSlot),
    } : null);
  }
  function syncPhones(slots: readonly PlayerSlot[]): void {
    // Phones pair to their owning machine, not the gameplay room. Their
    // local slot stays the same even when the lobby assigns a global slot.
    phoneSlots = slots.map((slot, localSlot) => {
      const player = observing || currentLayout !== 'desktop' ? { ...slot, active: false } : slot;
      const assigned = view?.players.find((entry) => entry.peerId === room?.transport.selfId && entry.localSlot === localSlot);
      return assigned ? { ...player, color: assigned.player.color } : player;
    });
    bindingsSection.setActiveSlots(phoneSlots.map((player) => player.active));
    if (!webRtcAvailable || !phoneSlots.some((player) => player.active && player.binding.kind === 'phone')) {
      closePhoneRoom();
    } else if (phoneRoom) {
      phoneRoom.input?.setSlots(phoneSlots);
    } else if (globalThis.isSecureContext) {
      const pending: PhoneRoom = { code: generatePhoneRoomCode() };
      phoneRoom = pending;
      void TrysteroTransport.connect(pending.code).then((transport) => {
        if (phoneRoom !== pending) {
          transport.close();
          return;
        }
        pending.transport = transport;
        pending.input = new PhoneInput(transport, phoneSlots, showPhoneSlot);
        phoneSlots.forEach((_, slot) => showPhoneSlot(slot));
      }).catch((error: unknown) => {
        if (phoneRoom === pending) {
          closePhoneRoom();
          console.warn('Unable to open phone controller room:', error);
        }
      });
    }
    phoneSlots.forEach((_, slot) => showPhoneSlot(slot));
  }
  let rejectedGuestCards: readonly number[] = [];
  function markRejectedGuestCards(rejected: readonly number[]): void {
    rejectedGuestCards = rejected;
    menu.getSettings().slots.forEach((_, index) => {
      const active = menuRoot.querySelector<HTMLInputElement>(`[data-player-activation="${index + 1}"]`);
      if (!active) return;
      if (rejected.includes(index)) {
        active.setAttribute('aria-invalid', 'true');
        active.setAttribute('aria-description', t('rejectedChange'));
      } else {
        active.removeAttribute('aria-invalid');
        active.removeAttribute('aria-description');
      }
    });
  }
  function markRejectedGuestDraft(): void {
    const slots = menu.getSettings().slots;
    const accepted = view?.players.filter(({ peerId }) => peerId === room?.transport.selfId) ?? [];
    markRejectedGuestCards(slots.flatMap((slot, index) =>
      slot.active !== accepted.some(({ localSlot }) => localSlot === index) ? [index] : []));
  }
  /** Whether a roster holds exactly the sent draft's players for this computer. */
  function acceptsDraft(next: LobbyView, sent: string): boolean {
    const wanted = (JSON.parse(sent) as PlayerSlot[]).flatMap((slot, index) => slot.active ? [index] : []);
    const own = next.players.filter(({ peerId }) => peerId === room?.transport.selfId);
    return own.length === wanted.length && own.every(({ localSlot }) => wanted.includes(localSlot));
  }
  /** Once the match a guest watched or quit ends, send the card changes made meanwhile. */
  function sendDeferredPlayers(): void {
    if (!joinAfterMatch || room?.mode !== 'client' || !view || view.matchRunning) return;
    joinAfterMatch = false;
    // The roster alone does not unlock the client lobby.
    room.lobby.endMatch();
    const slots = menu.getSettings().slots;
    const serialized = JSON.stringify(slots);
    if (serialized === sentGuestSlots) return;
    try {
      sentGuestSlots = serialized;
      automaticJoinInFlight = true;
      room.lobby.setPlayers(slots);
    } catch (error) {
      automaticJoinInFlight = false;
      onlineSection.setError(error instanceof Error ? error.message : 'Invalid local players.');
    }
  }
  function updateRoom(next: LobbyView | null): void {
    view = next;
    onlineSection.setView(next, room?.transport.selfId);
    onlineSection.setError(null);
    markRejectedGuestCards([]);
    menu.setGuestGameplay(room?.mode === 'client' && next ? next.settings : null);
    if (room?.mode === 'client' && next) {
      // A roster published while the match runs predates the deferred draft.
      if (automaticJoinInFlight && !next.matchRunning && sentGuestSlots !== undefined
        && acceptsDraft(next, sentGuestSlots)) automaticJoinInFlight = false;
      const chosen = menu.getSettings().slots;
      menu.setAssignedColors(chosen.map((player, localSlot) => {
        const assigned = next.players.find((entry) =>
          entry.peerId === room?.transport.selfId && entry.localSlot === localSlot);
        if (!assigned) return undefined;
        return {
          color: assigned.player.color,
          ...(assigned.player.color.toLowerCase() !== player.color.toLowerCase()
            && assigned.colorConflictName !== undefined && { conflictName: assigned.colorConflictName }),
        };
      }));
    } else {
      menu.setAssignedColors(null);
    }
    menu.setOnlineMode(next ? next.players.filter(({ peerId }) => peerId !== room?.transport.selfId).length : null);
    syncPhones(menu.getSettings().slots);
    sendDeferredPlayers();
  }
  function leaveRoom(winner?: string): void {
    joinAfterMatch = false;
    automaticJoinInFlight = false;
    room?.lobby.leave();
    room = undefined;
    sentGuestSlots = undefined;
    updateRoom(null);
    menu.setGuestMode(false);
    returnToMenu(winner);
  }
  function changeSettings(next: Settings): void {
    if (!match) {
      currentLayout = chooseLayout(next);
      document.documentElement.setAttribute('data-layout', currentLayout);
    }
    const settings = match ? next : menu.setLayout(currentLayout);
    applySettings(settings);
    if (room?.mode === 'host' && !match) {
      room.lobby.setNetMode(settings.netMode);
      // A draft can have no local players, invalid fields, or be over the
      // room cap. The shell disables Start until it is valid again.
      const remoteCount = view?.players.filter(({ peerId }) => peerId !== room?.transport.selfId).length ?? 0;
      let config: MatchConfig | undefined;
      try { config = buildMatchConfig(settings, 'online-lobby'); } catch { /* Invalid draft. */ }
      if (config && config.slots.filter(({ active }) => active).length + remoteCount <= MAX_WORMS) {
        room.lobby.setSettings(config);
      }
    } else if (room?.mode === 'client' && view && !match && !joinAfterMatch) {
      const serialized = JSON.stringify(settings.slots);
      if (serialized !== sentGuestSlots) {
        try {
          room.lobby.setPlayers(settings.slots);
          sentGuestSlots = serialized;
        } catch (error) {
          onlineSection.setError(error instanceof Error ? error.message : 'Invalid local players.');
        }
      }
    }
    syncPhones(settings.slots);
  }
  async function joinRoom(code: string, watch: boolean): Promise<void> {
          markRejectedGuestCards([]);
          const { slots: chosen } = buildMatchConfig(menu.getSettings(), 'online-lobby');
          const slots = watch ? chosen.map((slot) => ({ ...slot, active: false })) : chosen;
          joinAfterMatch = watch;
          automaticJoinInFlight = false;
          sentGuestSlots = JSON.stringify(slots);
          menu.setGuestMode(true);
          let transport: Transport | undefined;
          let timeout: ReturnType<typeof setTimeout> | undefined;
          try {
            transport = await TrysteroTransport.connect(code);
            if (disposed) { transport.close(); return; }
            const lobby = createClientLobby(transport, code, slots, {
              onView: updateRoom,
              onStart(start) {
                if (room && view) {
                  returnToMenu(undefined, false);
                  startMatch(start.config, start.seed, { room, start });
                }
              },
              // A guest already on statistics keeps reading them; continuing returns home.
              onAbort() { if (!statsScreen) returnToMenu(); },
              onHostLeave() { leaveRoom(match?.winner()); },
              onError(error) {
                const wasAutomatic = automaticJoinInFlight;
                automaticJoinInFlight = false;
                if (wasAutomatic && error.message === MATCH_ALREADY_STARTED) {
                  joinAfterMatch = true;
                  sentGuestSlots = undefined;
                  sendDeferredPlayers();
                  return;
                }
                onlineSection.setError(error.message);
                markRejectedGuestDraft();
              },
            }, computerName);
            room = { mode: 'client', transport, lobby };
            await Promise.race([lobby.join(), new Promise<never>((_, reject) => {
              timeout = setTimeout(() => reject(new Error('No host answered. Check the room code and try again.')), JOIN_TIMEOUT_MS);
            })]);
            if (!match) changeSettings(menu.getSettings());
          } catch (error) {
            if (!disposed && room) leaveRoom();
            else {
              joinAfterMatch = false;
              automaticJoinInFlight = false;
              transport?.close();
              if (!disposed) menu.setGuestMode(false);
            }
            if (!disposed && error instanceof Error && error.message === 'Lobby is full.') markRejectedGuestDraft();
            throw error;
          } finally {
            clearTimeout(timeout);
          }
  }
  function closeStats(): boolean {
    if (!statsScreen) return false;
    if (statsFrame !== undefined) cancelAnimationFrame(statsFrame);
    statsFrame = undefined;
    statsScreen.dispose();
    statsScreen = undefined;
    statsContinue = undefined;
    statsRoot.style.display = 'none';
    return true;
  }
  function openStats(onContinue: () => void): void {
    if (!lastStats) return;
    closeStats();
    stopMenuPoll();
    padNavigator.reset();
    menuRoot.hidden = true;
    game.style.display = 'none';
    statsRoot.style.display = 'block';
    statsContinue = onContinue;
    statsScreen = createStatsScreen(statsRoot, { ...lastStats, onContinue });
    function pollStats(): void {
      statsFrame = requestAnimationFrame(pollStats);
      if (padNavigator.read(gamepadCapture.readMenu()).some((action) =>
        action === 'a' || action === 'b' || action === 'start')) onContinue();
    }
    statsFrame = requestAnimationFrame(pollStats);
  }
  function returnToMenu(winner?: string, endClientMatch = true): void {
    const closedScreen = closeStats();
    if (!match && !closedScreen) return;
    match?.stop();
    match = undefined;
    observing = false;
    if (currentLayout !== 'desktop' || chooseLayout(menu.getSettings()) !== 'desktop') changeSettings(menu.getSettings());
    else syncPhones(menu.getSettings().slots);
    if (endClientMatch && room?.mode === 'client') room.lobby.endMatch();
    cursor.setMatchMode(false);
    menu.setReadOnly(false);
    game.style.display = 'none';
    menuRoot.hidden = false;
    menu.show('players', winner ?? '');
    startMenuPoll();
  }
  function startMatch(config: MatchConfig, seed: number, online?: { room: Room; start: LobbyStart }): void {
    closeStats();
    if (match) return;
    const owned = online?.start.slots.filter(({ peerId }) => peerId === online.room.transport.selfId)
      .sort((a, b) => a.localSlot - b.localSlot);
    observing = online?.room.mode === 'client' && owned?.length === 0;
    if (observing) syncPhones(menu.getSettings().slots);
    stopMenuPoll();
    menu.setReadOnly(true);
    menuRoot.hidden = true;
    game.style.display = 'flex';
    const state = createMatch(config, seed);
    const recorder = createStatsRecorder(state.worms.map((worm) => worm.slot));
    const bindings = (online ? menu.getSettings().slots : config.slots).map((slot) => slot.binding);
    const seated = online ? (owned ?? []).map(({ slot, localSlot }) => ({ slot, localSlot }))
      : config.slots.flatMap((slot, index) => slot.active ? [{ slot: index, localSlot: index }] : []);
    let touchInput: TouchInput | undefined;
    const touchScreen = currentLayout === 'desktop' ? undefined : createTouchScreen(game, stage, {
      mode: currentLayout,
      slots: seated.map(({ slot }) => slot),
      held: (seat) => touchInput?.held(seat) ?? 0,
      onPause: () => match?.togglePause(),
      onRelayout: () => pause.refreshRotation(),
    });
    if (touchScreen) {
      overlay.style.display = 'none';
      touchInput = new TouchInput(touchScreen.controls, touchScreen.layout, seated.map(({ localSlot }) => localSlot));
    }
    const keyboard = observing ? undefined : new KeyboardInput(window, bindings);
    const gamepad = observing ? undefined : new GamepadInput(bindings);
    const input: InputSource = {
      read() {
        const keys = keyboard?.read() ?? [];
        const pads = gamepad?.read() ?? [];
        const phones = phoneRoom?.input?.read();
        const touch = touchInput?.read() ?? [];
        return bindings.map((binding, index) => {
          const other = binding.kind === 'phone' ? phones?.[index] ?? 0
            : binding.kind === 'gamepad' ? pads[index] ?? 0 : keys[index] ?? 0;
          return (other | (touch[index] ?? 0)) as TickInput;
        });
      },
      dispose() {
        keyboard?.dispose();
        gamepad?.dispose();
        touchInput?.dispose();
      },
    };
    const hud = touchScreen ?? createHud(overlay, observing, () => recorder.totals());
    const sequence = touchScreen
      ? createStartSequence(stage, { skipEndMessages: true, rotation: touchScreen.arenaRotation })
      : createStartSequence(stage);
    const roundShots = recordRoundShots(renderer, canvas);
    // Guests do not step the sim, so only local and host matches have a replay.
    const replayLog = online?.room.mode === 'client' ? undefined : createReplayLog(seed);
    const autoSaveReplay = import.meta.env.DEV && new URLSearchParams(window.location.search).has('debug');
    const matchAudio: Pick<GameAudio, 'play'> = !replayLog ? audio : {
      play(events, current) {
        audio.play(events, current);
        if (!current) return;
        replayLog.record(current, events);
        if (autoSaveReplay && events.some((event) => event.type === 'death')) {
          saveToDevServer(replayLog.name, replayLog.serialize(current));
        }
      },
    };
    cursor.setMatchMode(true);
    const localSlots = new Map(owned?.map(({ slot, localSlot }) => [slot, localSlot]));
    function phoneFeedback(events: readonly SimEvent[]): void {
      if (!online) phoneRoom?.input?.feedback(events);
      else phoneRoom?.input?.feedback(events.flatMap((event) => {
        if (event.type !== 'death') return [];
        const localSlot = localSlots.get(event.worm);
        return localSlot === undefined ? [] : [{ ...event, worm: localSlot }];
      }));
    }
    function finish(winner: number): void {
      const final = getState();
      lastStats = {
        series: buildMatchSeries(recorder.log()), totals: recorder.totals(),
        players: final.worms.map((worm) => ({
          slot: worm.slot, name: final.config.slots[worm.slot].name, color: final.config.slots[worm.slot].color,
          score: worm.score, gaps: worm.gapsCrossed, distance: worm.distance,
        })),
        targetScore: targetScore(final.worms.length),
        roundShots: roundShots.shots,
        replay: replayLog && { filename: `pune2-${replayLog.name}.json`, content: replayLog.serialize(final) },
        winner: { name: final.config.slots[winner].name, color: final.config.slots[winner].color },
      };
      match?.stop();
      cursor.setMatchMode(false);
      if (online?.room.mode === 'host') online.room.lobby.endMatch();
      menu.setLastMatchStatisticsAvailable(true);
      openStats(() => returnToMenu(config.slots[winner].name));
    }
    let stopLoop: () => void;
    let setLoopPaused: ((value: boolean) => void) | undefined;
    let getState = () => state;
    let hostSession: HostSession | undefined;
    let clientSession: ClientSession | undefined;
    let rollbackSession: RollbackSession | undefined;
    let pauseState: 'running' | 'paused' | 'countdown' = 'running';
    let observerMenu = false;
    let countdownTimer: ReturnType<typeof setTimeout> | undefined;
    function pauseNames(): string[] {
      return online
        ? (owned ?? []).map(({ slot }) => config.slots[slot].name)
        : config.slots.filter((slot) => slot.active).map((slot) => slot.name);
    }
    function showPause(names: readonly string[], delay = 0): void {
      clearTimeout(countdownTimer);
      pauseState = 'paused';
      setLoopPaused?.(true);
      cursor.setMatchMode(false);
      pause.show(names, delay);
    }
    function continuePlay(): void {
      pauseState = 'running';
      setLoopPaused?.(false);
      cursor.setMatchMode(!observerMenu);
      if (observerMenu) pause.show();
      else pause.hide();
    }
    function showCountdown(duration: number, completeLocally: boolean): void {
      pauseState = 'countdown';
      pause.countdown(duration);
      if (completeLocally) countdownTimer = setTimeout(continuePlay, duration);
    }
    function resume(): void {
      if (pauseState !== 'paused') return;
      if (rollbackSession) {
        if (online?.room.mode === 'host') rollbackSession.resume();
        else rollbackSession.requestResume();
      } else if (hostSession) hostSession.resume();
      else if (clientSession) clientSession.requestResume();
      else showCountdown(RESUME_COUNTDOWN_MS, true);
    }
    function quit(): void {
      if (online?.room.mode === 'client') {
        // A guest stays in the room: its worms go straight and card edits wait for the next match (D45).
        if (rollbackSession) rollbackSession.quit();
        else owned?.forEach(({ slot }) => clientSession?.setInput(slot, 0));
        joinAfterMatch = true;
        returnToMenu(undefined, false);
        // The overlay can outlast the match, so the room may already be open again.
        sendDeferredPlayers();
        return;
      }
      // The host ends the match for everyone; the room stays open.
      if (online) online.room.lobby.abortMatch();
      returnToMenu();
    }
    const pause = touchScreen
      ? createPause(touchScreen.pauseHost, {
        onResume: resume, onQuit: quit, onDismiss: () => match?.togglePause(),
      }, observing, { rotation: touchScreen.pauseRotation })
      : createPause(stage, { onResume: resume, onQuit: quit }, observing);
    if (online && view && online.start.netMode === 'rollback') {
      let dropped = false;
      const unsubscribeDrop = online.room.transport.onMessage((peer, message) => {
        if (peer !== view?.hostId || readMatchEpoch(message) !== online.start.epoch) return;
        if (message.type === 'peer-drop' && message.peerId === online.room.transport.selfId) dropped = true;
        if (message.type === 'snapshot' && message.dropped?.some(({ peerId }) => peerId === online.room.transport.selfId)) {
          dropped = true;
        }
      });
      const session = new RollbackSession({
        epoch: online.start.epoch, state, transport: online.room.transport, slots: online.start.slots,
        codec: snapshot, hostId: view.hostId,
        onSnapshot(next) { loop.restore(next); },
        onPause(names) { showPause(names, online.room.mode === 'client' ? GUEST_RESUME_GRACE_MS : 0); },
        onResume(duration) { showCountdown(duration, false); },
        onContinue: continuePlay,
      });
      rollbackSession = session;
      const loop = startRollbackLoop(session, () => {
        if (dropped || observing) return;
        const inputs = input.read();
        owned?.forEach(({ slot, localSlot }) => session.setInput(slot, inputs[localSlot] ?? 0));
      }, renderer, hud, audio, finish, {
        overlay: sequence, recorder,
        onConfirmed(tick, confirmed) {
          phoneFeedback(tick.events);
          replayLog?.recordConfirmed(tick);
          if (autoSaveReplay && replayLog && tick.events.some((event) => event.type === 'death')) {
            saveToDevServer(replayLog.name, replayLog.serialize(confirmed));
          }
        },
        onRoundEnd(confirmed, events) {
          const endEvents = events.filter((event) => event.type === 'round-end');
          roundShots.renderer.render(confirmed, confirmed, 1, endEvents);
          renderer.rollbackTo?.(confirmed.tick);
        },
      });
      getState = () => loop.confirmedState();
      stopLoop = () => { loop.stop(); session.dispose(); unsubscribeDrop(); };
      setLoopPaused = loop.setPaused;
    } else if (online?.room.mode === 'client' && view) {
      const session = new ClientSession({
        epoch: online.start.epoch,
        state, transport: online.room.transport, slots: online.start.slots, codec: snapshot, hostId: view.hostId,
        onTick(next, events) { loop.tick(next, events); phoneFeedback(events); },
        onSnapshot(next) { loop.restore(next); },
        onPause(names) { showPause(names, GUEST_RESUME_GRACE_MS); },
        onResume(duration) { showCountdown(duration, true); },
      });
      clientSession = session;
      const loop = startClientLoop(state, () => {
        if (observing) return;
        const inputs = input.read();
        owned?.forEach(({ slot, localSlot }) => session.setInput(slot, inputs[localSlot] ?? 0));
      }, roundShots.renderer, hud, matchAudio, finish, { introMs: 0, overlay: sequence, recorder });
      getState = () => session.state;
      stopLoop = () => { loop.stop(); session.dispose(); };
      setLoopPaused = loop.setPaused;
    } else if (online) {
      const session = new HostSession({
        epoch: online.start.epoch,
        state, transport: online.room.transport, slots: online.start.slots, codec: snapshot,
        onPause: showPause,
        onResume(duration) { showCountdown(duration, false); },
        onContinue: continuePlay,
      });
      hostSession = session;
      const loop = startLoop(state, input, roundShots.renderer, hud, matchAudio, finish, {
        introMs: 0, overlay: sequence, onTick: phoneFeedback, recorder,
        step(inputs) {
          owned?.forEach(({ slot, localSlot }) => session.setInput(slot, inputs[localSlot] ?? 0));
          return session.step().events;
        },
      });
      stopLoop = () => { loop.stop(); session.dispose(); };
      setLoopPaused = loop.setPaused;
    } else {
      const loop = startLoop(state, input, roundShots.renderer, hud, matchAudio, finish, {
        introMs: introDurationMs(state), overlay: sequence, recorder,
        ...(phoneRoom && { onTick: phoneFeedback }),
      });
      stopLoop = loop.stop;
      setLoopPaused = loop.setPaused;
    }
    let matchStopped = false;
    let wakeLock: WakeLockSentinel | undefined;
    let wakePending = false;
    function requestWakeLock(): void {
      if (!touchScreen || matchStopped || document.hidden || wakePending || (wakeLock && !wakeLock.released)) return;
      if (!navigator.wakeLock) return;
      wakePending = true;
      void navigator.wakeLock.request('screen').then((lock) => {
        wakePending = false;
        if (matchStopped || document.hidden) { void lock.release(); return; }
        wakeLock = lock;
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = undefined; }, { once: true });
      }).catch(() => { wakePending = false; });
    }
    function visibilityChanged(): void {
      if (!document.hidden) requestWakeLock();
      else if (!online) {
        if (pauseState === 'countdown') showPause(pauseNames());
        else if (pauseState === 'running') match?.togglePause();
      }
    }
    match = {
      togglePause() {
        if (observing) {
          observerMenu = !observerMenu;
          if (pauseState !== 'running') return;
          cursor.setMatchMode(!observerMenu);
          if (observerMenu) pause.show();
          else pause.hide();
          return;
        }
        if (online?.room.mode === 'client' || pauseState === 'countdown') return;
        if (pauseState === 'paused') {
          resume();
        } else {
          const names = pauseNames();
          if (rollbackSession) rollbackSession.pause(names);
          else if (hostSession) hostSession.pause(names);
          else showPause(names);
        }
      },
      winner() {
        const current = getState();
        if (current.phase !== 'match-end') return undefined;
        const winner = current.worms.reduce((best, worm) => worm.score > best.score ? worm : best);
        return current.config.slots[winner.slot].name;
      },
      stop() {
        if (matchStopped) return;
        matchStopped = true;
        clearTimeout(countdownTimer);
        stopLoop();
        input.dispose();
        sequence.dispose();
        pause.dispose();
        hud.dispose();
        if (touchScreen) {
          overlay.style.display = '';
          document.removeEventListener('visibilitychange', visibilityChanged);
          if (wakeLock) void wakeLock.release().catch(() => {});
        }
      },
    };
    if (touchScreen) {
      document.addEventListener('visibilitychange', visibilityChanged);
      requestWakeLock();
    }
  }
  const onlineSection = createOnlineSection({
    async create(requestedCode) {
      const code = requestedCode?.trim() || crypto.randomUUID();
      buildMatchConfig(menu.getSettings(), 'online');
      const transport = await TrysteroTransport.connect(code);
      try {
        if (disposed) { transport.close(); return; }
        if (match) throw new Error('Finish the local match before creating a room.');
        const lobby = createHostLobby(transport, code, buildMatchConfig(menu.getSettings(), 'online'), {
          onView: updateRoom,
          onStart(start) {
            if (room) {
              returnToMenu(undefined, false);
              startMatch(start.config, start.seed, { room, start });
            }
          },
        }, computerName, menu.getSettings().netMode);
        room = { mode: 'host', transport, lobby };
        updateRoom(lobby.getView());
      } catch (error) {
        transport.close();
        throw error;
      }
    },
    join: (code) => joinRoom(code, false),
    watch: (code) => joinRoom(code, true),
    leave: () => leaveRoom(),
    setComputerName(name) {
      computerName = name;
      saveComputerName(name);
      room?.lobby.setComputerName(name);
    },
  }, window.location.href, computerName, webRtcAvailable);
  const menu = createMenuShell(menuRoot, {
    sections: [bindingsSection, bonusesSection],
    onlineSection,
    onStart(config) {
      const seed = Date.now() >>> 0;
      if (room?.mode === 'host') {
        room.lobby.setNetMode(menu.getSettings().netMode);
        room.lobby.setSettings(config);
        room.lobby.start(seed);
      } else if (!room) startMatch(config, seed);
    },
    onLastMatchStatistics: () => openStats(() => returnToMenu()),
    onSettingsChange: changeSettings,
    onCue: (cue) => audio.cue(cue),
  });
  onlineSection.reveal();
  changeSettings(menu.getSettings());
  startMenuPoll();
  const onResize = (): void => {
    if (!match) changeSettings(menu.getSettings());
  };
  window.addEventListener('resize', onResize);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (statsScreen) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && (event.code === 'Enter' || event.code === 'Escape')) {
        statsContinue?.();
      }
      return;
    }
    if (match) {
      if (event.code === 'Escape') {
        event.preventDefault();
        if (!event.repeat) match.togglePause();
      } else if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
        event.preventDefault();
      }
      return;
    }
    menu.clearPadInput();
    const capturing = bindingsSection.capturing;
    const captured = new KeyboardEvent('keydown', {
      code: event.code, key: event.key, repeat: event.repeat, cancelable: true,
    });
    if (!captureSource.dispatchEvent(captured)) {
      event.preventDefault();
      event.stopPropagation();
    } else if (capturing) {
      return;
    } else if (event.code === 'Escape' && !event.repeat && menu.back()) {
      event.preventDefault();
    } else if (menu.handleKey(event)) {
      event.preventDefault();
    }
  };
  window.addEventListener('keydown', onKeyDown);
  const unsubscribeLanguage = onLanguageChange(() => markRejectedGuestCards(rejectedGuestCards));
  window.addEventListener('pagehide', () => {
    unsubscribeLanguage();
    disposed = true;
    stopMenuPoll();
    closeStats();
    match?.stop();
    room?.lobby.leave();
    room = undefined;
    closePhoneRoom();
    bindingsSection.setReadOnly(true);
    gamepadCapture.dispose();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', onResize);
    menu.dispose();
    cursor.dispose();
    renderer.dispose();
    audio.dispose();
  }, { once: true });
}

void main().catch((error: unknown) => {
  console.error('Unable to start Pune 2', error);
  const app = document.querySelector('#app');
  if (app) app.textContent = t('fatalBoot');
});
