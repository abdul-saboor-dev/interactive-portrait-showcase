/**
 * useFramePreloader.js
 * Thin React adapter over FrameLoader (frameLoader.js).
 *
 * The engine owns the queue, cache, retries and predictive prioritisation;
 * this hook only mirrors its throttled progress into React state. The
 * baseline version re-rendered the app on every one of the 340 frame loads
 * and read refs during render — progress now arrives at most ~7×/second,
 * plus one immediate update when the centre frame lands.
 */

import { useState, useEffect, useCallback } from 'react';
import { FrameLoader } from './frameLoader.js';
import { COLS, ROWS } from './frameData.js';

export function useFramePreloader() {
  const [loader] = useState(() => new FrameLoader());
  const [progress, setProgress] = useState({
    centerLoaded: false, criticalProgress: 0, loadedCount: 0,
  });

  useEffect(() => {
    loader.setProgressHandler((p) => setProgress((prev) => (
      prev.centerLoaded === p.centerLoaded &&
      prev.criticalProgress === p.criticalProgress &&
      prev.loadedCount === p.loadedCount ? prev : p
    )));
    loader.start();
    return () => {
      loader.setProgressHandler(null);
      loader.destroy();
    };
  }, [loader]);

  const getImage = useCallback((idx) => loader.getImage(idx), [loader]);
  const prioritize = useCallback(
    (col, row, dirCol = 0, dirRow = 0) => loader.prioritize(col, row, dirCol, dirRow),
    [loader],
  );

  return {
    getImage,
    loadedSet: loader.loadedSet,
    loadedCount: progress.loadedCount,
    total: COLS * ROWS,
    isCenterLoaded: progress.centerLoaded,
    criticalProgress: progress.criticalProgress,
    prioritize,
  };
}
