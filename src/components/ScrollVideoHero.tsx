import React, { useRef, useEffect, useState, useCallback } from 'react';
import { Play, Pause, RotateCcw, Sparkles, VolumeX, Flame } from 'lucide-react';

interface ScrollVideoHeroProps {
  onExploreMenu: () => void;
}

export const ScrollVideoHero: React.FC<ScrollVideoHeroProps> = ({ onExploreMenu }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [isPlayingContinuous, setIsPlayingContinuous] = useState(false);
  const [videoDuration, setVideoDuration] = useState<number>(9);
  const [currentProgress, setCurrentProgress] = useState<number>(0);
  const [isVideoLoaded, setIsVideoLoaded] = useState(false);

  // Smooth lerping target
  const targetTimeRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);

  // Handle video metadata loaded
  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      const dur = videoRef.current.duration || 9;
      setVideoDuration(dur);
      setIsVideoLoaded(true);
      // Pre-seek to first frame
      videoRef.current.currentTime = 0.05;
    }
  };

  // Scroll listener for calculating scroll progress
  useEffect(() => {
    const handleScroll = () => {
      if (isPlayingContinuous) return; // If manually playing, don't scrub
      if (!containerRef.current || !videoRef.current) return;

      const rect = containerRef.current.getBoundingClientRect();
      const windowHeight = window.innerHeight;
      
      // Calculate progress while container is in view
      // Starts as top reaches top of viewport, finishes as container scrolls out
      const totalScrollDistance = rect.height + windowHeight * 0.5;
      const scrolled = -rect.top + windowHeight * 0.2;
      const progress = Math.min(Math.max(scrolled / totalScrollDistance, 0), 1);

      setCurrentProgress(progress);
      targetTimeRef.current = progress * (videoRef.current.duration || videoDuration);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();

    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, [isPlayingContinuous, videoDuration]);

  // Smooth animation loop (lerp) for buttery video scrubbing forward/reverse
  useEffect(() => {
    let active = true;

    const smoothStep = () => {
      if (!isPlayingContinuous && videoRef.current && isVideoLoaded) {
        const diff = targetTimeRef.current - currentTimeRef.current;
        if (Math.abs(diff) > 0.02) {
          // Smooth damping lerp
          currentTimeRef.current += diff * 0.14;
          try {
            videoRef.current.currentTime = Math.min(
              Math.max(currentTimeRef.current, 0),
              videoRef.current.duration || videoDuration
            );
          } catch {
            // Some browsers throttle rapid seek
          }
        }
      }

      if (active) {
        rafIdRef.current = requestAnimationFrame(smoothStep);
      }
    };

    rafIdRef.current = requestAnimationFrame(smoothStep);

    return () => {
      active = false;
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, [isPlayingContinuous, isVideoLoaded, videoDuration]);

  // Continuous play/pause toggle
  const togglePlayContinuous = useCallback(() => {
    if (!videoRef.current) return;

    if (isPlayingContinuous) {
      videoRef.current.pause();
      setIsPlayingContinuous(false);
      currentTimeRef.current = videoRef.current.currentTime;
      targetTimeRef.current = videoRef.current.currentTime;
    } else {
      videoRef.current.play().then(() => {
        setIsPlayingContinuous(true);
      }).catch(() => {});
    }
  }, [isPlayingContinuous]);

  const handleResetVideo = useCallback(() => {
    if (!videoRef.current) return;
    videoRef.current.pause();
    setIsPlayingContinuous(false);
    videoRef.current.currentTime = 0.05;
    currentTimeRef.current = 0.05;
    targetTimeRef.current = 0.05;
    setCurrentProgress(0);
  }, []);

  return (
    <section
      ref={containerRef}
      className="relative text-stone-100 overflow-hidden border-b border-amber-950/60 bg-stone-950 min-h-[580px] lg:min-h-[660px] flex items-center"
    >
      {/* 3D Biryani Handi Video Container (Scroll-Synchronized) */}
      <div className="absolute inset-0 z-0 overflow-hidden">
        <video
          ref={videoRef}
          src="/images/hero-biryani.mp4"
          poster="/images/hero-mess.jpg"
          muted
          playsInline
          preload="auto"
          onLoadedMetadata={handleLoadedMetadata}
          onEnded={() => setIsPlayingContinuous(false)}
          className="w-full h-full object-cover object-center scale-[1.03] filter brightness-95 contrast-[1.08]"
        />

        {/* Luxury Warm Scrim Overlays (Dark Bronze, Turmeric, Saffron & Charcoal) */}
        <div className="absolute inset-0 bg-gradient-to-r from-stone-950/95 via-stone-950/80 to-stone-950/60 lg:to-stone-950/40 pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-t from-stone-950 via-stone-950/50 to-stone-950/70 pointer-events-none" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(217,119,6,0.12),transparent_70%)] pointer-events-none" />
      </div>

      {/* Content Container */}
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-20 w-full">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          
          {/* Left Hero Narrative Card */}
          <div className="lg:col-span-7 space-y-6 bg-stone-950/75 backdrop-blur-md p-6 sm:p-8 rounded-2xl border border-amber-500/30 shadow-2xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-400 tracking-wider uppercase">
              <span className="flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-amber-500" />
                Military &amp; Homestyle Mess
              </span>
              <span aria-hidden="true">&middot;</span>
              <span>Alair, Telangana</span>
              <span aria-hidden="true">&middot;</span>
              <span>Est. 1998</span>
            </div>

            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-serif font-bold text-stone-50 leading-[1.14] tracking-tight">
              Slow-Dum Biryani. Wood-Fired Curries. <span className="text-amber-400 italic">Authentic Mess Meals.</span>
            </h1>

            <p className="text-sm sm:text-base text-stone-200 max-w-2xl leading-relaxed font-normal">
              Hand-hammered copper handis, slow-steamed basmati with aromatic spices, tender bone-in cuts, and piping hot banana leaf service cooked fresh every morning.
            </p>

            {/* Scroll-Driven Video Playback Indicator & Interactive Controls */}
            <div className="p-3.5 bg-stone-900/90 rounded-xl border border-amber-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5">
                <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                <span className="text-stone-300 font-medium">
                  {isPlayingContinuous ? (
                    'Playing 3D Biryani Slow-Motion Reveal'
                  ) : (
                    'Scroll page to scrub the 3D Biryani Handi reveal'
                  )}
                </span>
              </div>

              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={togglePlayContinuous}
                  className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-lg font-semibold flex items-center gap-1.5 transition cursor-pointer"
                >
                  {isPlayingContinuous ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>Play Animation</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleResetVideo}
                  title="Reset video to handi start"
                  className="p-1.5 text-stone-400 hover:text-white bg-stone-800 rounded-lg transition cursor-pointer"
                  aria-label="Reset animation"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Primary Action Buttons (Mobile-First, Full-width or inline) */}
            <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full">
              <button
                type="button"
                onClick={onExploreMenu}
                className="w-full sm:w-auto min-h-[46px] px-6 py-3 bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-stone-950 font-bold rounded-xl transition-all shadow-lg shadow-amber-950/50 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap text-sm"
              >
                <span>Order Food Online</span>
                <Sparkles className="w-4 h-4 text-stone-950" />
              </button>

              <div className="flex items-center justify-center sm:justify-start gap-1.5 text-xs text-amber-300/90 font-medium px-2 py-1">
                <span>Direct delivery across Alair &middot; Live GPS distance pricing</span>
              </div>
            </div>
          </div>

          {/* Right Showcase Capsule / Floating Badge */}
          <div className="lg:col-span-5 hidden lg:flex flex-col items-end">
            <div className="bg-stone-950/80 backdrop-blur-md p-4 rounded-2xl border border-amber-500/30 text-right space-y-1 shadow-2xl max-w-xs">
              <span className="text-[10px] uppercase font-bold tracking-widest text-amber-400 block">
                Official Signature Dish
              </span>
              <h3 className="text-base font-serif font-bold text-white">
                Hyderabadi Dum Biryani
              </h3>
              <p className="text-xs text-stone-300">
                Opened fresh from wood-fired copper handis with saffron, mint, and whole roasted spices.
              </p>
              <div className="pt-2 flex items-center justify-end gap-1.5 text-[11px] text-amber-300">
                <VolumeX className="w-3 h-3 text-stone-400" />
                <span>Scroll down &uarr;&darr; to control 3D steam &amp; spices</span>
              </div>
            </div>
          </div>

        </div>
      </div>
    </section>
  );
};
