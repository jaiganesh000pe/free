import { ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { WEBIFC_PROJECTS, WebifcProject } from '../data/projects';

interface HudOverlayProps {
  scrollProgress: number;
  activeProjectIndex: number;
  focusStrength: number;
  inAboutSection: boolean;
  indexOpen: boolean;
  soundOn: boolean;
  isLoaded: boolean;
  onToggleIndex: () => void;
  onToggleSound: () => void;
  onSelectProject: (index: number) => void;
  onStepInside: (project: WebifcProject) => void;
  onJumpToSection: (sectionId: string) => void;
}

export function HudOverlay({
  scrollProgress,
  activeProjectIndex,
  focusStrength,
  inAboutSection,
  indexOpen,
  soundOn,
  isLoaded,
  onToggleIndex,
  onToggleSound,
  onSelectProject,
  onStepInside,
  onJumpToSection,
}: HudOverlayProps) {
  const activeProject = WEBIFC_PROJECTS[activeProjectIndex] ?? WEBIFC_PROJECTS[0];

  const introHeadlineVisible =
    !inAboutSection && scrollProgress >= 0.22 && scrollProgress <= 0.42;
  const projectHudVisible = !inAboutSection && focusStrength > 0.25;
  const showIndexList = !inAboutSection && indexOpen;

  return (
    <>
      {/* Unified Top Bar across all sections (remains above fixed 100vh pages, below fullscreen modal) */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-40 px-2.5 py-2 sm:px-4 sm:py-2.5 md:px-6 md:py-3.5">
        <header
          className={`hud-bar pointer-events-auto flex items-center justify-between gap-1.5 transition-[opacity,background-color,border-color] duration-300 sm:gap-2 ${
            isLoaded ? 'opacity-100' : 'opacity-0'
          } ${
            inAboutSection
              ? '-mx-2.5 -mt-2 w-[calc(100%+1.25rem)] max-w-none border-b border-white/10 bg-[#070708]/88 px-2.5 py-2 backdrop-blur-md sm:-mx-4 sm:-mt-2.5 sm:w-[calc(100%+2rem)] sm:px-4 sm:py-2.5 md:-mx-6 md:-mt-3.5 md:w-[calc(100%+3rem)] md:px-6 md:py-2.5'
              : 'w-full max-w-full'
          }`}
        >
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              onJumpToSection('#top');
            }}
            className="flex shrink-0 items-center text-[#f4f1ea] transition-opacity hover:opacity-80"
          >
            <span className="font-editorial text-[22px] leading-none italic tracking-[-0.03em] sm:text-[26px] sm:tracking-tight md:text-[30px]">
              WEBIFC
            </span>
          </a>

          <div className="relative flex min-w-0 max-w-full items-center">
            <nav
              aria-label="Primary navigation"
              className="flex max-w-full items-center gap-0.5 rounded-full border border-white/15 bg-[#111215]/75 p-0.5 text-[10px] leading-none tracking-[-0.01em] text-[#f4f1ea]/80 backdrop-blur-md sm:gap-1 sm:p-0.5 sm:text-[11px] sm:tracking-normal md:gap-1 md:p-1 md:text-xs"
            >
              <button
                type="button"
                onClick={() => {
                  if (inAboutSection) {
                    onJumpToSection('#top');
                  } else {
                    onToggleIndex();
                  }
                }}
                aria-expanded={showIndexList}
                className={`cursor-pointer whitespace-nowrap rounded-full px-1.5 py-1 transition-all duration-200 focus-visible:outline-1 focus-visible:outline-[#f4f1ea] sm:px-2.5 ${
                  !inAboutSection
                    ? 'bg-[#23262d] text-[#f5f6f8] shadow-[0_0_14px_rgba(255,255,255,0.08)]'
                    : 'hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                Index
              </button>
              <button
                type="button"
                onClick={() => onJumpToSection('#intake')}
                className="cursor-pointer whitespace-nowrap rounded-full px-1.5 py-1 transition-all duration-200 hover:bg-white/[0.06] hover:text-white focus-visible:outline-1 focus-visible:outline-[#f4f1ea] sm:px-2.5"
              >
                Start
              </button>
              <button
                type="button"
                onClick={() => onJumpToSection('#about')}
                className="cursor-pointer whitespace-nowrap rounded-full px-1.5 py-1 transition-all duration-200 hover:bg-white/[0.06] hover:text-white focus-visible:outline-1 focus-visible:outline-[#f4f1ea] sm:px-2.5"
              >
                About
              </button>
              <button
                type="button"
                data-sound-toggle="true"
                onClick={onToggleSound}
                aria-pressed={soundOn}
                aria-label={
                  soundOn
                    ? inAboutSection
                      ? 'Mute deep underwater whale sound'
                      : 'Mute ocean sound'
                    : inAboutSection
                      ? 'Play deep underwater whale sound'
                      : 'Play ocean sound'
                }
                className={`flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-1 transition-all duration-300 focus-visible:outline-1 focus-visible:outline-[#f4f1ea] sm:gap-1.5 sm:px-2.5 ${
                  soundOn
                    ? 'sound-wave-active border-white/35 bg-[#23262d] text-[#f5f6f8] shadow-[0_0_16px_rgba(207,230,255,0.2)] hover:border-white/55 hover:bg-[#2d313b]'
                    : 'border-white/12 bg-[#1c1f26] text-[#f4f1ea]/80 hover:border-white/30 hover:bg-[#272b34] hover:text-[#f5f6f8]'
                }`}
              >
                <span className="flex items-end gap-[2px]" aria-hidden="true">
                  <span className="sound-wave-bar sound-wave-bar-1" />
                  <span className="sound-wave-bar sound-wave-bar-2" />
                  <span className="sound-wave-bar sound-wave-bar-3" />
                </span>
                <span>{soundOn ? 'Sound: On' : 'Sound'}</span>
              </button>
            </nav>

            {/* Collapsible 13-project index drawer positioned out of header layout flow */}
            <nav
              aria-label="WEBIFC Project Index"
              aria-hidden={!showIndexList}
              className={`absolute top-full right-0 mt-2 flex flex-col items-end gap-0.5 text-right transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                showIndexList
                  ? 'pointer-events-auto visible translate-y-0 opacity-100 blur-0'
                  : 'pointer-events-none invisible -translate-y-2 opacity-0 blur-[4px]'
              }`}
            >
              {WEBIFC_PROJECTS.map((project, idx) => {
                const isCurrent = idx === activeProjectIndex && scrollProgress >= 0.45;
                return (
                  <button
                    key={project.id}
                    type="button"
                    tabIndex={showIndexList ? 0 : -1}
                    onClick={() => onSelectProject(idx)}
                    style={{
                      transitionDelay: showIndexList ? `${idx * 18}ms` : '0ms',
                    }}
                    className={`group flex items-center gap-1.5 py-0.5 text-[10px] transition-all duration-300 md:text-[11px] ${
                      isCurrent
                        ? 'font-medium text-[#f4f1ea]'
                        : 'text-[#f4f1ea]/50 hover:text-[#f4f1ea]/90'
                    }`}
                  >
                    <span className="tabular-nums text-[10px] opacity-60">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="whitespace-nowrap">{project.title}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </header>
      </div>

      {/* Index Page HUD Overlay Layer (z-20: strictly below incoming #intake-about page, scrolled out via GSAP) */}
      <div className="hud-index-layer pointer-events-none fixed inset-0 z-20 flex flex-col justify-end px-2.5 py-2 sm:px-4 sm:py-2.5 md:px-6 md:py-3.5">
        {/* Mid-right Editorial Headline (00:02 frame) */}
        <div
          className={`pointer-events-none fixed right-4 top-[72px] max-w-[calc(100vw-2rem)] text-right drop-shadow-[0_2px_14px_rgba(0,0,0,0.9)] transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] sm:right-5 md:right-10 md:top-32 md:max-w-sm ${
            introHeadlineVisible
              ? 'visible translate-y-0 opacity-100 blur-0'
              : 'invisible translate-y-3 opacity-0 blur-[8px]'
          }`}
        >
          <p className="tabular-nums text-xs tracking-widest text-[#f4f1ea]/65">01 / 13</p>
          <h2
            className="font-editorial mt-2 text-2xl leading-[1.08] font-normal tracking-tight text-[#f4f1ea] sm:text-3xl md:text-[44px]"
            style={{ textWrap: 'balance' }}
          >
            Each build moves for real.
          </h2>
        </div>

        {/* Bottom Row: Mobile stacked / Desktop split Active 3D Project Readout */}
        <div className="flex flex-col-reverse items-end gap-3 md:flex-row md:items-end md:justify-between md:gap-6">
          <div className="hidden" aria-hidden="true">
            <p className="text-xs tracking-wide text-black/75">
              Scroll to enter gallery
            </p>
          </div>

          {/* Mobile prev/next controls when focused */}
          {projectHudVisible && (
            <div className="pointer-events-auto flex items-center justify-end gap-2 md:hidden">
              <button
                type="button"
                onClick={() => onSelectProject(Math.max(0, activeProjectIndex - 1))}
                disabled={activeProjectIndex === 0}
                aria-label="Previous project"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/65 text-[#f4f1ea] transition-colors hover:bg-black/85 disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onSelectProject(Math.min(WEBIFC_PROJECTS.length - 1, activeProjectIndex + 1))
                }
                disabled={activeProjectIndex === WEBIFC_PROJECTS.length - 1}
                aria-label="Next project"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/65 text-[#f4f1ea] transition-colors hover:bg-black/85 disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Bottom-right Active Project Readout (luminous ivory over dark reflective water floor) */}
          <div
            className={`w-full max-w-full text-right drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)] transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] md:ml-auto md:max-w-md ${
              projectHudVisible
                ? 'pointer-events-auto visible translate-y-0 opacity-100 blur-0'
                : 'pointer-events-none invisible translate-y-4 opacity-0 blur-[6px]'
            }`}
          >
            <div key={activeProject.id} className="hud-project-text-in">
              <p className="tabular-nums text-xs tracking-widest text-[#cfe6ff]/80">
                {activeProject.indexLabel}
              </p>
              <h1
                className="font-editorial mt-1 break-words text-3xl leading-[1.05] font-normal tracking-tight text-[#f4f1ea] sm:text-4xl md:text-[54px]"
                style={{ textWrap: 'balance' }}
              >
                {activeProject.title}
              </h1>
              <p className="mt-1.5 text-xs font-medium tracking-wide text-[#f4f1ea]/85 md:mt-2 md:text-sm">
                {activeProject.category}
              </p>
              <p className="font-editorial mt-1 text-xs italic text-[#cfe6ff]/75 sm:text-sm md:mt-1.5 md:text-base">
                {activeProject.tagline}
              </p>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-end gap-x-4 gap-y-1.5 text-xs font-medium text-[#f4f1ea] md:mt-4 md:gap-6 md:text-[13px]">
              <button
                type="button"
                onClick={() => onStepInside(activeProject)}
                className="editorial-link py-1 text-[#f4f1ea] hover:text-white focus-visible:outline-1 focus-visible:outline-[#f4f1ea]"
              >
                <span>Step inside</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onStepInside(activeProject)}
                className="editorial-link py-1 text-[#f4f1ea]/85 hover:text-white focus-visible:outline-1 focus-visible:outline-[#f4f1ea]"
              >
                <span>Open Project</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onJumpToSection('#intake')}
                className="editorial-link py-1 text-[#cfe6ff]/85 hover:text-white focus-visible:outline-1 focus-visible:outline-[#f4f1ea]"
              >
                <span>Start Project</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
