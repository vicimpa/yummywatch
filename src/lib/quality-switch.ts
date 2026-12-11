import type { PlaybackMedia } from '~/lib/playback-media';
import { selectedPlaybackRate, setTemporaryPlaybackRate } from './playback-rate';

// Decode the replacement silently while the live video keeps playing.
export function warmQualitySwitch(
  live: PlaybackMedia,
  next: PlaybackMedia,
  commit: () => void,
  failed: () => void,
  recoveryPosition?: () => number | undefined
) {
  let cancelled = false,
    playing = false,
    frameReady = !next.requestVideoFrameCallback,
    aligned = false;
  let stationary: boolean | undefined;
  let liveTime = live.currentTime;
  let advancingAt = performance.now();
  let frame: number | undefined;
  let lastTime = next.currentTime;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = setTimeout(() => {
    stop();
    failed();
  }, 20000);

  next.muted = true;

  const stop = () => {
    cancelled = true;
    clearTimeout(timer);
    clearTimeout(deadline);
    if (frame !== undefined) next.cancelVideoFrameCallback?.(frame);
    live.removeEventListener('seeking', realign);
    live.removeEventListener('pause', realign);
  };

  const realign = () => {
    aligned = false;
  };

  live.addEventListener('seeking', realign);
  live.addEventListener('pause', realign);

  const decoded = () => {
    if (frame !== undefined) next.cancelVideoFrameCallback?.(frame);
    frameReady = !next.requestVideoFrameCallback;
    if (next.requestVideoFrameCallback)
      frame = next.requestVideoFrameCallback(() => {
        frameReady = true;
      });
  };

  const check = () => {
    if (cancelled) return;
    const recovery = recoveryPosition?.();
    if (Math.abs(live.currentTime - liveTime) > 0.01) {
      liveTime = live.currentTime;
      advancingAt = performance.now();
    }
    const paused =
      live.paused ||
      !!live.error ||
      recovery !== undefined ||
      (!live.seeking && performance.now() - advancingAt >= 750);
    // A waiting or failed live decoder has a fixed position. Prepare one frame
    // at that position without running the replacement ahead of it.
    if (paused !== stationary) {
      stationary = paused;
      aligned = false;
    }
    next.volume = live.volume;
    if (paused) {
      if (!next.paused) next.pause();
    } else if (next.paused && !playing) {
      playing = true;
      void next.play().then(
        () => {
          playing = false;
        },
        () => {
          playing = false;
          if (!cancelled && !stationary) {
            stop();
            failed();
          }
        }
      );
    }

    const end = Number.isFinite(next.duration) ? Math.max(0, next.duration - 0.1) : Infinity;
    const position = Math.min(recovery ?? live.currentTime, end);
    const delta = next.currentTime - position;

    // WebKit may suppress presentation callbacks for an opacity:0 native HLS
    // layer. A progressing ready decoder is also evidence of a prepared frame.
    if (!next.seeking && next.readyState >= 3 && next.currentTime > lastTime + 0.01)
      frameReady = true;
    lastTime = next.currentTime;
    // Repeatedly seeking to a moving clock starves slow decoders (notably
    // CVH). Align once, then let the muted replacement catch up naturally.
    setTemporaryPlaybackRate(
      next,
      selectedPlaybackRate(live) *
        (paused ? 1 : Math.abs(delta) > 0.1 ? (delta < 0 ? 1.25 : 0.75) : 1)
    );
    if (!next.seeking && !aligned && Math.abs(delta) > 0.15) {
      aligned = true;
      next.currentTime = Math.min(position + (paused ? 0 : 0.04), end);
      decoded();
    } else if (
      !next.seeking &&
      next.readyState >= 2 &&
      (paused || (!next.paused && frameReady)) &&
      Math.abs(delta) <= 0.15
    ) {
      stop();
      commit();

      return;
    }
    timer = setTimeout(check, 40);
  };

  decoded();
  check();

  return stop;
}
