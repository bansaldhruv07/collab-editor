/**
 * Runs `fn` at most once per `waitMs`. The first call goes through immediately; calls during the wait are
 * collapsed into one trailing call that uses the LAST arguments, so a moving cursor ends at its final position.
 */
export function throttle(fn, waitMs) {
  let lastRun = -Infinity;
  let timer = null;
  let pendingArgs = null;

  const run = (args) => {
    lastRun = Date.now();
    timer = null;
    pendingArgs = null;
    fn(...args);
  };

  const throttled = (...args) => {
    const remaining = waitMs - (Date.now() - lastRun);
    if (remaining <= 0) {
      if (timer) clearTimeout(timer);
      run(args);
      return;
    }
    pendingArgs = args;
    timer ??= setTimeout(() => {
      run(pendingArgs);
    }, remaining);
  };

  throttled.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pendingArgs = null;
  };
  return throttled;
}
