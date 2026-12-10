import React, { useRef, useEffect, useState, useCallback } from 'react';
import { VolumeX, Search } from 'lucide-react';

interface HeroSectionProps {
  onExploreMenu: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  vegFilter: 'all' | 'veg' | 'non-veg';
  onVegFilterChange: (filter: 'all' | 'veg' | 'non-veg') => void;
}

export const HeroSection: React.FC<HeroSectionProps> = ({
  onExploreMenu,
  searchQuery,
  onSearchChange,
  vegFilter,
  onVegFilterChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [isPlayingContinuous, setIsPlayingContinuous] = useState(false);
  const [videoDuration, setVideoDuration] = useState<number>(9);
  const [isVideoLoaded, setIsVideoLoaded] = useState(false);

  // Smooth lerping target
  const targetTimeRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);

  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      const dur = videoRef.current.duration || 9;
      setVideoDuration(dur);
      setIsVideoLoaded(true);
      videoRef.current.currentTime = 0.05;
    }
  };

  // Scroll listener for calculating scroll progress
  useEffect(() => {
    const handleScroll = () => {
      if (isPlayingContinuous) return;
      if (!containerRef.current || !videoRef.current) return;

      const rect = containerRef.current.getBoundingClientRect();
      const windowHeight = window.innerHeight;
      
      const totalScrollDistance = rect.height + windowHeight * 0.4;
      const scrolled = -rect.top + windowHeight * 0.15;
      const progress = Math.min(Math.max(scrolled / totalScrollDistance, 0), 1);

      targetTimeRef.current = progress * (videoRef.current.duration || videoDuration);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();

    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, [isPlayingContinuous, videoDuration]);

  // Smooth animation loop for silky frame seeking
  useEffect(() => {
    let active = true;

    const smoothStep = () => {
      if (!isPlayingContinuous && videoRef.current && isVideoLoaded) {
        const diff = targetTimeRef.current - currentTimeRef.current;
        if (Math.abs(diff) > 0.02) {
          currentTimeRef.current += diff * 0.12;
          try {
            videoRef.current.currentTime = Math.min(
              Math.max(currentTimeRef.current, 0),
              videoRef.current.duration || videoDuration
            );
          } catch {
            // Ignore browser seek throttling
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
  }, []);

  return (
    <section
      ref={containerRef}
      className="relative text-[#FBF0D8] overflow-hidden border-b border-[#5B4632] bg-[#2A1F15] min-h-[580px] lg:min-h-[640px] flex items-center"
    >
      {/* 3D Biryani Handi Video Background (Scroll-Synchronized) */}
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
          className="w-full h-full object-cover object-center scale-[1.03] filter brightness-90 contrast-[1.08]"
        />

        {/* Luxury Warm Scrim Overlays using Mocha Brown & Burnt Amber tones */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#2A1F15]/95 via-[#3F3021]/80 to-[#2A1F15]/60 lg:to-[#2A1F15]/40 pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#2A1F15] via-[#3F3021]/50 to-[#2A1F15]/70 pointer-events-none" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(200,121,44,0.18),transparent_70%)] pointer-events-none" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 lg:py-20 w-full">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          {/* Left Column: Menu Header, Search & Dietary Filter Controls */}
          <div className="lg:col-span-7 space-y-4 bg-[#3F3021]/85 backdrop-blur-md p-4 sm:p-7 rounded-2xl border border-[#C8792C]/40 shadow-2xl min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] sm:text-xs font-semibold text-[#F4D9A0] tracking-wider uppercase mb-1">
                <span>Authentic Kitchen</span>
                <span aria-hidden="true">·</span>
                <span>Cooked Fresh Daily</span>
              </div>
              <h1 className="text-2xl sm:text-4xl font-serif font-bold text-[#FDF9EE] tracking-tight text-balance">
                Our Mess Menu
              </h1>
              <p className="text-xs sm:text-sm text-[#EFE8DF] mt-1 max-w-xl leading-relaxed">
                From our famous Unlimited Banana Leaf Meals to rich bone-in Mutton &amp; Boti Curries. All prices inclusive of taxes.
              </p>
            </div>

            <div className="flex flex-col gap-2.5 sm:gap-3 w-full">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onExploreMenu();
                  }}
                  className="flex items-center gap-2 w-full sm:flex-1 min-w-0"
                >
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => onSearchChange(e.target.value)}
                      placeholder="Search biryani, curries, meals..."
                      className="w-full pl-9 pr-7 py-2.5 text-xs sm:text-sm bg-white border border-[#DFCFC0] rounded-xl text-[#3D2D1F] placeholder-stone-400 focus:outline-hidden focus:border-[#C8792C] focus:ring-1 focus:ring-[#C8792C] transition-colors shadow-2xs min-h-[44px]"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => onSearchChange('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-stone-400 hover:text-stone-700 cursor-pointer p-1"
                        title="Clear search"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </form>

                {/* Veg / Non-Veg Toggle Buttons */}
                <div className="grid grid-cols-3 sm:flex items-center bg-[#2A1F15]/80 border border-[#C8792C]/30 p-1 rounded-xl text-xs font-medium w-full sm:w-auto gap-1 sm:gap-0 shrink-0">
                  <button
                    type="button"
                    onClick={() => onVegFilterChange('all')}
                    className={`min-h-[40px] px-2 sm:px-3 py-2 rounded-lg transition-all whitespace-nowrap cursor-pointer text-center flex items-center justify-center ${
                      vegFilter === 'all'
                        ? 'bg-white text-[#5B4632] shadow-xs font-bold'
                        : 'text-[#EFE8DF] hover:text-white'
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => onVegFilterChange('non-veg')}
                    className={`min-h-[40px] px-2 sm:px-3 py-2 rounded-lg transition-all whitespace-nowrap cursor-pointer flex items-center justify-center gap-1.5 ${
                      vegFilter === 'non-veg'
                        ? 'bg-white text-red-800 shadow-xs font-bold'
                        : 'text-[#EFE8DF] hover:text-white'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                    <span>Non-Veg</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onVegFilterChange('veg')}
                    className={`min-h-[40px] px-2 sm:px-3 py-2 rounded-lg transition-all whitespace-nowrap cursor-pointer flex items-center justify-center gap-1.5 ${
                      vegFilter === 'veg'
                        ? 'bg-white text-emerald-800 shadow-xs font-bold'
                        : 'text-[#EFE8DF] hover:text-white'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                    <span>Veg</span>
                  </button>
                </div>
              </div>

              {/* Quick search keywords */}
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none text-[11px] text-[#EFE8DF] py-0.5">
                <span className="font-semibold text-[#F4D9A0] shrink-0">Popular:</span>
                {['Biryani', 'Meals', 'Mutton', 'Chicken', 'Boti', 'Egg'].map((keyword) => (
                  <button
                    key={keyword}
                    type="button"
                    onClick={() => {
                      onSearchChange(keyword);
                      onExploreMenu();
                    }}
                    className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      searchQuery.toLowerCase() === keyword.toLowerCase()
                        ? 'bg-[#C8792C] text-white border-[#F4D9A0] font-bold'
                        : 'bg-[#2A1F15]/70 text-[#F4D9A0] border-[#C8792C]/35 hover:bg-[#5B4632]'
                    }`}
                  >
                    {keyword}
                  </button>
                ))}
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    className="text-[#F4D9A0] hover:underline font-semibold ml-1 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Clear filter
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Signature Biryani Capsule in Mocha Brown */}
          <div className="lg:col-span-5 hidden lg:flex flex-col items-end">
            <div className="bg-[#3F3021]/90 backdrop-blur-md p-5 rounded-2xl border border-[#C8792C]/40 text-right space-y-2 shadow-2xl max-w-sm">
              <span className="text-[10px] uppercase font-bold tracking-widest text-[#F4D9A0] block">
                Official Signature Dish
              </span>
              <h3 className="text-lg font-serif font-bold text-white">
                Hyderabadi Dum Biryani
              </h3>
              <p className="text-xs text-[#EFE8DF] leading-relaxed">
                Slow-steamed basmati rice layered with marinated tender chicken, boiled eggs, crispy brown onions, and farm saffron.
              </p>
              <div className="pt-2 flex items-center justify-end gap-1.5 text-[11px] text-[#F4D9A0] font-mono">
                <VolumeX className="w-3.5 h-3.5 text-[#C7B09C]" />
                <span>Scroll down/up to control 3D video &amp; steam</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
