// Written by tools/demo-video/promo/publish.mjs: fingerprint of the published demo files.
// The media are served with a one-year immutable cache, so their URLs carry it to reach browsers.
export const DEMO_VIDEO_VERSION = 'be81dfa78f';

export const demoVideoUrls = (locale: string) => {
  const v = `?v=${DEMO_VIDEO_VERSION}`;
  const base = `/media/landing/demo-${locale}`;
  return {
    webm: `${base}.webm${v}`,
    mp4: `${base}.mp4${v}`,
    poster: `/media/landing/demo-poster.webp${v}`,
    vtt: { fr: `/media/landing/demo-fr.vtt${v}`, en: `/media/landing/demo-en.vtt${v}` },
  };
};
