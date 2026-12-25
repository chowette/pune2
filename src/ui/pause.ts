import { t } from '../i18n';
import './pause.css';

export interface PauseOverlay {
  show(names?: readonly string[], resumeDelayMs?: number): void;
  countdown(durationMs: number): void;
  hide(): void;
  dispose(): void;
}

/** Mount a match-local pause overlay in the positioned arena stage. */
export function createPause(
  container: HTMLElement,
  actions: { onResume(): void; onQuit(): void },
  observing = false,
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
  const choices = observing ? [quit] : [resume, quit];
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
    const enabled = choices.filter((button) => !button.disabled);
    const current = enabled.indexOf(doc.activeElement as HTMLButtonElement);
    const step = event.code === 'ArrowDown' ? 1 : -1;
    enabled[(current + step + enabled.length) % enabled.length].focus();
  };
  resume.addEventListener('click', actions.onResume);
  quit.addEventListener('click', actions.onQuit);
  overlay.addEventListener('keydown', onKeyDown);
  if (observing) overlay.append(title, status, quit);
  else overlay.append(title, resume, quit);
  container.append(overlay);

  return {
    show(names, resumeDelayMs = 0) {
      clearTimers();
      status.textContent = names ? t('pausedBy', names.join(', ')) : observing ? '' : t('paused');
      resume.disabled = resumeDelayMs > 0;
      if (resume.disabled) enableTimer = setTimeout(() => { resume.disabled = false; }, resumeDelayMs);
      overlay.hidden = false;
      (observing || resume.disabled ? quit : resume).focus();
    },
    countdown(durationMs) {
      clearTimers();
      resume.disabled = true;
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
      overlay.removeEventListener('keydown', onKeyDown);
      overlay.remove();
    },
  };
}
