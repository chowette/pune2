import { t } from '../i18n';
import './pause.css';

export interface PauseOverlay {
  show(names?: readonly string[], resumeDelayMs?: number): void;
  refreshRotation(): void;
  countdown(durationMs: number): void;
  hide(): void;
  dispose(): void;
}

/** Mount a match-local pause overlay in the positioned arena stage. */
export function createPause(
  container: HTMLElement,
  actions: { onResume(): void; onQuit(): void; onDismiss?(): void },
  observing = false,
  options?: { rotation(): number },
): PauseOverlay {
  const doc = container.ownerDocument;
  const overlay = doc.createElement('section');
  overlay.className = 'pause';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', t(observing ? 'observing' : 'paused'));
  overlay.setAttribute('aria-modal', 'true');
  const title = doc.createElement('h2');
  title.textContent = t(observing ? 'observing' : 'paused');
  const status = observing ? doc.createElement('p') : title;
  const resume = doc.createElement('button');
  resume.type = 'button';
  resume.textContent = t('resume');
  const quit = doc.createElement('button');
  quit.type = 'button';
  quit.textContent = t('quitToMenu');
  const dismiss = observing && actions.onDismiss ? doc.createElement('button') : undefined;
  if (dismiss && actions.onDismiss) {
    dismiss.type = 'button';
    dismiss.textContent = t('back');
    dismiss.addEventListener('click', actions.onDismiss);
  }
  const choices = dismiss ? [dismiss, quit] : observing ? [quit] : [resume, quit];
  let enableTimer: ReturnType<typeof setTimeout> | undefined;
  let countdownTimer: ReturnType<typeof setInterval> | undefined;
  function clearTimers(): void {
    clearTimeout(enableTimer);
    clearInterval(countdownTimer);
    enableTimer = undefined;
    countdownTimer = undefined;
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'ArrowUp' && event.code !== 'ArrowDown') return;
    event.preventDefault();
    const enabled = choices.filter((button) => !button.disabled && !button.hidden);
    const current = enabled.indexOf(doc.activeElement as HTMLButtonElement);
    const step = event.code === 'ArrowDown' ? 1 : -1;
    enabled[(current + step + enabled.length) % enabled.length].focus();
  };
  resume.addEventListener('click', actions.onResume);
  quit.addEventListener('click', actions.onQuit);
  overlay.addEventListener('keydown', onKeyDown);
  const dialog = options ? doc.createElement('div') : overlay;
  if (options) {
    dialog.className = 'pause__dialog';
    overlay.append(dialog);
  }
  if (observing) dialog.append(title, status, ...choices);
  else dialog.append(title, ...choices);
  container.append(overlay);

  function refreshRotation(): void {
    if (options && !overlay.hidden) dialog.style.transform = `rotate(${options.rotation()}deg)`;
  }
  return {
    show(names, resumeDelayMs = 0) {
      clearTimers();
      status.textContent = names ? t('pausedBy', names.join(', ')) : observing ? '' : t('paused');
      // Back dismisses the observer's own menu, not a shared pause.
      if (dismiss) dismiss.hidden = names !== undefined;
      resume.disabled = resumeDelayMs > 0;
      if (resume.disabled) enableTimer = setTimeout(() => { resume.disabled = false; }, resumeDelayMs);
      overlay.hidden = false;
      refreshRotation();
      (observing || resume.disabled ? quit : resume).focus();
    },
    refreshRotation,
    countdown(durationMs) {
      clearTimers();
      resume.disabled = true;
      if (dismiss) dismiss.hidden = true;
      const start = performance.now();
      const update = () => {
        status.textContent = t('resumingIn', Math.max(1, Math.ceil((durationMs - (performance.now() - start)) / 1000)));
      };
      update();
      countdownTimer = setInterval(update, 1000);
      quit.focus();
    },
    hide() {
      clearTimers();
      overlay.hidden = true;
    },
    dispose() {
      clearTimers();
      resume.removeEventListener('click', actions.onResume);
      quit.removeEventListener('click', actions.onQuit);
      if (dismiss && actions.onDismiss) dismiss.removeEventListener('click', actions.onDismiss);
      overlay.removeEventListener('keydown', onKeyDown);
      overlay.remove();
    },
  };
}
