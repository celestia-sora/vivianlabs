"use client";
import { useEffect, useState } from "react";
import { isSceneImageReady, preloadSceneImage } from "@/lib/scene-preload";
import { startTiming, finishTiming, cancelTiming, type LocalTiming } from "@/lib/performance";

export function SceneBackground({ source, preview, timing }: { source: string; preview?: string; timing?: LocalTiming }) {
  const [loaded, setLoaded] = useState({ source: "", fade: false });
  const fullReady = loaded.source === source || isSceneImageReady(source);
  const displayedSource = fullReady ? source : loaded.source;
  useEffect(() => {
    let cancelled = false;
    const cacheHit = isSceneImageReady(source);
    const loadTiming = startTiming("scene_load_to_full_image");
    void preloadSceneImage(source).then(() => {
      if (!cancelled) { setLoaded((previous) => ({ source, fade: !cacheHit && !previous.source })); finishTiming(loadTiming, { cacheHit }); }
    }).catch(() => { finishTiming(loadTiming, { cacheHit, failed: true }); });
    return () => { cancelled = true; cancelTiming(loadTiming); };
  }, [source, timing]);
  useEffect(() => {
    // dom already has the target layer before this mark
    const frame = requestAnimationFrame(() => finishTiming(timing, { cacheHit: isSceneImageReady(source), presentation: fullReady ? "full" : displayedSource ? "previous" : preview ? "preview" : "placeholder" }));
    return () => cancelAnimationFrame(frame);
  }, [source, preview, timing, fullReady, displayedSource]);
  return <>
    <div key={`preview:${source}`} className="scene-background scene-layer" style={{ backgroundImage: preview ? `url("${preview}")` : "linear-gradient(145deg, #352944, #171b2c)" }} aria-hidden="true" />
    {displayedSource && <div key={displayedSource} className={`scene-background scene-layer${loaded.source === displayedSource && loaded.fade ? " scene-entering" : ""}`} style={{ backgroundImage: `url("${displayedSource}")` }} aria-hidden="true" />}
  </>;
}
