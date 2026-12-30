import { useEffect, useState } from 'react';

// Single source for the screen size tiers. Every screen reads its size here.
export const BREAKPOINTS = { mobile: 600, smallTablet: 768, tablet: 1024, kiosk: 1200, shortTablet: 800 };

const compute = () => {
  const { innerWidth: width, innerHeight: height } = window;
  const isMobile = width <= BREAKPOINTS.mobile;
  // The clock, sign in and account screens are laid out for an iPad on the
  // wall, so for them a tablet runs from phone size up to 1200 wide.
  const isKioskTablet = !isMobile && width <= BREAKPOINTS.kiosk;
  return {
    width,
    height,
    isMobile,
    isSmallTablet: width <= BREAKPOINTS.smallTablet,
    isTablet: width <= BREAKPOINTS.tablet,
    isWide: width > BREAKPOINTS.kiosk,
    isUprightTablet: isKioskTablet && height > width,
    isShortTablet: isKioskTablet && height < BREAKPOINTS.shortTablet
  };
};

const useBreakpoint = () => {
  const [state, setState] = useState(compute);

  useEffect(() => {
    const onChange = () => setState(compute());
    const orientation = window.screen?.orientation;
    window.addEventListener('resize', onChange);
    window.addEventListener('orientationchange', onChange);
    orientation?.addEventListener?.('change', onChange);
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('orientationchange', onChange);
      orientation?.removeEventListener?.('change', onChange);
    };
  }, []);

  return state;
};

export default useBreakpoint;
